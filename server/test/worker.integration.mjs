import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool, inTransaction } from '../src/db.ts'
import { saveDialogState } from '../src/dialogs/index.ts'
import { enqueueJob, readQueueMetrics } from '../src/jobs/store.ts'
import { createWorker } from '../src/jobs/worker.ts'
import { createTestAdapter } from '../src/messaging/test-adapter.ts'
import { createTelegramAdapter } from '../src/messaging/telegram.ts'
import { migrateDatabase } from '../src/migrations.ts'

const localUrl = readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const databaseUrl = process.env.LIGA_TEST_DATABASE_URL || localUrl
const db = createPool(databaseUrl)

try {
  await db.query('SELECT 1')
} catch {
  await db.end()
  throw new Error(
    'Тестовая база PostgreSQL недоступна. Запустите npm run db:up или проверьте LIGA_TEST_DATABASE_URL и LIGA_DB_PORT.',
  )
}

const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const schemaUrl = new URL(databaseUrl)
schemaUrl.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(schemaUrl.toString())
const telegram = { botId: '123', token: '123:test', webhookSecret: 'secret-for-test' }

before(async () => {
  await migrateDatabase(databaseUrl, schema)
})

beforeEach(async () => {
  await pool.query(
    `TRUNCATE jobs, incoming_events, request_offers, request_estimate_history, service_requests, dialogs, channel_accounts, audit_entries, master_invitations,
       subscription_refunds, subscription_payments, master_trials, master_profiles, users`,
  )
})

after(async () => {
  await pool.end()

  try {
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  } finally {
    await db.end()
  }
})

async function processJobs(worker) {
  for (let count = 0; count < 10; count++) {
    if (!(await worker.processNext())) {
      return
    }
  }

  assert.fail('Очередь не завершилась после обработки десяти заданий')
}

function telegramEvent(updateId, event) {
  return { update_id: updateId, ...event }
}

test('9б, 15е. Просроченная задача и недавние окончательные сбои видны по каналам доставки', async () => {
  await pool.query(
    `INSERT INTO jobs (kind, status, payload, available_at, finished_at, failures)
     VALUES
       ('expire_offer', 'pending', '{}', now() + interval '1 minute', NULL, 0),
       ('deliver_message', 'pending', '{}', now() + interval '2 minutes', NULL, 1),
       ('search', 'pending', '{}', now() - interval '45 seconds', NULL, 0),
       ('deliver_message', 'failed', '{}', now(), now(), 1),
       ('deliver_message', 'failed', '{"route":{"channel":"max"}}', now(), now(), 1),
       ('deliver_message', 'failed', '{"route":{"channel":"telegram"}}', now(), now(), 1),
       ('deliver_message', 'failed', '{"route":{"channel":"max"}}', now(), now() - interval '20 minutes', 1),
       ('search', 'failed', '{}', now(), now(), 4),
       ('deliver_message', 'completed', '{}', now(), now(), 0)`,
  )

  const metrics = await readQueueMetrics(pool)
  assert.equal(metrics.recentDeliveryFailures, 3)
  assert.deepEqual(metrics.recentDeliveryFailuresByChannel, { max: 1, telegram: 1, unknown: 1 })
  assert.ok(metrics.oldestDueJobSeconds >= 45)
  await pool.query("DELETE FROM jobs WHERE kind = 'search' AND status = 'pending'")
  assert.deepEqual(await readQueueMetrics(pool), {
    oldestDueJobSeconds: 0,
    recentDeliveryFailures: 3,
    recentDeliveryFailuresByChannel: { max: 1, telegram: 1, unknown: 1 },
  })
})

