import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { readPilotSettings } from '../admin/settings.ts'
import type { ChannelRoute } from '../messaging/types.ts'
import {
  refreshEstimate,
  type Estimate,
  type EstimateSelection,
  type PublishedPrice,
} from '../price/index.ts'
import {
  closeOpenOffer,
  endAssignment,
  lockAssignmentRequest,
  notifyRequest,
  startSearch,
} from './assignment-store.ts'
import { readAvailableStarts } from './availability.ts'
import type { ProposedChange } from './changes.ts'
import { assignmentText, requestText } from './constants.ts'

type Settings = Awaited<ReturnType<typeof readPilotSettings>>
export type RequestStatus =
  'waiting_time' | 'waiting_assignment' | 'confirmed' | 'completed' | 'cancelled'

interface RequestDetails {
  selection: EstimateSelection
  estimate: Estimate
  description?: string
  zone: string
  address: string
  phone?: string
  accessNotes?: string
  startsAt?: number
}

export interface ServiceRequest {
  id: string
  number: string
  version: number
  status: RequestStatus
  estimate: Estimate
  zone: string
  startsAt: Date | null
  proposedAt: Date | null
  masterName: string | null
  proposedChange: ProposedChange | null
}

const requestFields = `r.id, r.number, r.version, r.status, r.estimate, r.zone,
  r.starts_at AS "startsAt", r.proposed_at AS "proposedAt", m.name AS "masterName", r.proposed_change AS "proposedChange"`

export async function readClientRequest(client: PoolClient, userId: string, id: string) {
  const { rows } = await client.query<ServiceRequest>(
    `SELECT ${requestFields} FROM service_requests r LEFT JOIN master_profiles m ON m.id = r.master_id
     WHERE r.user_id = $1 AND r.id = $2`,
    [userId, id],
  )
  return rows.at(0)
}

export async function listClientRequests(client: PoolClient, userId: string, before?: string) {
  const { rows } = await client.query<ServiceRequest>(
    `SELECT ${requestFields} FROM service_requests r LEFT JOIN master_profiles m ON m.id = r.master_id
     WHERE r.user_id = $1 AND ($2::bigint IS NULL OR r.number < $2)
     ORDER BY r.number DESC LIMIT 9`,
    [userId, before ?? null],
  )
  return rows
}

export async function submitRequest(
  client: PoolClient,
  userId: string,
  id: string,
  route: ChannelRoute,
  source: string | undefined,
  details: RequestDetails,
  settings: Settings,
  price: PublishedPrice | undefined,
) {
  const existing = await readClientRequest(client, userId, id)
  if (existing) {
    return { status: 'submitted' as const, request: existing }
  }
  if (!settings.zones.some(({ code }) => code === details.zone)) {
    return { status: 'zone_unavailable' as const }
  }
  if (
    !details.address.trim() ||
    (details.selection.kind === 'diagnostic' && !details.description?.trim())
  ) {
    return { status: 'incomplete' as const }
  }
  const refreshed = refreshEstimate(price, details.selection, details.estimate)
  if (refreshed.status !== 'unchanged') {
    return refreshed
  }
  const { estimate } = refreshed
  const { startsAt } = details
  if (
    startsAt !== undefined &&
    !(await readAvailableStarts(client, settings, estimate, details.zone, { at: startsAt })).length
  ) {
    return { status: 'time_unavailable' as const }
  }

  const searchId = startsAt === undefined ? null : randomUUID()
  const { rowCount } = await client.query(
    `INSERT INTO service_requests
      (id, user_id, channel, source, route, status, selection, description, zone, address, phone, access_notes,
       price_version, estimate, starts_at, search_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      userId,
      route.channel,
      source ?? null,
      route,
      searchId ? 'waiting_assignment' : 'waiting_time',
      details.selection,
      details.description ?? null,
      details.zone,
      details.address,
      details.phone ?? null,
      details.accessNotes ?? null,
      estimate.version,
      estimate,
      startsAt === undefined ? null : new Date(startsAt),
      searchId,
    ],
  )
  if (rowCount && searchId) {
    await startSearch(client, id, searchId)
  }

  return { status: 'submitted' as const, request: await readClientRequest(client, userId, id) }
}

export async function confirmRequestTime(
  client: PoolClient,
  request: ServiceRequest,
  userId: string,
  settings: Settings,
  startsAt: number,
) {
  const rescheduling = request.proposedAt?.getTime() === startsAt
  if (request.status !== 'waiting_time' && (!rescheduling || request.status !== 'confirmed')) {
    return false
  }
  const current = await lockAssignmentRequest(client, request.id, userId)
  if (!current || current.version !== request.version || current.proposedChange) {
    return false
  }
  const slots = await readAvailableStarts(client, settings, request.estimate, request.zone, {
    at: startsAt,
    excludeRequest: request.id,
    releasingAssignmentId: rescheduling ? (current.assignmentId ?? undefined) : undefined,
  })
  if (!slots.length) {
    return false
  }

  if (rescheduling) {
    const offerRoute = await closeOpenOffer(client, request.id, 'client_rescheduled', userId)
    const visitRoute = await endAssignment(client, current, 'rescheduled', userId)
    for (const route of [offerRoute, visitRoute]) {
      if (route) {
        await notifyRequest(
          client,
          current,
          { text: requestText.request + request.number + '. ' + assignmentText.visitRescheduled },
          route,
        )
      }
    }
  }

  const attemptId = randomUUID()
  await client.query(
    `UPDATE service_requests SET status = 'waiting_assignment', starts_at = $2, master_id = NULL,
       booked_until = NULL, assignment_id = NULL, proposed_at = NULL, search_id = $3,
       search_paused = false, version = version + 1 WHERE id = $1`,
    [request.id, new Date(startsAt), attemptId],
  )
  await startSearch(client, request.id, attemptId)
  return true
}

export async function cancelRequest(client: PoolClient, request: ServiceRequest, userId: string) {
  const current = await lockAssignmentRequest(client, request.id, userId)
  if (
    !current ||
    current.version !== request.version ||
    current.status === 'cancelled' ||
    current.status === 'completed'
  ) {
    return
  }
  const offerRoute = await closeOpenOffer(client, request.id, 'client_cancelled', userId)
  const visitRoute = await endAssignment(client, current, 'cancelled', userId)
  await client.query(
    `UPDATE service_requests SET status = 'cancelled', search_id = NULL, proposed_at = NULL, proposed_change = NULL, search_paused = false,
       master_id = NULL, assignment_id = NULL, booked_until = NULL, version = version + 1 WHERE id = $1`,
    [request.id],
  )
  for (const route of [offerRoute, visitRoute]) {
    if (route) {
      await notifyRequest(
        client,
        current,
        { text: requestText.request + request.number + ' — ' + assignmentText.visitCancelled },
        route,
      )
    }
  }
}
