import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { ChannelMessage, ChannelRoute, DeliveryResult } from '../messaging/types.ts'

export interface DeliveryPayload {
  route: ChannelRoute
  message?: ChannelMessage
  requestId?: string
  offerId?: string
  requestChange?: true
  requestRecipient?: 'client' | 'master'
  requestVersion?: number
  visit?: { assignmentId: string; userId: string }
}

export interface JobPayloads {
  process_event: { inboxId: string }
  deliver_message: DeliveryPayload
  search: { requestId: string; attemptId: string }
  expire_offer: { offerId: string }
}

type JobKind = keyof JobPayloads

type JobInput = {
  [K in JobKind]: { kind: K; payload: JobPayloads[K] }
}[JobKind]

export interface DeliveryOutcome {
  result: DeliveryResult
  occurredAt: string
}

export type ClaimedJob = JobInput & {
  id: string
  leaseToken: string
  failures: number
  deliveryOutcome: DeliveryOutcome | null
}

const leaseSeconds = 90
const maxFailures = 4

export async function enqueueJob(client: PoolClient, job: JobInput & { availableAt?: Date }) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO jobs (kind, payload, available_at)
     VALUES ($1, $2, COALESCE($3, now())) RETURNING id`,
    [job.kind, job.payload, job.availableAt],
  )

  return rows[0].id
}

export async function readQueueMetrics(pool: Pool) {
  const { rows } = await pool.query<{
    oldestDueJobSeconds: number
    recentDeliveryFailures: number
    recentDeliveryFailuresByChannel: Record<string, number>
  }>(`
    SELECT COALESCE((
      SELECT floor(extract(epoch FROM now() - min(available_at)))::int
      FROM jobs WHERE status = 'pending' AND available_at <= now()
    ), 0) AS "oldestDueJobSeconds",
    COALESCE(sum(failures), 0)::int AS "recentDeliveryFailures",
    COALESCE(jsonb_object_agg(channel, failures), '{}'::jsonb) AS "recentDeliveryFailuresByChannel"
    FROM (
      SELECT COALESCE(payload #>> '{route,channel}', 'unknown') AS channel, count(*)::int AS failures
      FROM jobs
      WHERE kind = 'deliver_message' AND status = 'failed'
        AND finished_at >= now() - interval '15 minutes'
      GROUP BY 1
    ) AS delivery
  `)
  return rows[0]
}

export async function claimJob(pool: Pool, kinds: JobKind[]) {
  const { rows } = await pool.query<ClaimedJob>(
    `WITH next_job AS (
       SELECT id FROM jobs
       WHERE kind = ANY($1::text[]) AND status = 'pending' AND available_at <= now()
         AND (lease_until IS NULL OR lease_until <= now())
       ORDER BY available_at, id
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE jobs SET lease_token = $2, lease_until = now() + make_interval(secs => $3)
     FROM next_job WHERE jobs.id = next_job.id
     RETURNING jobs.id, kind, payload, lease_token AS "leaseToken", failures,
               delivery_outcome AS "deliveryOutcome"`,
    [kinds, randomUUID(), leaseSeconds],
  )

  return rows[0]
}

export async function lockClaim(client: PoolClient, job: ClaimedJob) {
  const { rowCount } = await client.query(
    'SELECT id FROM jobs WHERE id = $1 AND lease_token = $2 FOR UPDATE',
    [job.id, job.leaseToken],
  )

  return rowCount === 1
}

export async function renewClaim(client: PoolClient, job: ClaimedJob) {
  await client.query(
    'UPDATE jobs SET lease_until = clock_timestamp() + make_interval(secs => $3) WHERE id = $1 AND lease_token = $2',
    [job.id, job.leaseToken, leaseSeconds],
  )
}

export async function recordDelivery(pool: Pool, job: ClaimedJob, outcome: DeliveryOutcome) {
  const { rowCount } = await pool.query(
    'UPDATE jobs SET delivery_outcome = $3 WHERE id = $1 AND lease_token = $2',
    [job.id, job.leaseToken, outcome],
  )

  return rowCount === 1
}

export async function completeJob(client: PoolClient, job: ClaimedJob) {
  await client.query(
    `UPDATE jobs SET status = 'completed', finished_at = now(),
       payload = CASE WHEN delivery_outcome->'result'->>'status' = 'sent' AND payload ? 'requestRecipient'
         THEN jsonb_build_object('requestId', payload->>'requestId',
           'requestRecipient', payload->>'requestRecipient', 'channel', payload #>> '{route,channel}')
         ELSE '{}'::jsonb END,
       lease_token = NULL, lease_until = NULL, last_error = NULL
     WHERE id = $1 AND lease_token = $2`,
    [job.id, job.leaseToken],
  )
}

export function willFail(job: ClaimedJob, permanent: boolean) {
  return permanent || job.failures + 1 >= maxFailures
}

export async function failJob(
  client: PoolClient,
  job: ClaimedJob,
  reason: string,
  permanent = false,
  retryAfterSeconds = 0,
) {
  const terminal = willFail(job, permanent)
  const delaySeconds = Math.max(2 ** job.failures, retryAfterSeconds)

  await client.query(
    `UPDATE jobs SET status = $3, finished_at = CASE WHEN $4 THEN now() END,
       available_at = now() + make_interval(secs => $5), failures = failures + 1,
       last_error = $6, lease_token = NULL, lease_until = NULL
     WHERE id = $1 AND lease_token = $2`,
    [job.id, job.leaseToken, terminal ? 'failed' : 'pending', terminal, delaySeconds, reason],
  )
}
