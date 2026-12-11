import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import type { Estimate } from '../price/index.ts'
import { lockAssignmentRequest, type ExternalConsent } from './assignment-store.ts'
import type { ProposedChange } from './changes.ts'
import { readCandidateStatus } from './dispatch.ts'
import type { RequestStatus } from './index.ts'

export interface RequestFilters {
  number?: string
  from?: string
  to?: string
  status?: RequestStatus | 'all'
  channel?: string
  zone?: string
  masterId?: string
  before?: string
}

interface RegistryEntry {
  id: string
  number: string
  version: number
  status: RequestStatus
  createdAt: Date
  channel: string
  source: string | null
  zone: string
  startsAt: Date | null
  proposedAt: Date | null
  bookedUntil: Date | null
  paused: boolean
  attemptId: string | null
  masterId: string | null
  masterName: string | null
  estimate: Estimate
  deliveryFailed: boolean
}

interface RegistryRequest extends RegistryEntry {
  proposedChange: ProposedChange | null
  address: string
  phone: string | null
  description: string | null
  accessNotes: string | null
  visitResult: {
    price?: number | null
    paid?: boolean | null
    termsChanged?: boolean
    reason?: string
  } | null
}

interface RegistryOffer {
  id: string
  requestId: string
  number: string
  masterName: string
  masterId: string
  attemptId: string
  createdAt: Date
  sentAt: Date | null
  expiresAt: Date | null
  startsAt: Date
  endsAt: Date
  closedAt: Date | null
  closeReason: string | null
  closedBy: string | null
  source: string
  channel: string | null
  status: string
  deliveryError: string | null
  consent: ExternalConsent | null
  visitOutcome: string | null
  visitReason: string | null
  visitEndedAt: Date | null
}

const failedDelivery = `j.kind = 'deliver_message' AND j.status = 'failed'
  AND j.payload ->> 'requestId' = r.id::text`
const entryFields = `r.id, r.number, r.version, r.status, r.created_at AS "createdAt",
  r.channel, r.source, r.zone, r.starts_at AS "startsAt", r.proposed_at AS "proposedAt",
  r.booked_until AS "bookedUntil", r.search_paused AS paused, r.search_id AS "attemptId",
  r.master_id AS "masterId", m.name AS "masterName", r.estimate,
  (EXISTS (SELECT 1 FROM request_offers o WHERE o.request_id = r.id AND o.delivery_error IS NOT NULL)
   OR EXISTS (SELECT 1 FROM jobs j WHERE ${failedDelivery})) AS "deliveryFailed"`
const offerFields = `o.id, o.request_id AS "requestId", r.number, m.name AS "masterName",
  o.master_id AS "masterId", o.attempt_id AS "attemptId", o.status, o.source, o.route->>'channel' AS channel,
  o.created_at AS "createdAt", o.sent_at AS "sentAt", o.expires_at AS "expiresAt",
  o.starts_at AS "startsAt", o.ends_at AS "endsAt", o.closed_at AS "closedAt",
  o.close_reason AS "closeReason", o.closed_by AS "closedBy", o.delivery_error AS "deliveryError", o.consent,
  o.visit_outcome AS "visitOutcome", o.visit_reason AS "visitReason", o.visit_ended_at AS "visitEndedAt"`
const offerTables = `request_offers o JOIN service_requests r ON r.id = o.request_id
  JOIN master_profiles m ON m.id = o.master_id`

export async function listRegistry(client: PoolClient, filters: RequestFilters) {
  const pageSize = 50
  const { rows } = await client.query<RegistryEntry>(
    `SELECT ${entryFields}
     FROM service_requests r LEFT JOIN master_profiles m ON m.id = r.master_id
     WHERE ($1::numeric IS NULL OR r.number = $1)
       AND ($2::date IS NULL OR r.created_at >= ($2::date::timestamp AT TIME ZONE 'Europe/Moscow'))
       AND ($3::date IS NULL OR r.created_at < (($3::date + 1)::timestamp AT TIME ZONE 'Europe/Moscow'))
       AND ($4 = 'all' OR r.status = $4 OR ($4 = 'open' AND r.status IN ('waiting_time', 'waiting_assignment', 'confirmed')))
       AND ($5::text IS NULL OR r.channel = $5)
       AND ($6::text IS NULL OR r.zone = $6)
       AND ($7::uuid IS NULL OR r.master_id = $7 OR EXISTS (
         SELECT 1 FROM request_offers o WHERE o.request_id = r.id AND o.master_id = $7
       ))
       AND ($8::numeric IS NULL OR r.number < $8)
     ORDER BY r.number DESC LIMIT $9`,
    [
      filters.number ?? null,
      filters.from ?? null,
      filters.to ?? null,
      filters.status ?? 'open',
      filters.channel ?? null,
      filters.zone ?? null,
      filters.masterId ?? null,
      filters.before ?? null,
      pageSize + 1,
    ],
  )
  return {
    entries: rows.slice(0, pageSize),
    next: rows.length > pageSize ? rows[pageSize - 1].number : null,
  }
}

