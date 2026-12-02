import { setTimeout as sleep } from 'node:timers/promises'
import type { Pool, PoolClient } from 'pg'
import { inTransaction } from '../db.ts'
import { processEvent, welcomeConversation, type ConversationHandler } from '../dialogs/index.ts'
import type { ChannelAdapter, DeliveryResult } from '../messaging/types.ts'
import { claimJob, completeJob, failJob, lockClaim, recordDelivery, renewClaim, willFail } from './store.ts'
import type { ClaimedJob, DeliveryPayload, JobPayloads } from './store.ts'

type Handler<T> = (client: PoolClient, payload: T) => Promise<void>

interface WorkerOptions {
  pool: Pool
  adapters: ChannelAdapter[]
  conversation?: ConversationHandler
  search?: Handler<JobPayloads['search']>
  expireOffer?: Handler<JobPayloads['expire_offer']>
  canDeliver?: (client: PoolClient, payload: DeliveryPayload) => Promise<boolean>
  onDeliverySettled?: (
    client: PoolClient,
    payload: DeliveryPayload,
    result: DeliveryResult,
    occurredAt: Date,
  ) => Promise<void>
  logError?: (details: { jobId?: string; requestId?: string; reason: string }) => void
}

export function createWorker(options: WorkerOptions) {
  const { pool, adapters, search, expireOffer, canDeliver, onDeliverySettled, logError } = options
  const conversation = options.conversation ?? welcomeConversation
  const kinds: ClaimedJob['kind'][] = ['process_event', 'deliver_message']
  if (search) kinds.push('search')
  if (expireOffer) kinds.push('expire_offer')

  async function sendMessage({ route, message }: DeliveryPayload): Promise<DeliveryResult> {
    const adapter = adapters.find(item => item.channel === route.channel && item.botId === route.botId)
    if (!adapter) return { status: 'permanent_failure', reason: 'adapter_not_configured' }

    try {
      return await adapter.send(route.destinationId, message)
    } catch {
      return { status: 'temporary_failure', reason: 'transport' }
    }
  }

  async function deliver(job: Extract<ClaimedJob, { kind: 'deliver_message' }>) {
    const { payload } = job
    let outcome = job.deliveryOutcome
    if (!outcome) {
      const allowed = await inTransaction(pool, async client => {
        if (!await lockClaim(client, job)) return false
        if (canDeliver && !await canDeliver(client, payload)) {
          await completeJob(client, job)
          return false
        }
        await renewClaim(client, job)
        return true
      })
      if (!allowed) return

      const result = await sendMessage(payload)
      if (result.status === 'temporary_failure' && !willFail(job, false)) {
        await inTransaction(pool, client => failJob(client, job, result.reason, false, result.retryAfterSeconds))
        return
      }

      outcome = { result, occurredAt: new Date().toISOString() }
      try {
        if (!await recordDelivery(pool, job, outcome)) return
      } catch {
        // При потере ответа БД следующий захват проверит сохранённый результат.
        logError?.({ jobId: job.id, requestId: payload.requestId, reason: 'delivery_record_failed' })
        return
      }
    }

    const { result, occurredAt } = outcome
    try {
      await inTransaction(pool, async client => {
        if (!await lockClaim(client, job)) return
        await onDeliverySettled?.(client, payload, result, new Date(occurredAt))
        if (result.status === 'sent') {
          await completeJob(client, job)
        } else {
          await failJob(client, job, result.reason, result.status === 'permanent_failure')
        }
      })
    } catch {
      // После записи результата всплытие задания повторит применение результата без отправки сообщения.
      logError?.({ jobId: job.id, requestId: payload.requestId, reason: 'delivery_settlement_failed' })
    }
  }

  async function processNext() {
    const job = await claimJob(pool, kinds)
    if (!job) return false

    try {
      if (job.kind === 'deliver_message') {
        await deliver(job)
        return true
      }

      await inTransaction(pool, async client => {
        if (!await lockClaim(client, job)) return
        if (job.kind === 'process_event') await processEvent(client, job.payload.inboxId, conversation)
        if (job.kind === 'search') await search?.(client, job.payload)
        if (job.kind === 'expire_offer') await expireOffer?.(client, job.payload)
        await completeJob(client, job)
      })
    } catch {
      const requestId = 'requestId' in job.payload ? job.payload.requestId : undefined
      logError?.({ jobId: job.id, requestId, reason: 'job_processing_failed' })
      await inTransaction(pool, client => failJob(client, job, 'job_processing_failed'))
    }
    return true
  }

  async function run(signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        if (await processNext()) continue
      } catch {
        logError?.({ reason: 'queue_unavailable' })
      }

      try {
        await sleep(1_000, undefined, { signal })
      } catch (error) {
        if (!signal.aborted) throw error
      }
    }
  }

  return { processNext, run }
}
