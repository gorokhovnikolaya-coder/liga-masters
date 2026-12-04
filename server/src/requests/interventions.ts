import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { recordOperation } from '../audit.ts'
import {
  closeOpenOffer,
  endAssignment,
  lockAssignmentRequest,
  notifyRequest,
  readOffer,
  startSearch,
  type ExternalConsent,
  type AssignmentRequest,
} from './assignment-store.ts'
import {
  changeFields,
  proposeRequestChanges,
  withdrawRequestChanges,
  type RequestChanges,
} from './changes.ts'
import { closeVisit, type VisitResult } from './visits.ts'
import { assignmentText, requestText } from './constants.ts'
import { sendManualOffer } from './dispatch.ts'

export const interventionActions = [
  'pause',
  'resume',
  'restart',
  'offer',
  'revoke',
  'accept',
  'revise',
  'withdraw',
  'remove',
  'cancel',
  'complete',
  'no_work',
  'correct_result',
] as const

export interface Intervention {
  action: (typeof interventionActions)[number]
  version: number
  reason: string
  masterId?: string
  offerId?: string
  consent?: ExternalConsent
  changes?: RequestChanges
  result?: VisitResult
}

async function changeSearch(
  client: PoolClient,
  request: AssignmentRequest,
  { action, masterId, offerId, consent }: Intervention,
) {
  if (request.status !== 'waiting_assignment' || !request.attemptId || request.proposedChange) {
    return false
  }
  const attempt = request.attemptId
  switch (action) {
    case 'offer':
    case 'accept': {
      if (
        !masterId ||
        (action === 'accept' && !consent) ||
        !(await sendManualOffer(
          client,
          request,
          masterId,
          action === 'accept' ? consent : undefined,
        ))
      ) {
        return false
      }
      if (action === 'offer') {
        await client.query('UPDATE service_requests SET version = version + 1 WHERE id = $1', [
          request.id,
        ])
      }
      return true
    }
    case 'pause':
    case 'resume':
    case 'restart':
    case 'revoke': {
      if ((action === 'pause' && request.paused) || (action === 'resume' && !request.paused)) {
        return false
      }
      if (action === 'revoke') {
        const offer = offerId ? await readOffer(client, offerId) : undefined
        if (
          !request.paused ||
          offer?.requestId !== request.id ||
          offer.source !== 'manual' ||
          (offer.status !== 'sending' && offer.status !== 'active')
        ) {
          return false
        }
      }
      if (action === 'resume') {
        const open = await client.query(
          "SELECT 1 FROM request_offers WHERE request_id = $1 AND status IN ('sending', 'active')",
          [request.id],
        )
        if (open.rowCount) {
          return false
        }
      }
      const paused = action === 'pause' || action === 'revoke'
      const nextAttempt = action === 'restart' ? randomUUID() : attempt
      const route = await closeOpenOffer(client, request.id, 'admin_' + action, null)
      await client.query(
        'UPDATE service_requests SET search_id = $2, search_paused = $3, version = version + 1 WHERE id = $1',
        [request.id, nextAttempt, paused],
      )
      if (route) {
        await notifyRequest(
          client,
          request,
          { text: requestText.request + request.number + ' — ' + assignmentText.offerUnavailable },
          route,
        )
      }
      if (!paused) {
        await startSearch(client, request.id, nextAttempt)
      }
      return true
    }
  }
  return false
}

