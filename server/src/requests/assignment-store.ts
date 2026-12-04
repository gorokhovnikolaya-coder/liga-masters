import type { PoolClient } from 'pg'
import { enqueueJob } from '../jobs/store.ts'
import type { ChannelMessage, ChannelRoute } from '../messaging/types.ts'
import type { Estimate } from '../price/index.ts'
import { settleTrial } from '../subscriptions/index.ts'
import type { ProposedChange } from './changes.ts'
import type { RequestStatus } from './index.ts'
import type { VisitResult } from './visits.ts'

export interface ExternalConsent {
  method: string
  at: string
}

export function validConsent(consent: ExternalConsent) {
  const at = Date.parse(consent.at)
  return Boolean(consent.method.trim()) && Number.isFinite(at) && at <= Date.now()
}

export interface AssignmentRequest {
  id: string
  number: string
  version: number
  status: RequestStatus
  route: ChannelRoute
  estimate: Estimate
  zone: string
  startsAt: Date | null
  attemptId: string | null
  paused: boolean
  masterId: string | null
  assignmentId: string | null
  proposedChange: ProposedChange | null
  visitResult: VisitResult | null
}

type OfferStatus =
  'sending' | 'active' | 'accepted' | 'declined' | 'expired' | 'revoked' | 'delivery_failed'

export interface Offer {
  id: string
  requestId: string
  attemptId: string
  masterId: string
  userId: string | null
  route: ChannelRoute
  source: 'automatic' | 'manual'
  status: OfferStatus
  endsAt: Date
  expiresAt: Date | null
}

export async function lockAssignmentRequest(client: PoolClient, id: string, ownerId?: string) {
  const { rows } = await client.query<AssignmentRequest>(
    `SELECT id, number, version, status, route, estimate, zone, starts_at AS "startsAt",
       search_id AS "attemptId", search_paused AS paused, master_id AS "masterId",
       assignment_id AS "assignmentId", proposed_change AS "proposedChange", visit_result AS "visitResult"
     FROM service_requests WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2) FOR UPDATE`,
    [id, ownerId ?? null],
  )
  return rows.at(0)
}

export async function readOffer(client: PoolClient, id: string) {
  const { rows } = await client.query<Offer>(
    `SELECT o.id, o.request_id AS "requestId", o.attempt_id AS "attemptId",
       o.master_id AS "masterId", m.user_id AS "userId", o.route, o.source, o.status,
       o.ends_at AS "endsAt", o.expires_at AS "expiresAt"
     FROM request_offers o JOIN master_profiles m ON m.id = o.master_id WHERE o.id = $1`,
    [id],
  )
  return rows.at(0)
}

export async function startSearch(client: PoolClient, requestId: string, attemptId: string) {
  await enqueueJob(client, { kind: 'search', payload: { requestId, attemptId } })
}

export async function notifyRequest(
  client: PoolClient,
  request: AssignmentRequest,
  message: ChannelMessage | { requestChange: true },
  route = request.route,
) {
  await enqueueJob(client, {
    kind: 'deliver_message',
    payload: {
      requestId: request.id,
      requestVersion: request.version + 1,
      requestRecipient: route === request.route ? 'client' : 'master',
      route,
      ...('requestChange' in message ? message : { message }),
    },
  })
}

export async function closeOpenOffer(
  client: PoolClient,
  requestId: string,
  reason: string,
  actor: string | null,
) {
  const { rows } = await client.query<{ route: ChannelRoute }>(
    `UPDATE request_offers SET status = 'revoked', closed_at = clock_timestamp(),
       close_reason = $2, closed_by = $3
     WHERE request_id = $1 AND status IN ('sending', 'active') RETURNING route`,
    [requestId, reason, actor],
  )
  return rows.at(0)?.route
}

export async function endAssignment(
  client: PoolClient,
  request: AssignmentRequest,
  outcome: 'completed' | 'cancelled' | 'declined' | 'rescheduled' | 'no_work',
  actor: string | null,
  reason?: string,
) {
  if (!request.assignmentId || !request.masterId) {
    return
  }

  await settleTrial(
    client,
    request.masterId,
    request.assignmentId,
    outcome === 'completed' ? 'completed' : 'released',
  )
  const { rows } = await client.query<{ route: ChannelRoute }>(
    `UPDATE request_offers SET visit_ended_at = clock_timestamp(), visit_outcome = $2,
       visit_ended_by = $3, visit_reason = $4 WHERE id = $1 RETURNING route`,
    [request.assignmentId, outcome, actor, reason ?? null],
  )
  return rows.at(0)?.route
}