export async function readRegistryRequest(client: PoolClient, id: string) {
  const current = await lockAssignmentRequest(client, id)
  if (!current) {
    return
  }
  const {
    rows: [request],
  } = await client.query<RegistryRequest>(
    `SELECT ${entryFields}, r.address, r.phone, r.description, r.access_notes AS "accessNotes",
            r.visit_result AS "visitResult", r.proposed_change AS "proposedChange"
     FROM service_requests r LEFT JOIN master_profiles m ON m.id = r.master_id WHERE r.id = $1`,
    [id],
  )
  const { rows: offers } = await client.query<RegistryOffer>(
    `SELECT ${offerFields} FROM ${offerTables} WHERE o.request_id = $1 ORDER BY o.created_at DESC`,
    [id],
  )
  const { rows: notifications } = await client.query<{
    at: Date
    reason: string | null
    client: boolean
    channel: string | null
  }>(
    `SELECT j.finished_at AS at, j.last_error AS reason,
            COALESCE(j.payload->>'requestRecipient' = 'client', j.payload->'route' = r.route) AS client,
            COALESCE(j.payload->>'channel', j.payload #>> '{route,channel}',
              CASE WHEN j.payload->>'requestRecipient' = 'client' THEN r.channel END) AS channel
     FROM jobs j JOIN service_requests r ON r.id = $1
     WHERE j.kind = 'deliver_message' AND j.status IN ('completed', 'failed')
       AND j.payload->>'requestId' = r.id::text AND NOT (j.payload ? 'offerId')
     ORDER BY j.finished_at DESC LIMIT 100`,
    [id],
  )
  const { rows: history } = await client.query<{
    id: string
    action: string
    actor: string | null
    at: Date
    changes: Record<string, unknown>
  }>(
    `SELECT a.id, a.action, s.username AS actor, a.at, a.changes
     FROM audit_entries a LEFT JOIN staff s ON s.id = a.staff_id
     WHERE a.target_id = $1 ORDER BY a.id DESC`,
    [id],
  )
  const candidates = []
  if (current.status === 'waiting_assignment') {
    const { rows: masters } = await client.query<{ id: string; name: string }>(
      'SELECT id, name FROM master_profiles ORDER BY name, id',
    )
    const settings = await readPilotSettings(client)
    const tried = new Set(
      offers
        .filter((offer) => offer.attemptId === current.attemptId)
        .map((offer) => offer.masterId),
    )
    for (const master of masters) {
      const status = await readCandidateStatus(client, current, master.id, settings)
      candidates.push({
        ...master,
        status: status === 'eligible' && tried.has(master.id) ? 'tried' : status,
      })
    }
  }
  const { rows: archivedEstimates } = await client.query<{ estimate: Estimate; at: Date }>(
    'SELECT estimate, recorded_at AS at FROM request_estimate_history WHERE request_id = $1 ORDER BY id',
    [id],
  )
  const estimates = [...archivedEstimates, { estimate: request.estimate, at: null }]
  return { request, offers, notifications, history, candidates, estimates }
}

export async function readMasterRequestHistory(client: PoolClient, id: string) {
  const { rows: visits } = await client.query<RegistryEntry>(
    `SELECT ${entryFields} FROM service_requests r JOIN master_profiles m ON m.id = r.master_id
     WHERE r.master_id = $1 AND r.status = 'confirmed' AND r.starts_at > now() ORDER BY r.starts_at`,
    [id],
  )
  const { rows: offers } = await client.query<RegistryOffer>(
    `SELECT ${offerFields} FROM ${offerTables} WHERE o.master_id = $1 ORDER BY o.created_at DESC LIMIT 100`,
    [id],
  )
  return { visits, offers }
}