async function changeVisit(
  client: PoolClient,
  request: AssignmentRequest,
  staffId: string,
  intervention: Intervention,
) {
  const { action, changes, consent, result, reason } = intervention
  switch (action) {
    case 'revise':
      return changes && proposeRequestChanges(client, request, staffId, changes, consent)
    case 'withdraw':
      return withdrawRequestChanges(client, request, requestText.changesWithdrawn)
    case 'complete':
    case 'no_work':
      if (
        request.status !== 'confirmed' ||
        !request.startsAt ||
        request.startsAt.getTime() > Date.now() ||
        (action === 'complete' && !result)
      ) {
        return false
      }
      await closeVisit(
        client,
        request,
        action === 'complete' && result
          ? { outcome: 'completed', details: result }
          : { outcome: 'no_work', reason: reason.trim() },
        null,
      )
      return true
    case 'correct_result': {
      if (request.status !== 'completed' || !result) {
        return false
      }
      await client.query(
        'UPDATE service_requests SET visit_result = $2, version = version + 1 WHERE id = $1',
        [request.id, { ...request.visitResult, price: result.price, paid: result.paid }],
      )
      await notifyRequest(client, request, {
        text: requestText.request + request.number + ' — ' + assignmentText.resultCorrected,
        buttons: [
          {
            label: assignmentText.openRequest,
            value: '/r o ' + request.id + ' ' + (request.version + 1),
          },
        ],
      })
      return true
    }
    case 'remove':
    case 'cancel': {
      if (
        request.status === 'cancelled' ||
        request.status === 'completed' ||
        (action === 'remove' && request.status !== 'confirmed')
      ) {
        return false
      }
      const cancelled = action === 'cancel'
      const keepTime = !cancelled && request.startsAt && request.startsAt.getTime() > Date.now()
      const attempt = keepTime ? randomUUID() : null
      const offer = await closeOpenOffer(client, request.id, 'admin_' + action, null)
      const visit = await endAssignment(
        client,
        request,
        cancelled ? 'cancelled' : 'declined',
        null,
        reason.trim(),
      )
      await client.query(
        `UPDATE service_requests SET status = $2, starts_at = $3, search_id = $4, search_paused = false,
           master_id = NULL, assignment_id = NULL, booked_until = NULL, proposed_at = NULL,
           proposed_change = NULL, version = version + 1 WHERE id = $1`,
        [
          request.id,
          cancelled ? 'cancelled' : keepTime ? 'waiting_assignment' : 'waiting_time',
          cancelled || keepTime ? request.startsAt : null,
          attempt,
        ],
      )
      for (const route of [offer, visit]) {
        if (route) {
          await notifyRequest(
            client,
            request,
            {
              text:
                requestText.request +
                request.number +
                ' — ' +
                (cancelled ? assignmentText.visitCancelled : assignmentText.assignmentRemoved),
            },
            route,
          )
        }
      }
      await notifyRequest(client, request, {
        text:
          requestText.request +
          request.number +
          ' — ' +
          (cancelled
            ? assignmentText.visitCancelled
            : keepTime
              ? assignmentText.visitDeclined
              : assignmentText.pickTime),
        buttons: [
          {
            label: assignmentText.openRequest,
            value: '/r o ' + request.id + ' ' + (request.version + 1),
          },
        ],
      })
      if (attempt) {
        await startSearch(client, request.id, attempt)
      }
      return true
    }
  }
  return changeSearch(client, request, intervention)
}

export async function applyIntervention(
  client: PoolClient,
  staffId: string,
  id: string,
  intervention: Intervention,
) {
  const request = await lockAssignmentRequest(client, id)
  if (!request) {
    return 'missing'
  }
  const { version, reason, action, masterId, offerId } = intervention
  if (request.version !== version) {
    return 'conflict'
  }
  if (!reason.trim()) {
    return 'invalid'
  }
  if (!(await changeVisit(client, request, staffId, intervention))) {
    return 'conflict'
  }
  await recordOperation(client, { staffId }, 'request.' + action, id, {
    reason: reason.trim(),
    version: version + 1,
    attemptId: request.attemptId,
    masterId,
    offerId,
    consent: intervention.consent,
    fields: intervention.changes && changeFields(intervention.changes),
    result: action === 'complete' ? intervention.result : undefined,
    previousResult: action === 'correct_result' ? request.visitResult : undefined,
    correctedResult:
      action === 'correct_result' && intervention.result
        ? { price: intervention.result.price, paid: intervention.result.paid }
        : undefined,
  })
  return 'saved'
}
