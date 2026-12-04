import type { PoolClient } from 'pg'
import { enqueueJob } from '../jobs/store.ts'
import type { ChannelRoute } from '../messaging/types.ts'
import type { Estimate } from '../price/index.ts'
import {
  endAssignment,
  lockAssignmentRequest,
  notifyRequest,
  readOffer,
  startSearch,
  type AssignmentRequest,
} from './assignment-store.ts'
import { assignmentText as copy, requestStatusLabels, requestText } from './constants.ts'
import { formatRequestEstimate, formatVisitTime } from './messages.ts'

interface Visit {
  id: string
  requestId: string
  number: string
  startsAt: Date
  estimate: Estimate
  address: string
  phone: string | null
  accessNotes: string | null
  description: string | null
}

export type VisitResult = { price: number | null; paid: boolean | null; termsChanged: boolean }

export const visitsButton = { label: copy.visits, value: '/visits' }

export function visitButton(label: string, operation: string, id: string, value?: string) {
  return { label, value: ['/visit', operation, id, value].filter(Boolean).join(' ') }
}

export async function listVisits(client: PoolClient, userId: string, before?: string) {
  const { rows } = await client.query<Pick<Visit, 'id' | 'number' | 'startsAt'>>(
    `SELECT r.assignment_id AS id, r.number, r.starts_at AS "startsAt"
     FROM service_requests r JOIN master_profiles m ON m.id = r.master_id
     WHERE m.user_id = $1 AND r.status = 'confirmed' AND r.assignment_id IS NOT NULL
       AND ($2::bigint IS NULL OR r.number < $2)
     ORDER BY r.number DESC LIMIT 9`,
    [userId, before ?? null],
  )
  return rows
}

export async function readVisit(client: PoolClient, assignmentId: string, userId: string) {
  const { rows } = await client.query<Visit>(
    `SELECT r.assignment_id AS id, r.id AS "requestId", r.number, r.starts_at AS "startsAt",
       r.estimate, r.address, r.phone, r.access_notes AS "accessNotes", r.description
     FROM service_requests r JOIN master_profiles m ON m.id = r.master_id
     WHERE r.assignment_id = $1 AND m.user_id = $2 AND r.status = 'confirmed'`,
    [assignmentId, userId],
  )
  return rows.at(0)
}

export async function renderVisit(client: PoolClient, assignmentId: string, userId: string) {
  const visit = await readVisit(client, assignmentId, userId)
  if (!visit) {
    const { rows } = await client.query<{
      number: string
      status: keyof typeof requestStatusLabels
    }>(
      `SELECT r.number, r.status FROM request_offers o
       JOIN service_requests r ON r.id = o.request_id JOIN master_profiles m ON m.id = o.master_id
       WHERE o.id = $1 AND m.user_id = $2 AND o.status = 'accepted'`,
      [assignmentId, userId],
    )
    const request = rows.at(0)
    return {
      text: request
        ? requestText.request + request.number + ' — ' + requestStatusLabels[request.status]
        : copy.visitUnavailable,
      buttons: [visitsButton],
    }
  }
  const { number, startsAt, estimate, address, phone, accessNotes, description } = visit
  return {
    text: [
      requestText.request + number + ' — ' + copy.visitConfirmed,
      formatVisitTime(startsAt),
      copy.address + ': ' + address,
      phone ? copy.phone + ': ' + phone : '',
      accessNotes ? copy.accessNotes + ': ' + accessNotes : '',
      description ? copy.description + ': ' + description : '',
      copy.agreePrice,
      formatRequestEstimate(estimate),
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 4000),
    buttons: [
      ...(startsAt.getTime() > Date.now()
        ? [visitButton(copy.declineVisit, 'd', assignmentId)]
        : [
            visitButton(copy.workDone, 'w', assignmentId),
            visitButton(copy.workNotDone, 'n', assignmentId),
          ]),
      visitsButton,
    ],
  }
}

export async function finishVisit(
  client: PoolClient,
  userId: string,
  assignmentId: string,
  result:
    | { outcome: 'declined'; reason: string }
    | { outcome: 'no_work'; reason: string }
    | { outcome: 'completed'; details: VisitResult },
) {
  const visit = await readVisit(client, assignmentId, userId)
  if (!visit) {
    return
  }
  const request = await lockAssignmentRequest(client, visit.requestId)
  if (
    !request ||
    request.assignmentId !== assignmentId ||
    request.status !== 'confirmed' ||
    !request.startsAt
  ) {
    return
  }
  const beforeStart = request.startsAt.getTime() > Date.now()
  if ((result.outcome === 'declined') !== beforeStart) {
    return
  }

  if (result.outcome !== 'declined') {
    return closeVisit(client, request, result, userId)
  }

  await endAssignment(client, request, 'declined', userId, result.reason)
  await client.query(
    `UPDATE service_requests SET status = 'waiting_assignment', assignment_id = NULL, master_id = NULL,
       booked_until = NULL, proposed_at = NULL, proposed_change = NULL,
       search_paused = CASE WHEN proposed_change IS NULL THEN search_paused ELSE (proposed_change->>'wasPaused')::boolean END,
       version = version + 1 WHERE id = $1`,
    [request.id],
  )
  await notifyRequest(client, request, {
    text: requestText.request + request.number + '. ' + copy.visitDeclined,
  })
  if (request.attemptId && !(request.proposedChange?.wasPaused ?? request.paused)) {
    await startSearch(client, request.id, request.attemptId)
  }
  return copy.declineRecorded
}

export async function closeVisit(
  client: PoolClient,
  request: AssignmentRequest,
  result: { outcome: 'no_work'; reason: string } | { outcome: 'completed'; details: VisitResult },
  actor: string | null,
) {
  const { outcome } = result
  const route = await endAssignment(
    client,
    request,
    outcome,
    actor,
    'reason' in result ? result.reason : undefined,
  )
  const text = outcome === 'completed' ? copy.visitCompleted : copy.noWork
  await client.query(
    `UPDATE service_requests SET status = $2, booked_until = NULL, proposed_at = NULL, proposed_change = NULL, search_id = NULL, search_paused = false,
       master_id = CASE WHEN $2 = 'completed' THEN master_id ELSE NULL END,
       assignment_id = CASE WHEN $2 = 'completed' THEN assignment_id ELSE NULL END,
       visit_result = $3, version = version + 1 WHERE id = $1`,
    [
      request.id,
      outcome === 'completed' ? 'completed' : 'cancelled',
      outcome === 'completed' ? result.details : null,
    ],
  )
  await notifyRequest(client, request, {
    text: requestText.request + request.number + ' — ' + text,
  })
  if (!actor && route) {
    await notifyRequest(
      client,
      request,
      { text: requestText.request + request.number + ' — ' + text },
      route,
    )
  }
  return text
}

export async function enqueueVisitCard(
  client: PoolClient,
  assignmentId: string,
  userId: string,
  route: ChannelRoute,
) {
  const offer = await readOffer(client, assignmentId)
  if (offer?.userId !== userId || offer.status !== 'accepted') {
    return false
  }
  await enqueueJob(client, {
    kind: 'deliver_message',
    payload: {
      requestId: offer.requestId,
      requestRecipient: 'master',
      route,
      visit: { assignmentId, userId },
    },
  })
  return true
}