test('Вебхук надёжно принимает событие, два канала выполняют тот же диалог', async (t) => {
  const app = createApp({ pool, telegram })
  t.after(() => app.close())
  const testChannel = createTestAdapter(pool, telegram.botId)
  const otherBot = createTestAdapter(pool, 'other-bot')
  const telegramSent = []

  const telegramAdapter = createTelegramAdapter(telegram, async (_url, init) => {
    telegramSent.push(JSON.parse(init.body))
    return Response.json({ ok: true })
  })

  const processed = []

  const conversation = async (client, context) => {
    const { action } = context.event
    processed.push({ ...context, action })
    await saveDialogState(client, context, { lastAction: action.kind })

    if (action.kind === 'start') {
      return {
        text: `Приглашение ${action.payload}`,
        buttons: [{ label: 'Дальше', value: 'next' }],
      }
    }

    return { text: action.kind === 'text' ? action.text : action.value }
  }
  const restartWorker = () =>
    createWorker({
      pool,
      adapters: [telegramAdapter, testChannel.adapter, otherBot.adapter],
      conversation,
    })
  const send = (payload, secret = telegram.webhookSecret) =>
    app.inject({
      method: 'POST',
      url: '/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      payload,
    })
  const start = telegramEvent(100, {
    message: { chat: { id: 321, type: 'private' }, from: { id: 321 }, text: '/start code_1' },
  })

  assert.equal((await send(start, 'неверный')).statusCode, 403)
  const duplicates = await Promise.all(Array.from({ length: 5 }, () => send(start)))
  assert.ok(duplicates.every((response) => response.statusCode === 200))

  const testStart = {
    eventId: '100',
    externalUserId: '321',
    destinationId: 'test-chat',
    action: { kind: 'start', payload: 'code_1' },
  }
  assert.equal(await testChannel.receive(testStart), true)
  assert.equal(await testChannel.receive(testStart), false)
  assert.equal(await otherBot.receive(testStart), true)

  const inbox = await pool.query(
    'SELECT count(*)::int AS count FROM incoming_events WHERE processed_at IS NULL',
  )
  assert.equal(inbox.rows[0].count, 3)
  assert.equal(telegramSent.length, 0)
  await processJobs(restartWorker())

  assert.equal(processed.length, 3)
  const telegramContext = processed.find((item) => item.event.route.channel === 'telegram')
  const testContexts = processed.filter((item) => item.event.route.channel === 'test')
  assert.notEqual(telegramContext.userId, testContexts[0].userId)
  assert.equal(testContexts[0].accountId, testContexts[1].accountId)

  assert.deepEqual(telegramSent[0], {
    chat_id: '321',
    text: 'Приглашение code_1',
    reply_markup: { inline_keyboard: [[{ text: 'Дальше', callback_data: 'next' }]] },
  })

  assert.equal(testChannel.sent[0].destinationId, 'test-chat')
  assert.equal(testChannel.sent[0].message.text, telegramSent[0].text)
  assert.equal(otherBot.sent.length, 1)

  const text = telegramEvent(101, {
    message: { chat: { id: 321, type: 'private' }, from: { id: 321 }, text: 'Синтетический текст' },
  })
  assert.equal((await send(text)).statusCode, 200)
  await processJobs(restartWorker())

  const callback = await send(
    telegramEvent(102, {
      callback_query: {
        id: 'callback-1',
        data: 'next',
        from: { id: 321 },
        message: { chat: { id: 321, type: 'private' } },
      },
    }),
  )

  assert.deepEqual(callback.json(), {
    method: 'answerCallbackQuery',
    callback_query_id: 'callback-1',
  })
  await processJobs(restartWorker())

  assert.deepEqual(processed[3].state, { lastAction: 'start' })
  assert.deepEqual(processed[4].state, { lastAction: 'text' })
  assert.equal(telegramSent[2].text, 'next')
  assert.equal(
    (await pool.query('SELECT 1 FROM incoming_events WHERE event IS NOT NULL')).rowCount,
    0,
  )
  assert.equal((await app.inject('/api/v1/admin/status')).statusCode, 200)
})

test('По истечении аренды новый обработчик подбирает то же задание и сохраняет срок предложения', async () => {
  const originalDeadline = new Date(Date.now() + 300_000)

  const id = await inTransaction(pool, (client) =>
    enqueueJob(client, {
      kind: 'expire_offer',
      payload: { offerId: 'offer-1' },
      availableAt: originalDeadline,
    }),
  )

  const expiredOffers = []

  const restartWorker = () =>
    createWorker({
      pool,
      adapters: [],
      expireOffer: async (_client, payload) => expiredOffers.push(payload.offerId),
    })

  assert.equal(await restartWorker().processNext(), false)

  assert.equal(
    (
      await pool.query('SELECT available_at FROM jobs WHERE id = $1', [id])
    ).rows[0].available_at.getTime(),
    originalDeadline.getTime(),
  )

  await pool.query(
    `UPDATE jobs SET available_at = now() - interval '1 minute', lease_token = gen_random_uuid(),
                    lease_until = now() - interval '1 second' WHERE id = $1`,
    [id],
  )

  const results = await Promise.all([restartWorker().processNext(), restartWorker().processNext()])
  assert.equal(results.filter(Boolean).length, 1)
  assert.deepEqual(expiredOffers, ['offer-1'])
})

test('Исчерпание повторов доставки передаёт исход и ставит следующий поиск в одной транзакции', async () => {
  const attempted = []
  const searched = []

  const payload = {
    route: { channel: 'test', botId: 'fail-bot', destinationId: 'recipient' },
    message: {
      text: 'Обезличенное предложение',
      buttons: [{ label: 'Принять', value: 'offer-1' }],
    },
    requestId: 'request-1',
    offerId: 'offer-1',
  }

  const id = await inTransaction(pool, (client) =>
    enqueueJob(client, { kind: 'deliver_message', payload }),
  )

  const restartWorker = () =>
    createWorker({
      pool,
      adapters: [
        {
          channel: 'test',
          botId: 'fail-bot',
          async send(destinationId, message) {
            attempted.push({ destinationId, message })
            throw new Error('Синтетический сбой адаптера')
          },
        },
      ],
      search: async (_client, searchPayload) => searched.push(searchPayload),
      onDeliverySettled: async (client, delivery, result) => {
        assert.equal(delivery.offerId, payload.offerId)
        assert.deepEqual(result, { status: 'temporary_failure', reason: 'transport' })
        await enqueueJob(client, {
          kind: 'search',
          payload: { requestId: delivery.requestId, attemptId: 'attempt-1' },
        })
      },
    })
  for (let retry = 0; retry < 4; retry++) {
    await pool.query("UPDATE jobs SET available_at = now() - interval '1 second' WHERE id = $1", [
      id,
    ])
    assert.equal(await restartWorker().processNext(), true)
  }

  assert.equal(attempted.length, 4)
  assert.ok(attempted.every((attempt) => JSON.stringify(attempt) === JSON.stringify(attempted[0])))

  assert.deepEqual(
    (await pool.query('SELECT status, failures, last_error FROM jobs WHERE id = $1', [id])).rows[0],
    { status: 'failed', failures: 4, last_error: 'transport' },
  )

  await processJobs(restartWorker())
  assert.deepEqual(searched, [{ requestId: payload.requestId, attemptId: 'attempt-1' }])
})

