import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import { recordOperation } from '../audit.ts'
import type { Estimate } from '../price/index.ts'
import {
  closeOpenOffer,
  endAssignment,
  lockAssignmentRequest,
  notifyRequest,
  startSearch,
  validConsent,
  type ExternalConsent,
  type AssignmentRequest,
} from './assignment-store.ts'
import { readAvailableStarts } from './availability.ts'
import { assignmentText, requestText } from './constants.ts'
import { formatEstimateAdjustment, formatVisitTime } from './messages.ts'

export interface RequestChanges {
  startsAt?: string
  address?: string
  phone?: string
  accessNotes?: string
  description?: string
  zone?: string
  priceMin?: number
  priceMax?: number
}

export interface ProposedChange extends RequestChanges {
  wasPaused: boolean
}

export function describeRequestChanges(changes: RequestChanges) {
  return [
    changes.startsAt &&
      requestText.proposedTime + ': ' + formatVisitTime(Date.parse(changes.startsAt)),
    changes.zone !== undefined && requestText.zone + ': ' + changes.zone,
    changes.address !== undefined && assignmentText.address + ': ' + changes.address,
    changes.phone !== undefined && assignmentText.phone + ': ' + changes.phone,
    changes.accessNotes !== undefined && assignmentText.accessNotes + ': ' + changes.accessNotes,
    changes.description !== undefined && assignmentText.description + ': ' + changes.description,
    changes.priceMin !== undefined &&
      changes.priceMax !== undefined &&
      formatEstimateAdjustment({ min: changes.priceMin, max: changes.priceMax }),
  ].filter(Boolean)
}

function nextEstimate(request: AssignmentRequest, changes: RequestChanges): Estimate {
  const { priceMin, priceMax } = changes
  if (priceMin === undefined || priceMax === undefined) {
    return request.estimate
  }
  return { ...request.estimate, adjustedPrice: { min: priceMin, max: priceMax } }
}

async function resolveChangeTime(
  client: PoolClient,
  request: AssignmentRequest,
  changes: RequestChanges,
) {
  const startsAt = changes.startsAt ? new Date(changes.startsAt) : request.startsAt
  const settings = await readPilotSettings(client, true)
  const zone = changes.zone ?? request.zone
  if (!settings.zones.some(({ code }) => code === zone)) {
    return
  }
  if (!startsAt) {
    return null
  }
  const slots = await readAvailableStarts(client, settings, nextEstimate(request, changes), zone, {
    at: startsAt.getTime(),
    excludeRequest: request.id,
    releasingAssignmentId: request.assignmentId ?? undefined,
  })
  if (slots.length) {
    return startsAt
  }
  return changes.startsAt ? undefined : null
}

