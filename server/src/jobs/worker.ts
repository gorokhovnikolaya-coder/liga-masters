import { setTimeout as sleep } from 'node:timers/promises'
import type { Pool, PoolClient } from 'pg'
import { inTransaction } from '../db.ts'
import { processEvent, type ConversationHandler } from '../dialogs/index.ts'
import { handleOnboarding } from '../dialogs/onboarding.ts'
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelRoute,
  DeliveryResult,
} from '../messaging/types.ts'
import {
  claimJob,
  completeJob,
  failJob,
  lockClaim,
  recordDelivery,
  renewClaim,
  willFail,
} from './store.ts'
import type { ClaimedJob, DeliveryPayload, JobPayloads } from './store.ts'

type Handler<T> = (client: PoolClient, payload: T) => Promise<void>

interface WorkerOptions {
  pool: Pool
  adapters: ChannelAdapter[]
  conversation?: ConversationHandler
  search?: Handler<JobPayloads['search']>
  expireOffer?: Handler<JobPayloads['expire_offer']>
  prepareDelivery?: (
    client: PoolClient,
    payload: DeliveryPayload,
  ) => Promise<ChannelMessage | undefined>
  onDeliverySettled?: (
    client: PoolClient,
    payload: DeliveryPayload,
    result: DeliveryResult,
    occurredAt: Date,
  ) => Promise<void>
  logError?: (details: { jobId?: string; requestId?: string; reason: string }) => void
}

export function createWorker(options: WorkerOptions) {
  const { pool, adapters, search, expireOffer, prepareDelivery, onDeliverySettled, logError } =
    options
  const conversation: ConversationHandler =
    options.conversation ?? ((client, context) => handleOnboarding(client, context, adapters))
  const handledJobKinds: ClaimedJob['kind'][] = ['process_event', 'deliver_message']

  if (search) {
    handledJobKinds.push('search')
  }

  if (expireOffer) {
    handledJobKinds.push('expire_offer')
  }

  async function sendMessage(
    route: ChannelRoute,
    message: ChannelMessage,
  ): Promise<DeliveryResult> {
    const adapter = adapters.find(
      (adapter) => adapter.channel === route.channel && adapter.botId === route.botId,
    )

    if (!adapter) {
      return { status: 'permanent_failure', reason: 'adapter_not_configured' }
    }

    try {
      return await adapter.send(route.destinationId, message)
    } catch {
      return { status: 'temporary_failure', reason: 'transport' }
    }
  }

  async function deliver(job: Extract<ClaimedJob, { kind: 'deliver_message' }>) {
    const { payload } = job
    let deliveryOutcome = job.deliveryOutcome

    if (!deliveryOutcome) {
      const message = await inTransaction(pool, async (client) => {
        if (!(await lockClaim(client, job))) {
          return
        }

        const message = prepareDelivery ? await prepareDelivery(client, payload) : payload.message
        if (!message) {
          await completeJob(client, job)
          return
        }

        await renewClaim(client, job)
        return message
      })

      if (!message) {
        return
      }

      const deliveryResult = await sendMessage(payload.route, message)

      if (deliveryResult.status === 'temporary_failure' && !willFail(job, false)) {
        await inTransaction(pool, (client) =>
          failJob(client, job, deliveryResult.reason, false, deliveryResult.retryAfterSeconds),
        )
        return
      }

      deliveryOutcome = { result: deliveryResult, occurredAt: new Date().toISOString() }

      try {
        if (!(await recordDelivery(pool, job, deliveryOutcome))) {
          return
        }
      } catch {
        // Ответ БД может потеряться после записи результата. При следующем захвате задания читаем этот результат.
        logError?.({
          jobId: job.id,
          requestId: payload.requestId,
          reason: 'delivery_record_failed',
        })
        return
      }
    }

    const { result: deliveryResult, occurredAt } = deliveryOutcome

    try {
      await inTransaction(pool, async (client) => {
        if (!(await lockClaim(client, job))) {
          return
        }

        await onDeliverySettled?.(client, payload, deliveryResult, new Date(occurredAt))

        if (deliveryResult.status === 'sent') {
          await completeJob(client, job)
        } else {
          await failJob(
            client,
            job,
            deliveryResult.reason,
            deliveryResult.status === 'permanent_failure',
          )
        }
      })
    } catch {
      // При повторной обработке используем сохранённый результат, поэтому сообщение не отправляется повторно.
      logError?.({
        jobId: job.id,
        requestId: payload.requestId,
        reason: 'delivery_settlement_failed',
      })
    }
  }

  async function processNext() {
    const job = await claimJob(pool, handledJobKinds)

    if (!job) {
      return false
    }

    try {
      if (job.kind === 'deliver_message') {
        await deliver(job)
        return true
      }

      await inTransaction(pool, async (client) => {
        if (!(await lockClaim(client, job))) {
          return
        }

        if (job.kind === 'process_event') {
          await processEvent(client, job.payload.inboxId, conversation)
        }

        if (job.kind === 'search') {
          await search?.(client, job.payload)
        }

        if (job.kind === 'expire_offer') {
          await expireOffer?.(client, job.payload)
        }

        await completeJob(client, job)
      })
    } catch {
      const requestId = 'requestId' in job.payload ? job.payload.requestId : undefined
      logError?.({ jobId: job.id, requestId, reason: 'job_processing_failed' })
      await inTransaction(pool, (client) => failJob(client, job, 'job_processing_failed'))
    }

    return true
  }

  async function run(signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        if (await processNext()) {
          continue
        }
      } catch {
        logError?.({ reason: 'queue_unavailable' })
      }

      try {
        await sleep(1_000, undefined, { signal })
      } catch (error) {
        if (!signal.aborted) {
          throw error
        }
      }
    }
  }

  return { processNext, run }
}
