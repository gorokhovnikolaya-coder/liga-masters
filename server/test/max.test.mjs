import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'
import { createApp } from '../src/app.ts'
import { readMaxConfig } from '../src/config.ts'
import { createMaxAdapter, registerMaxWebhook } from '../src/messaging/max.ts'

const max = { botId: '123', token: 'test-token', webhookSecret: 'max-test-secret' }
const send = (app, payload, secret = max.webhookSecret) =>
  app.inject({
    method: 'POST',
    url: '/webhooks/max',
    headers: { 'x-max-bot-api-secret': secret, 'content-type': 'application/json' },
    payload,
  })

test('MAX включается отдельными настройками с постоянным ID бота', () => {
  assert.equal(readMaxConfig({}), undefined)
  assert.throws(() => readMaxConfig({ MAX_BOT_TOKEN: max.token }))
  assert.deepEqual(
    readMaxConfig({
      MAX_BOT_ID: max.botId,
      MAX_BOT_TOKEN: max.token,
      MAX_WEBHOOK_SECRET: max.webhookSecret,
    }),
    max,
  )
})

test('15а. MAX отклоняет неверный секрет и не подтверждает событие при недоступной базе', async (t) => {
  let connections = 0
  const app = createApp({
    max,
    pool: {
      async connect() {
        connections++
        throw new Error('test database unavailable')
      },
    },
  })
  t.after(() => app.close())
  const start = { update_type: 'bot_started', timestamp: 1000, user: { user_id: 321 } }

  assert.equal((await send(app, start, 'wrong-secret')).statusCode, 403)
  assert.equal(connections, 0)
  assert.equal((await send(app, start)).statusCode, 503)
  assert.equal(connections, 1)
  assert.equal((await send(app, '{')).statusCode, 400)
  const groupMessage = {
    update_type: 'message_created',
    message: {
      sender: { user_id: 321 },
      recipient: { chat_type: 'chat' },
      body: { mid: 'm1', text: 'Текст' },
    },
  }
  assert.equal((await send(app, groupMessage)).statusCode, 200)
  assert.equal(connections, 1)
})

test('MAX отправляет текст и клавиатуру и различает временные и постоянные сбои', async () => {
  let status = 200
  const adapter = createMaxAdapter(max, async (url, init) => {
    assert.equal(String(url), 'https://platform-api2.max.ru/messages?user_id=9007199254740993')
    assert.equal(init.headers.authorization, max.token)
    assert.deepEqual(JSON.parse(init.body), {
      text: 'Заявка',
      attachments: [
        {
          type: 'inline_keyboard',
          payload: { buttons: [[{ type: 'callback', text: 'Дальше', payload: 'next' }]] },
        },
      ],
    })
    return Response.json({ message: { body: { mid: 'm2' } } }, { status })
  })
  const message = { text: 'Заявка', buttons: [{ label: 'Дальше', value: 'next' }] }
  const deliver = () => adapter.send('9007199254740993', message)
  assert.deepEqual(await deliver(), { status: 'sent' })
  status = 429
  assert.deepEqual(await deliver(), { status: 'temporary_failure', reason: 'rate_limit' })
  status = 503
  assert.deepEqual(await deliver(), { status: 'temporary_failure', reason: 'provider_unavailable' })
  status = 403
  assert.deepEqual(await deliver(), { status: 'permanent_failure', reason: 'provider_rejected' })
})

test('15е. Ошибки вебхука MAX видны по каналу и HTTP-коду без данных запроса', async (t) => {
  const entries = []
  const app = Fastify({
    logger: { stream: { write: (line) => entries.push(JSON.parse(line)) } },
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  })
  t.after(() => app.close())
  app.setErrorHandler((_error, _request, reply) => reply.code(503).send({}))
  app.register(registerMaxWebhook, {
    config: max,
    pool: {
      async connect() {
        throw new Error('Внутренняя ошибка PostgreSQL')
      },
    },
  })
  const privateText = 'Тестовая улица, 1, +70000000000'
  const message = {
    update_type: 'message_created',
    message: {
      sender: { user_id: 321 },
      recipient: { chat_type: 'dialog' },
      body: { mid: 'm1', text: privateText },
    },
  }
  assert.equal((await send(app, message, 'invalid-secret')).statusCode, 403)
  assert.equal((await send(app, message)).statusCode, 503)
  message.message.recipient.chat_type = 'chat'
  assert.equal((await send(app, message)).statusCode, 200)

  assert.deepEqual(
    entries.map(({ reason, channel, statusCode, reqId }) => [reason, channel, statusCode, reqId]),
    [
      ['webhook_failed', 'max', 403, 'req-1'],
      ['webhook_failed', 'max', 503, 'req-2'],
    ],
  )
  const logs = JSON.stringify(entries)
  for (const value of [max.webhookSecret, 'invalid-secret', privateText, 'Внутренняя ошибка']) {
    assert.ok(!logs.includes(value))
  }
})
