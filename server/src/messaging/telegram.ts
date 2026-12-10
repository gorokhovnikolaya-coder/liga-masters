import { timingSafeEqual } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'
import type { TelegramConfig } from '../config.ts'
import { webhookAccessDeniedMessage } from '../constants.ts'
import { receiveEvent } from './inbox.ts'
import type { ChannelAction, ChannelAdapter, ChannelEvent, DeliveryResult } from './types.ts'

function asObject(input: unknown): Record<string, unknown> | undefined {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    return input as Record<string, unknown>
  }
}

function numberId(input: unknown) {
  return typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : undefined
}

function startOrText(text: string): ChannelAction {
  const startCommandMatch = /^\/start(?:@[A-Za-z0-9_]+)?(?: ([A-Za-z0-9_-]{1,64}))?$/.exec(text)

  if (startCommandMatch) {
    return { kind: 'start', payload: startCommandMatch[1] }
  }

  return { kind: 'text', text }
}

export function readTelegramUpdate(update: unknown, botId: string) {
  const updateBody = asObject(update)
  const eventId = numberId(updateBody?.update_id)

  if (!eventId) {
    return
  }

  const callback = asObject(updateBody?.callback_query)
  const message = asObject(callback ? callback.message : updateBody?.message)
  const chat = asObject(message?.chat)
  const user = asObject(callback ? callback.from : message?.from)
  const externalUserId = numberId(user?.id)
  const destinationId = numberId(chat?.id)

  if (chat?.type !== 'private' || !externalUserId || !destinationId || user?.is_bot === true) {
    return
  }

  let action: ChannelAction
  let callbackId: string | undefined

  if (callback) {
    if (typeof callback.id !== 'string' || typeof callback.data !== 'string') {
      return
    }

    if (!callback.data || Buffer.byteLength(callback.data) > 64) {
      return
    }

    callbackId = callback.id
    action = { kind: 'button', value: callback.data }
  } else {
    if (typeof message?.text !== 'string') {
      return
    }

    action = startOrText(message.text)
  }

  const event: ChannelEvent = {
    eventId,
    route: { channel: 'telegram', botId, destinationId },
    externalUserId,
    action,
  }

  return { event, callbackId }
}

function matchesSecret(header: string | string[] | undefined, secret: string) {
  if (typeof header !== 'string') {
    return false
  }

  const receivedSecret = Buffer.from(header)
  const expectedSecret = Buffer.from(secret)
  return (
    receivedSecret.length === expectedSecret.length &&
    timingSafeEqual(receivedSecret, expectedSecret)
  )
}

export const registerTelegramWebhook: FastifyPluginAsync<{
  pool: Pool
  config: TelegramConfig
}> = async (app, options) => {
  const { pool, config } = options

  app.post(
    '/webhooks/telegram',
    {
      bodyLimit: 128 * 1024,
      onRequest: async (request, reply) => {
        if (
          !matchesSecret(request.headers['x-telegram-bot-api-secret-token'], config.webhookSecret)
        ) {
          await reply.code(403).send({ error: webhookAccessDeniedMessage })
        }
      },
      onResponse: async (request, reply) => {
        if (reply.statusCode >= 400) {
          request.log.warn({
            reason: 'webhook_failed',
            channel: 'telegram',
            statusCode: reply.statusCode,
          })
        }
      },
      schema: {
        body: {
          type: 'object',
          required: ['update_id'],
          properties: {
            update_id: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          },
        },
      },
    },
    async (request) => {
      const update = readTelegramUpdate(request.body, config.botId)

      if (!update) {
        return { ok: true }
      }

      await receiveEvent(pool, update.event)

      if (update.callbackId) {
        return { method: 'answerCallbackQuery', callback_query_id: update.callbackId }
      }

      return { ok: true }
    },
  )
}

export function createTelegramAdapter(
  config: TelegramConfig,
  sendRequest: typeof fetch = fetch,
): ChannelAdapter {
  return {
    channel: 'telegram',
    botId: config.botId,

    async send(destinationId, message): Promise<DeliveryResult> {
      const buttons = message.buttons ?? []

      if (
        !message.text ||
        buttons.some((button) => !button.value || Buffer.byteLength(button.value) > 64)
      ) {
        return { status: 'permanent_failure', reason: 'invalid_message' }
      }

      try {
        const response = await sendRequest(
          `https://api.telegram.org/bot${config.token}/sendMessage`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
            body: JSON.stringify({
              chat_id: destinationId,
              text: message.text,
              reply_markup:
                buttons.length > 0
                  ? {
                      inline_keyboard: buttons.map((button) => [
                        { text: button.label, callback_data: button.value },
                      ]),
                    }
                  : undefined,
            }),
          },
        )

        const telegramResponseBody = asObject(await response.json().catch(() => undefined))

        if (response.ok && telegramResponseBody?.ok === true) {
          return { status: 'sent' }
        }

        const telegramErrorCode =
          typeof telegramResponseBody?.error_code === 'number'
            ? telegramResponseBody.error_code
            : response.status

        if (telegramErrorCode === 429) {
          const retryAfter = asObject(telegramResponseBody?.parameters)?.retry_after

          const retryAfterSeconds =
            typeof retryAfter === 'number' &&
            Number.isSafeInteger(retryAfter) &&
            retryAfter > 0 &&
            retryAfter <= 2_147_483_647
              ? retryAfter
              : undefined

          return { status: 'temporary_failure', reason: 'rate_limit', retryAfterSeconds }
        }

        if (telegramErrorCode === 408 || telegramErrorCode >= 500 || telegramErrorCode < 400) {
          return { status: 'temporary_failure', reason: 'provider_unavailable' }
        }

        return { status: 'permanent_failure', reason: 'provider_rejected' }
      } catch {
        return { status: 'temporary_failure', reason: 'transport' }
      }
    },
  }
}