test('Утратившая актуальность отправка пропускается, известный результат после сбоя применяется без новой отправки', async () => {
  const channel = createTestAdapter(pool)
  const restartWorker = (options) => createWorker({ pool, adapters: [channel.adapter], ...options })

  const addDelivery = (requestId) =>
    inTransaction(pool, (client) =>
      enqueueJob(client, {
        kind: 'deliver_message',
        payload: {
          route: { channel: 'test', botId: 'test-bot', destinationId: 'id' },
          message: { text: 'Уведомление' },
          requestId,
        },
      }),
    )

  const staleId = await addDelivery('stale-request')
  const sentId = await addDelivery('current-request')
  const prepareDelivery = async (_client, payload) =>
    payload.requestId === 'stale-request' ? undefined : payload.message

  const originalWorker = restartWorker({
    prepareDelivery,
    onDeliverySettled: async () => {
      throw new Error('Синтетический сбой применения результата')
    },
  })

  await processJobs(originalWorker)
  assert.equal(channel.sent.length, 1)

  assert.deepEqual(
    (await pool.query('SELECT status, delivery_outcome FROM jobs WHERE id = $1', [staleId]))
      .rows[0],
    { status: 'completed', delivery_outcome: null },
  )

  const status = (
    await pool.query('SELECT status, delivery_outcome FROM jobs WHERE id = $1', [sentId])
  ).rows[0]
  assert.equal(status.status, 'pending')
  assert.equal(status.delivery_outcome.result.status, 'sent')
  await pool.query("UPDATE jobs SET lease_until = now() - interval '1 second' WHERE id = $1", [
    sentId,
  ])

  const recorded = []

  await processJobs(
    restartWorker({
      onDeliverySettled: async (_client, payload, result, occurredAt) =>
        recorded.push({ payload, result, occurredAt }),
    }),
  )

  assert.equal(channel.sent.length, 1)
  assert.equal(recorded[0].payload.requestId, 'current-request')
  assert.equal(recorded[0].occurredAt.toISOString(), status.delivery_outcome.occurredAt)
  assert.equal(
    (await pool.query('SELECT status FROM jobs WHERE id = $1', [sentId])).rows[0].status,
    'completed',
  )
})

test('Потеря ответа БД при записи итоговой доставки оставляет исход для повторного применения', async () => {
  const channel = createTestAdapter(pool)

  const id = await inTransaction(pool, (client) =>
    enqueueJob(client, {
      kind: 'deliver_message',
      payload: {
        route: { channel: 'test', botId: 'test-bot', destinationId: 'recipient' },
        message: { text: 'Уведомление' },
      },
    }),
  )

  await pool.query('UPDATE jobs SET failures = 3 WHERE id = $1', [id])

  const unreliablePool = {
    connect: pool.connect.bind(pool),
    async query(statement, parameters) {
      const result = await pool.query(statement, parameters)

      if (statement.startsWith('UPDATE jobs SET delivery_outcome')) {
        throw new Error('Потерян ответ БД')
      }

      return result
    },
  }

  const interruptedWorker = createWorker({ pool: unreliablePool, adapters: [channel.adapter] })
  assert.equal(await interruptedWorker.processNext(), true)
  assert.equal(channel.sent.length, 1)
  const { rows } = await pool.query('SELECT status, delivery_outcome FROM jobs WHERE id = $1', [id])
  assert.equal(rows[0].status, 'pending')
  assert.deepEqual(rows[0].delivery_outcome.result, { status: 'sent' })

  await pool.query("UPDATE jobs SET lease_until = now() - interval '1 second' WHERE id = $1", [id])
  const settled = []

  const restartedWorker = createWorker({
    pool,
    adapters: [channel.adapter],
    onDeliverySettled: async (_client, _payload, result) => settled.push(result),
  })

  assert.equal(await restartedWorker.processNext(), true)
  assert.deepEqual(settled, [{ status: 'sent' }])
  assert.equal(channel.sent.length, 1)
  assert.equal(
    (await pool.query('SELECT status FROM jobs WHERE id = $1', [id])).rows[0].status,
    'completed',
  )
})