async function applyChanges(
  client: PoolClient,
  request: AssignmentRequest,
  changes: RequestChanges,
  startsAt: Date | null,
  actor: { userId: string } | { staffId: string },
  consent?: ExternalConsent,
) {
  const userId = 'userId' in actor ? actor.userId : null
  const offer = await closeOpenOffer(client, request.id, 'request_revised', userId)
  const visit = await endAssignment(client, request, 'rescheduled', userId)
  const attempt = startsAt ? randomUUID() : null
  const changingEstimate = changes.priceMin !== undefined
  if (changingEstimate) {
    await client.query(
      'INSERT INTO request_estimate_history (request_id, estimate) VALUES ($1, $2)',
      [request.id, request.estimate],
    )
  }
  await client.query(
    `UPDATE service_requests SET status = $2, starts_at = $3, search_id = $4, search_paused = false,
       master_id = NULL, assignment_id = NULL, booked_until = NULL, proposed_at = NULL, proposed_change = NULL,
       address = COALESCE($5, address), phone = COALESCE($6, phone),
       access_notes = COALESCE($7, access_notes), description = COALESCE($8, description),
       zone = COALESCE($9, zone), estimate = $10, version = version + 1 WHERE id = $1`,
    [
      request.id,
      startsAt ? 'waiting_assignment' : 'waiting_time',
      startsAt,
      attempt,
      changes.address ?? null,
      changes.phone ?? null,
      changes.accessNotes ?? null,
      changes.description ?? null,
      changes.zone ?? null,
      nextEstimate(request, changes),
    ],
  )
  await recordOperation(client, actor, 'request.change_confirmed', request.id, {
    fields: changeFields(changes),
    estimate: changingEstimate ? nextEstimate(request, changes).adjustedPrice : undefined,
    startsAt: startsAt?.toISOString(),
    consent,
  })
  for (const route of [offer, visit]) {
    if (route) {
      await notifyRequest(
        client,
        request,
        { text: requestText.request + request.number + ' — ' + assignmentText.visitRescheduled },
        route,
      )
    }
  }
  await notifyRequest(client, request, {
    text: requestText.request + request.number + ' — ' + requestText.changesAccepted,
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
}

export function changeFields(changes: RequestChanges) {
  const { startsAt, address, zone, description, phone, accessNotes, priceMin } = changes
  return {
    time: startsAt !== undefined,
    address: address !== undefined,
    zone: zone !== undefined,
    description: description !== undefined,
    phone: phone !== undefined,
    accessNotes: accessNotes !== undefined,
    estimate: priceMin !== undefined,
  }
}

export async function proposeRequestChanges(
  client: PoolClient,
  request: AssignmentRequest,
  staffId: string,
  changes: RequestChanges,
  consent?: ExternalConsent,
) {
  if (
    request.status === 'cancelled' ||
    request.status === 'completed' ||
    (request.status === 'confirmed' && (request.startsAt?.getTime() ?? 0) <= Date.now()) ||
    !Object.values(changeFields(changes)).some(Boolean) ||
    changes.address?.trim() === '' ||
    ((changes.priceMin !== undefined || changes.priceMax !== undefined) &&
      (changes.priceMin === undefined ||
        changes.priceMax === undefined ||
        changes.priceMax < changes.priceMin))
  ) {
    return false
  }
  const startsAt = await resolveChangeTime(client, request, changes)
  if (startsAt === undefined) {
    return false
  }
  if (consent) {
    if (!validConsent(consent)) {
      return false
    }
    await applyChanges(client, request, changes, startsAt, { staffId }, consent)
    return true
  }
  const proposal: ProposedChange = {
    ...changes,
    wasPaused: request.proposedChange?.wasPaused ?? request.paused,
  }
  const offer = await closeOpenOffer(client, request.id, 'change_proposed', null)
  await client.query(
    `UPDATE service_requests SET proposed_change = $2, proposed_at = $3,
       search_paused = CASE WHEN status = 'waiting_assignment' THEN true ELSE search_paused END,
       version = version + 1 WHERE id = $1`,
    [request.id, proposal, changes.startsAt ?? null],
  )
  if (offer) {
    await notifyRequest(
      client,
      request,
      { text: requestText.request + request.number + ' — ' + assignmentText.offerUnavailable },
      offer,
    )
  }
  await notifyRequest(client, request, { requestChange: true })
  return true
}

export function renderProposedChange(request: AssignmentRequest, changes: RequestChanges) {
  return {
    text: [
      requestText.request + request.number + ' — ' + requestText.changesProposed,
      ...describeRequestChanges(changes),
    ].join('\n'),
    buttons: [
      {
        label: requestText.confirmChanges,
        value: '/r y ' + request.id + ' ' + request.version,
      },
      {
        label: requestText.rejectChanges,
        value: '/r n ' + request.id + ' ' + request.version,
      },
    ],
  }
}

export async function withdrawRequestChanges(
  client: PoolClient,
  request: AssignmentRequest,
  notice: string,
) {
  if (!request.proposedChange) {
    return false
  }
  const { wasPaused } = request.proposedChange
  await client.query(
    `UPDATE service_requests SET proposed_change = NULL, proposed_at = NULL, search_paused = $2,
       version = version + 1 WHERE id = $1`,
    [request.id, wasPaused],
  )
  if (request.status === 'waiting_assignment' && request.attemptId && !wasPaused) {
    await startSearch(client, request.id, request.attemptId)
  }
  await notifyRequest(client, request, {
    text: requestText.request + request.number + ' — ' + notice,
  })
  return true
}

export async function answerRequestChanges(
  client: PoolClient,
  id: string,
  version: number,
  userId: string,
  accepted: boolean,
) {
  const request = await lockAssignmentRequest(client, id, userId)
  if (!request || request.version !== version || !request.proposedChange) {
    return false
  }
  if (!accepted) {
    await withdrawRequestChanges(client, request, requestText.changesRejected)
    await recordOperation(client, { userId }, 'request.change_rejected', request.id, {})
    return true
  }
  if (request.status === 'confirmed' && (request.startsAt?.getTime() ?? 0) <= Date.now()) {
    return false
  }
  const startsAt = await resolveChangeTime(client, request, request.proposedChange)
  if (startsAt === undefined) {
    return false
  }
  await applyChanges(client, request, request.proposedChange, startsAt, { userId })
  return true
}
