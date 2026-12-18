import { maxMessageLength, maxFirstNameLength } from './max-limits.ts'
import type { FastifyPluginCallback } from 'fastify'
import type { Pool } from 'pg'
import type { MaxConfig } from '../config.ts'
import { invalidRequestMessage, webhookAccessDeniedMessage } from '../constants.ts'
import { receiveEvent } from './inbox.ts'
import type { ChannelAction, ChannelAdapter, ChannelEvent, DeliveryResult } from './types.ts'
import { asObject, logWebhookFailure, matchesSecret } from './webhook.ts'

const maxApiUrl = 'https://platform-api2.max.ru'
const userIdPattern = /^[1-9][0-9]{0,18}$/
const maxKeyboardRows = 30

function readMaxUpdate(input: unknown, botId: string) {
  const update = asObject(input)
  const message = asObject(update?.message)
  const callback = asObject(update?.callback)
  const user = asObject(
    update?.update_type === 'bot_started' ? update.user : (callback?.user ?? message?.sender),
  )
  const externalUserId = user?.user_id

  if (typeof externalUserId !== 'string' || user?.is_bot === true) {
    return
  }

  let action: ChannelAction
  let eventId: string
  let callbackId: string | undefined

  if (update?.update_type === 'bot_started') {
    if (typeof update.timestamp !== 'number' || !Number.isSafeInteger(update.timestamp)) {
      return
    }

    eventId = `start:${externalUserId}:${update.timestamp}`
    action = {
      kind: 'start',
      payload: typeof update.payload === 'string' ? update.payload : undefined,
    }
  } else {
    if (asObject(message?.recipient)?.chat_type !== 'dialog') {
      return
    }

    if (update?.update_type === 'message_callback') {
      if (
        typeof callback?.callback_id !== 'string' ||
        !callback.callback_id ||
        typeof callback.payload !== 'string' ||
        !callback.payload
      ) {
        return
      }

      callbackId = callback.callback_id
      eventId = `callback:${callbackId}`
      action = { kind: 'button', value: callback.payload }
    } else if (update?.update_type === 'message_created') {
      const body = asObject(message?.body)
      if (
        typeof body?.mid !== 'string' ||
        !body.mid ||
        typeof body.text !== 'string' ||
        !body.text
      ) {
        return
      }

      eventId = `message:${body.mid}`
      const start = /^\/start(?:[ \t]+([A-Za-z0-9_-]{1,128}))?$/.exec(body.text.trim())
      action = start ? { kind: 'start', payload: start[1] } : { kind: 'text', text: body.text }
    } else {
      return
    }
  }

  const event: ChannelEvent = {
    eventId,
    route: { channel: 'max', botId, destinationId: externalUserId },
    externalUserId,
    ...(action.kind === 'start' && typeof user?.first_name === 'string'
      ? {
          firstName: user.first_name
            .trim()
            .slice(0, maxFirstNameLength)
            .replace(/[\uD800-\uDBFF]$/, ''),
        }
      : {}),
    action,
  }
  return { event, callbackId }
}

function postToMax(
  token: string,
  path: string,
  query: Record<string, string>,
  body: object,
  sendRequest: typeof fetch,
) {
  const url = new URL(path, maxApiUrl)
  url.search = new URLSearchParams(query).toString()
  return sendRequest(url, {
    method: 'POST',
    headers: { authorization: token, 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(3_000),
    body: JSON.stringify(body),
  })
}

export const registerMaxWebhook: FastifyPluginCallback<{
  pool: Pool
  config: MaxConfig
  sendRequest?: typeof fetch
}> = (app, { pool, config, sendRequest = fetch }, done) => {
  // MAX can send int64 user IDs that cannot be represented exactly as JavaScript numbers.
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    try {
      const update: unknown = JSON.parse(
        body as string,
        (key, value: unknown, context?: { source?: string }) => {
          if (key === 'user_id') {
            const id = typeof value === 'string' ? value : context?.source
            return id && userIdPattern.test(id) ? id : undefined
          }

          return value
        },
      )
      done(null, update)
    } catch {
      const error = Object.assign(new Error(invalidRequestMessage), { statusCode: 400 })
      done(error)
    }
  })

  app.post(
    '/webhooks/max',
    {
      bodyLimit: 128 * 1024,
      onRequest: async (request, reply) => {
        if (!matchesSecret(request.headers['x-max-bot-api-secret'], config.webhookSecret)) {
          await reply.code(403).send({ error: webhookAccessDeniedMessage })
        }
      },
      onResponse: logWebhookFailure('max'),
      schema: {
        body: {
          type: 'object',
          required: ['update_type'],
          properties: {
            update_type: { type: 'string' },
          },
        },
      },
    },
    async (request) => {
      const update = readMaxUpdate(request.body, config.botId)
      if (!update) {
        return { ok: true }
      }

      await receiveEvent(pool, update.event)

      if (update.callbackId) {
        try {
          const response = await postToMax(
            config.token,
            '/answers',
            { callback_id: update.callbackId },
            {},
            sendRequest,
          )
          const result = asObject(await response.json().catch(() => undefined))
          if (!response.ok || result?.success !== true) {
            request.log.warn({ channel: 'max', reason: 'callback_answer_rejected' })
          }
        } catch {
          request.log.warn({ channel: 'max', reason: 'callback_answer_failed' })
        }
      }

      return { ok: true }
    },
  )
  done()
}

export function createMaxAdapter(
  config: MaxConfig,
  sendRequest: typeof fetch = fetch,
): ChannelAdapter {
  return {
    channel: 'max',
    botId: config.botId,

    async send(destinationId, message): Promise<DeliveryResult> {
      const buttons = message.buttons ?? []
      if (
        buttons.length > maxKeyboardRows ||
        !userIdPattern.test(destinationId) ||
        !message.text ||
        message.text.length > maxMessageLength ||
        buttons.some(
          ({ label, value }) => !label || label.length > 128 || !value || value.length > 1024,
        )
      ) {
        return { status: 'permanent_failure', reason: 'invalid_message' }
      }

      const attachments = buttons.length
        ? [
            {
              type: 'inline_keyboard',
              payload: {
                buttons: buttons.map(({ label, value }) => [
                  {
                    type: 'callback',
                    text: label,
                    payload: value,
                  },
                ]),
              },
            },
          ]
        : undefined

      try {
        const response = await postToMax(
          config.token,
          '/messages',
          { user_id: destinationId },
          { text: message.text, attachments },
          sendRequest,
        )

        if (response.ok) {
          const body = asObject(await response.json().catch(() => undefined))
          const sentMessageBody = asObject(asObject(body?.message)?.body)
          if (typeof sentMessageBody?.mid === 'string' && sentMessageBody.mid) {
            return { status: 'sent' }
          }
        }

        if (response.status === 429) {
          return { status: 'temporary_failure', reason: 'rate_limit' }
        }

        if (response.status === 408 || response.status >= 500 || response.status < 400) {
          return { status: 'temporary_failure', reason: 'provider_unavailable' }
        }

        return { status: 'permanent_failure', reason: 'provider_rejected' }
      } catch {
        return { status: 'temporary_failure', reason: 'transport' }
      }
    },
  }
}
