import assert from 'node:assert/strict'
import { hashPassword } from '../src/admin/staff.ts'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool, inTransaction } from '../src/db.ts'
import { enqueueJob } from '../src/jobs/store.ts'
import { createWorker } from '../src/jobs/worker.ts'
import { receiveEvent } from '../src/messaging/inbox.ts'
import { createTelegramAdapter } from '../src/messaging/telegram.ts'
import { createTestAdapter } from '../src/messaging/test-adapter.ts'
import { migrateDatabase } from '../src/migrations.ts'
import { answerOffer, createDispatchHandlers } from '../src/requests/dispatch.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const url = new URL(databaseUrl)
url.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(url.toString())
const channel = createTestAdapter(pool)
const newWorker = (adapters = [channel.adapter]) =>
  createWorker({ pool, adapters, ...createDispatchHandlers(adapters) })
const estimate = {
  kind: 'diagnostic',
  version: 1,
  minutes: 45,
  category: { code: 'electric', name: 'Электрика' },
  terms: 'Выезд 500 ₽',
}
const hours = Object.fromEntries(
  Array.from({ length: 7 }, (_, index) => [index + 1, [{ start: '08:00', end: '20:00' }]]),
)
const start = new Date(Date.now() + 86_400_000)
start.setUTCHours(9, 0, 0, 0)
let sequence = 0

before(async () => {
  await db.query('SELECT 1')
  await migrateDatabase(databaseUrl, schema)
  await pool.query(`
    WITH owner AS (INSERT INTO staff(username, password_hash) VALUES ('owner', 'test') RETURNING id)
    INSERT INTO price_versions(staff_id, positions, catalogs, diagnostic)
    SELECT id, '[]', '{}', '{}' FROM owner`)
  await pool.query('UPDATE pilot_settings SET data = data || $1', [
    {
      workingHours: hours,
      zones: [{ code: 'center', name: 'Центр' }],
      bookingDays: 4,
      slotMinutes: 30,
    },
  ])
})

after(async () => {
  await pool.end()
  try {
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  } finally {
    await db.end()
  }
})

async function addMaster(destination, { paid = false, channel = 'test', botId = 'test-bot' } = {}) {
  const {
    rows: [master],
  } = await pool.query(
    `
    WITH person AS (INSERT INTO users DEFAULT VALUES RETURNING id),
    account AS (
      INSERT INTO channel_accounts(user_id, channel, external_user_id)
      SELECT id, $3, $1 FROM person RETURNING id
    ), dialog AS (
      INSERT INTO dialogs(account_id, bot_id, destination_id) SELECT id, $4, $1 FROM account
    )
    INSERT INTO master_profiles(user_id, name, contact, contact_method, categories, specializations, zones,
       diagnostic, verified, status, weekly)
    SELECT id, $1, '', 'telegram', ARRAY['electric'], ARRAY[]::text[], ARRAY['center'], true, true, 'active', $2 FROM person
    RETURNING id, user_id`,
    [destination, hours, channel, botId],
  )
  if (paid) {
    await pool.query(
      `
      INSERT INTO subscription_payments(master_id, start_at, end_at, paid_at, amount, basis)
      VALUES ($1, now() - interval '1 day', now() + interval '30 days', now(), 100000, 'test')`,
      [master.id],
    )
  }
  return master
}

async function addRequest(destination, startsAt = start) {
  const id = randomUUID()
  const attemptId = randomUUID()
  await inTransaction(pool, async (client) => {
    await client.query(
      `
      WITH person AS (INSERT INTO users DEFAULT VALUES RETURNING id),
      account AS (
        INSERT INTO channel_accounts(user_id, channel, external_user_id) SELECT id, 'test', $6 FROM person
      )
      INSERT INTO service_requests(id, user_id, channel, route, status, selection, description, zone,
        address, phone, access_notes, price_version, estimate, starts_at, search_id)
      SELECT $1,id,'test',$2,'waiting_assignment','{}','Описание с личными данными','center',
        'Секретный адрес','123456789','Код домофона',1,$3,$4,$5 FROM person`,
      [
        id,
        { channel: 'test', botId: 'test-bot', destinationId: destination },
        estimate,
        startsAt,
        attemptId,
        destination,
      ],
    )
    await enqueueJob(client, { kind: 'search', payload: { requestId: id, attemptId } })
  })
  return id
}

async function drain(worker = newWorker()) {
  let processed = 0
  while (await worker.processNext()) {
    assert.ok(++processed < 40, 'Очередь не завершилась')
  }
}

async function send(destination, value, kind = 'button') {
  await channel.receive({
    externalUserId: destination,
    destinationId: destination,
    eventId: String(++sequence),
    action: kind === 'text' ? { kind, text: value } : { kind, value },
  })
}

function messages(destination) {
  return channel.sent
    .filter(({ destinationId }) => destinationId === destination)
    .map(({ message }) => message)
}
function button(destination, label) {
  const message = messages(destination).at(-1)
  const found = message?.buttons?.find((button) => label.test(button.label))
  assert.ok(found, `Кнопка ${label} в ${JSON.stringify(message)}`)
  return found.value
}
async function request(id) {
  const { rows } = await pool.query('SELECT * FROM service_requests WHERE id = $1', [id])
  return rows[0]
}
async function isolate() {
  await pool.query("UPDATE master_profiles SET status = 'paused'")
  channel.sent.length = 0
}

test('Сценарии 2, 3 и 10: адрес видит только назначенный мастер, выполнение списывает резерв', async () => {
  await isolate()
  const { id: masterId } = await addMaster('master')
  const id = await addRequest('customer')
  await drain()
  const offer = messages('master').at(-1)
  assert.ok(offer, 'Мастер должен получить предложение из очереди')
  assert.match(offer.text, /Диагностический выезд.*Электрика/s)
  assert.doesNotMatch(offer.text, /Секретный|личными|123456789|домофона/)
  const accept = button('master', /^Принять$/)
  await send('stranger', accept)
  await drain()
  assert.equal((await request(id)).status, 'waiting_assignment')
  await send('master', accept)
  await send('master', accept)
  await drain()
  assert.equal((await request(id)).master_id, masterId)
  assert.match(messages('customer').at(-1).text, /Визит подтверждён/)
  const visit = button('master', /^Открыть визит$/)
  await send('stranger', visit)
  await send('master', visit)
  await drain()
  assert.match(messages('master').at(-1).text, /Секретный адрес.*123456789/s)
  assert.doesNotMatch(messages('stranger').at(-1).text, /Секретный адрес/)
  await pool.query(
    "UPDATE service_requests SET starts_at = now() - interval '1 minute' WHERE id = $1",
    [id],
  )
  await send('master', visit)
  await drain()
  await send('master', button('master', /^Работы выполнены$/))
  await drain()
  await send('master', '1500,50', 'text')
  await drain()
  await send('master', button('master', /^Неизвестно$/))
  await drain()
  await send('master', button('master', /^Менял/))
  await drain()
  assert.equal((await request(id)).status, 'completed')
  assert.deepEqual((await request(id)).visit_result, {
    price: 150050,
    paid: null,
    termsChanged: true,
  })
  const { rows } = await pool.query('SELECT outcome FROM master_trials WHERE master_id = $1', [
    masterId,
  ])
  assert.deepEqual(rows, [{ outcome: 'completed' }])
  assert.match(messages('customer').at(-1).text, /Выполнена/)
})

async function offers(id) {
  const { rows } = await pool.query(
    'SELECT * FROM request_offers WHERE request_id = $1 ORDER BY created_at, id',
    [id],
  )
  return rows
}

test('Сценарии 4, 9, 13 и 17: порядок отправки, отказ, перезапуск, истечение, ошибка и новый поиск', async () => {
  await isolate()
  const { id: timed } = await addMaster('timed')
  const { id: broken } = await addMaster('broken')
  const { id: first } = await addMaster('first')
  const history = await addRequest('history')
  await pool.query("UPDATE service_requests SET status = 'cancelled' WHERE id = $1", [history])
  await pool.query(
    `
    INSERT INTO request_offers (request_id, attempt_id, master_id, route, source, status, sent_at, closed_at, starts_at, ends_at)
    VALUES ($1, $2, $3, '{}', 'manual', 'declined', now() - interval '8 days', now() - interval '8 days',
              now() - interval '7 days', now() - interval '7 days' + interval '45 minutes'),
           ($1, $2, $4, '{}', 'automatic', 'declined', now() - interval '1 day', now() - interval '1 day',
              now(), now() + interval '45 minutes')`,
    [history, randomUUID(), timed, broken],
  )

  const failingAdapter = {
    ...channel.adapter,
    async send(destination, message) {
      if (
        destination === 'broken' &&
        message.buttons?.some(({ value }) => value.startsWith('/offer'))
      ) {
        return { status: 'permanent_failure', reason: 'provider_rejected' }
      }
      return channel.adapter.send(destination, message)
    },
  }
  const requestId = await addRequest('time-customer')
  await drain(newWorker([failingAdapter]))
  assert.deepEqual(
    (await offers(requestId)).map(({ master_id }) => master_id),
    [first],
  )
  const firstOffer = (await offers(requestId))[0]
  assert.equal(firstOffer.expires_at - firstOffer.sent_at, 300_000)
  await send('first', button('first', /^Отклонить$/))
  await drain(newWorker([failingAdapter]))
  assert.match(messages('first').at(-1).text, /отклонили/)
  const lateAccept = button('timed', /^Принять$/)
  const [declined, active] = await offers(requestId)
  assert.equal(declined.status, 'declined')
  assert.equal(active.master_id, timed)
  assert.equal(active.status, 'active')
  // При перезапуске срок берётся из базы. Переносим часы только для этого предложения и его задания.
  await pool.query("UPDATE request_offers SET expires_at = now() - interval '1 ms' WHERE id = $1", [
    active.id,
  ])
  await pool.query(
    "UPDATE jobs SET available_at = now() WHERE kind = 'expire_offer' AND payload->>'offerId' = $1",
    [active.id],
  )
  await drain(newWorker([failingAdapter]))
  await send('timed', lateAccept)
  await drain(newWorker([failingAdapter]))
  assert.match(messages('timed').at(-1).text, /Срок предложения истёк/)
  assert.deepEqual(
    (await offers(requestId)).map(({ status }) => status),
    ['declined', 'expired', 'delivery_failed'],
  )
  assert.equal((await offers(requestId))[2].delivery_error, 'provider_rejected')
  const waiting = await request(requestId)
  assert.equal(waiting.status, 'waiting_time')
  await send('time-customer', button('time-customer', /^Выбрать время$/))
  await drain()
  await send('time-customer', button('time-customer', /^\d{2}\.\d{2}/))
  await drain()
  await send('time-customer', button('time-customer', /^Подтвердить/))
  await drain()
  const retried = await request(requestId)
  assert.equal(retried.status, 'waiting_assignment')
  assert.notEqual(retried.search_id, active.attempt_id)
  assert.equal(retried.number, waiting.number)
  assert.equal((await offers(requestId)).at(-1).attempt_id, retried.search_id)
})

test('Сценарий 5: пересекающиеся предложения одному мастеру подтверждают только одну бронь', async () => {
  await isolate()
  const { id: masterId, user_id: userId } = await addMaster('paid-master', { paid: true })
  const one = await addRequest('overlap-one')
  const two = await addRequest('overlap-two', new Date(start.getTime() + 30 * 60_000))
  await drain()
  const [offerOne] = await offers(one)
  const [offerTwo] = await offers(two)
  const answers = await Promise.all(
    [offerOne, offerTwo].map((offer) =>
      inTransaction(pool, (client) => answerOffer(client, offer.id, userId, true, offer.route)),
    ),
  )
  assert.equal(answers.filter((message) => message === undefined).length, 1)
  assert.match(answers.find(Boolean).text, /Время визита больше недоступно/)
  await drain()
  const requests = await Promise.all([request(one), request(two)])
  assert.deepEqual(requests.map(({ status }) => status).sort(), ['confirmed', 'waiting_time'])
  assert.equal(requests.find(({ status }) => status === 'confirmed').master_id, masterId)
  assert.equal(
    (
      await pool.query(
        'SELECT id FROM service_requests WHERE master_id = $1 AND booked_until IS NOT NULL',
        [masterId],
      )
    ).rowCount,
    1,
  )
})

test('Сценарии 6 и 7: отмена отзывает предложение, освобождает резерв и защищает от задержанной доставки карточки', async () => {
  await isolate()
  const { id: masterId } = await addMaster('cancel-master')
  const openId = await addRequest('open-customer')
  await drain()
  const acceptOpen = button('cancel-master', /^Принять$/)
  await send('open-customer', '/r x ' + openId + ' 1')
  await drain()
  await send('cancel-master', acceptOpen)
  await drain()
  assert.equal((await request(openId)).status, 'cancelled')
  assert.deepEqual(
    (await offers(openId)).map(({ status, close_reason }) => [status, close_reason]),
    [['revoked', 'client_cancelled']],
  )
  assert.match(messages('cancel-master').at(-1).text, /Отменена/)

  const confirmedId = await addRequest('cancel-customer')
  await drain()
  await send('cancel-master', button('cancel-master', /^Принять$/))
  await drain()
  const visit = button('cancel-master', /^Открыть визит$/)
  const confirmed = await request(confirmedId)
  assert.ok(confirmed.booked_until)
  await send('cancel-master', visit)
  assert.equal(await newWorker().processNext(), true)
  const {
    rows: [job],
  } = await pool.query(
    `
    UPDATE jobs SET available_at = now() + interval '1 day' WHERE payload->>'requestId' = $1
      AND payload ? 'visit' RETURNING id, payload`,
    [confirmedId],
  )
  assert.doesNotMatch(JSON.stringify(job.payload), /Секретный адрес|123456789/)
  await send('cancel-customer', '/r x ' + confirmedId + ' ' + confirmed.version)
  await drain()
  const cancelled = await request(confirmedId)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.booked_until, null)
  assert.equal(
    (await pool.query('SELECT outcome FROM master_trials WHERE master_id = $1', [masterId])).rows[0]
      .outcome,
    'released',
  )
  await pool.query('UPDATE jobs SET available_at = now() WHERE id = $1', [job.id])
  await drain()
  assert.doesNotMatch(
    messages('cancel-master')
      .map(({ text }) => text)
      .join('\n'),
    /Секретный адрес/,
  )
  assert.match(messages('cancel-master').at(-1).text, /Отменена/)
})

test('Сценарии 7 и 18: отказ до визита запускает замену, несостоявшиеся работы освобождают пробное право', async () => {
  await isolate()
  const { id: original } = await addMaster('original')
  const id = await addRequest('replacement-customer')
  await drain()
  await send('original', button('original', /^Принять$/))
  await drain()
  const initial = await request(id)
  const { id: replacement } = await addMaster('replacement')
  await send('original', button('original', /^Открыть визит$/))
  await drain()
  await send('original', button('original', /^Не смогу приехать$/))
  await drain()
  await send('original', 'Перенесли смену', 'text')
  await drain()
  assert.equal((await request(id)).booked_until, null)
  assert.equal((await request(id)).search_id, initial.search_id)
  assert.equal((await request(id)).starts_at.getTime(), initial.starts_at.getTime())
  assert.equal((await offers(id))[0].visit_reason, 'Перенесли смену')
  assert.match(messages('replacement-customer').at(-1).text, /Ищем замену/)
  await send('replacement', button('replacement', /^Принять$/))
  await drain()
  await pool.query('UPDATE service_requests SET starts_at = now() WHERE id = $1', [id])
  await send('replacement', button('replacement', /^Открыть визит$/))
  await drain()
  await send('replacement', button('replacement', /^Работы не состоялись$/))
  await drain()
  await send('replacement', 'Клиента не было на объекте', 'text')
  await drain()
  assert.equal((await request(id)).status, 'cancelled')
  assert.deepEqual(
    (await offers(id)).map(({ visit_outcome }) => visit_outcome),
    ['declined', 'no_work'],
  )
  const { rows } = await pool.query(
    'SELECT outcome FROM master_trials WHERE master_id = ANY($1::uuid[])',
    [[original, replacement]],
  )
  assert.deepEqual(
    rows.map(({ outcome }) => outcome),
    ['released', 'released'],
  )
  assert.match(messages('replacement-customer').at(-1).text, /Работы не состоялись/)
})

test('Сценарий 12: Telegram доставляет предложение и передаёт ответ в общую операцию', async () => {
  await isolate()
  const telegram = { botId: '123', token: '123:test', webhookSecret: 'test-secret' }
  const app = createApp({ pool, telegram })
  try {
    const telegramMessages = []
    const adapter = createTelegramAdapter(telegram, async (_url, init) => {
      const message = JSON.parse(init.body)
      for (const { callback_data } of message.reply_markup?.inline_keyboard.flat() ?? []) {
        assert.ok(Buffer.byteLength(callback_data) <= 64)
      }
      telegramMessages.push(message)
      return Response.json({ ok: true })
    })
    const { id: masterId } = await addMaster('626', { channel: 'telegram', botId: '123' })
    const id = await addRequest('webhook-customer')
    const worker = newWorker([channel.adapter, adapter])
    await drain(worker)
    assert.match(telegramMessages.at(-1).text, /Диагностический выезд/)
    assert.doesNotMatch(telegramMessages.at(-1).text, /Секретный адрес/)
    let callback = telegramMessages.at(-1).reply_markup.inline_keyboard[0][0].callback_data
    async function callbackEvent() {
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/telegram',
        headers: { 'x-telegram-bot-api-secret-token': telegram.webhookSecret },
        payload: {
          update_id: ++sequence,
          callback_query: {
            id: 'button',
            data: callback,
            from: { id: 626 },
            message: { chat: { id: 626, type: 'private' } },
          },
        },
      })
      assert.equal(response.statusCode, 200)
      await drain(worker)
    }
    await callbackEvent()
    assert.equal((await request(id)).master_id, masterId)
    callback = telegramMessages.at(-1).reply_markup.inline_keyboard[0][0].callback_data
    await callbackEvent()
    assert.match(telegramMessages.at(-1).text, /Секретный адрес/)
  } finally {
    await app.close()
  }
})

test('Сценарии 6 и 7: единственный мастер с пробным правом заново соглашается на перенос', async () => {
  await isolate()
  const { id: masterId } = await addMaster('move-master')
  const id = await addRequest('move-customer')
  await drain()
  await send('move-master', button('move-master', /^Принять$/))
  await drain()
  const old = await request(id)
  const proposed = new Date(start.getTime() + 30 * 60_000)
  await pool.query('UPDATE service_requests SET proposed_at = $2 WHERE id = $1', [id, proposed])
  await send('move-customer', '/r m ' + id + ' ' + old.version)
  await drain()
  const moved = await request(id)
  assert.equal(moved.status, 'waiting_assignment')
  assert.equal(moved.booked_until, null)
  assert.equal(moved.starts_at.getTime(), proposed.getTime())
  assert.notEqual(moved.search_id, old.search_id)
  const [previous] = await offers(id)
  assert.equal(previous.visit_outcome, 'rescheduled')
  assert.equal(previous.starts_at.getTime(), old.starts_at.getTime())
  assert.equal(previous.ends_at.getTime(), old.booked_until.getTime())
  await send('move-master', button('move-master', /^Принять$/))
  await drain()
  assert.equal((await request(id)).status, 'confirmed')
  const { rows } = await pool.query(
    'SELECT outcome FROM master_trials WHERE master_id = $1 ORDER BY reserved_at',
    [masterId],
  )
  assert.deepEqual(rows, [{ outcome: 'released' }, { outcome: null }])
})

test('Сценарии 4 и 9: срок ответа начинается после доставки и проверяется до фонового закрытия', async () => {
  await isolate()
  await addMaster('slow-master')
  const id = await addRequest('slow-customer')
  const { promise: sending, resolve: markSending } = Promise.withResolvers()
  const { promise: acknowledged, resolve: acknowledge } = Promise.withResolvers()
  const worker = newWorker([
    {
      ...channel.adapter,
      async send(destination, message) {
        markSending()
        await acknowledged
        return channel.adapter.send(destination, message)
      },
    },
  ])
  await worker.processNext()
  const delivery = worker.processNext()
  try {
    await Promise.race([sending, delivery])
    const [offer] = await offers(id)
    assert.equal(offer.status, 'sending')
    assert.equal(offer.expires_at, null)
  } finally {
    acknowledge()
    await delivery
  }
  const [delivered] = await offers(id)
  assert.equal(delivered.expires_at - delivered.sent_at, 300_000)
  await pool.query("UPDATE request_offers SET expires_at = now() - interval '1 ms' WHERE id = $1", [
    delivered.id,
  ])
  await send('slow-master', button('slow-master', /^Принять$/))
  await drain(worker)
  assert.equal((await offers(id))[0].status, 'expired')
  assert.equal((await request(id)).status, 'waiting_time')
  assert.match(messages('slow-master').at(-1).text, /Срок предложения истёк/)
})

test('Сценарии 2 и 4: проверка расписания перед доставкой и допуска перед принятием', async () => {
  await isolate()
  const { id: masterId } = await addMaster('unavailable-master', { paid: true })
  const id = await addRequest('unavailable-customer')
  const worker = newWorker()
  assert.equal(await worker.processNext(), true)
  assert.equal((await offers(id))[0].status, 'sending')
  await pool.query("UPDATE master_profiles SET weekly = '{}' WHERE id = $1", [masterId])
  await drain(worker)
  assert.equal(messages('unavailable-master').length, 0)
  assert.equal((await offers(id))[0].close_reason, 'slot_unavailable')
  assert.equal((await request(id)).status, 'waiting_time')

  await pool.query('UPDATE master_profiles SET weekly = $2 WHERE id = $1', [masterId, hours])
  await pool.query(
    "INSERT INTO master_trials(master_id, assignment_id, outcome, settled_at) VALUES ($1, $2, 'completed', now())",
    [masterId, randomUUID()],
  )
  const nextId = await addRequest('access-customer')
  await drain(worker)
  await pool.query('UPDATE subscription_payments SET voided_at = now() WHERE master_id = $1', [
    masterId,
  ])
  await send('unavailable-master', button('unavailable-master', /^Принять$/))
  await drain(worker)
  assert.equal((await offers(nextId))[0].close_reason, 'access_unavailable')
  assert.equal((await request(nextId)).booked_until, null)
  assert.match(messages('unavailable-master').at(-1).text, /подписка или свободное пробное право/)
})

test('Сценарии 9 и 10: реестр защищён, фильтрует открытые заявки и показывает ошибку доставки', async () => {
  await isolate()
  const master = await addMaster('registry-master')
  const id = await addRequest('registry-client')
  await drain()
  const saved = await request(id)
  await pool.query(
    "UPDATE request_offers SET delivery_error = 'test_failure' WHERE request_id = $1",
    [id],
  )
  const app = createApp({ pool })
  try {
    const path = '/api/v1/admin/requests'
    assert.equal((await app.inject(path)).statusCode, 401)
    const cookie = await signInAdmin(app)
    const response = await app.inject({
      url: path + '?number=' + saved.number + '&masterId=' + master.id + '&zone=center',
      headers: { cookie },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(
      response.json().entries.map((entry) => entry.id),
      [id],
    )
    const detail = await app.inject({ url: path + '/' + id, headers: { cookie } })
    assert.equal(detail.statusCode, 200)
    assert.equal(detail.json().offers[0].deliveryError, 'test_failure')
    assert.equal(detail.json().request.estimate.version, 1)
  } finally {
    await app.close()
  }
})

async function signInAdmin(app) {
  const password = 'registry-password'
  await pool.query("UPDATE staff SET password_hash = $1 WHERE username = 'owner'", [
    await hashPassword(password),
  ])
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/login',
    payload: { username: 'owner', password },
  })
  assert.equal(login.statusCode, 200)
  return login.cookies[0].name + '=' + login.cookies[0].value
}

test('Сценарии 5, 16а и 16б: пауза, ручное предложение, отзыв и внешнее согласие', async () => {
  await isolate()
  const masters = await Promise.all(
    ['one', 'two', 'three'].map((name) => addMaster('manual-' + name, { paid: true })),
  )
  const id = await addRequest('manual-client')
  await drain()
  const app = createApp({ pool })
  try {
    const cookie = await signInAdmin(app)
    const url = '/api/v1/admin/requests/' + id
    const read = async () => (await app.inject({ url, headers: { cookie } })).json()
    const change = (action, version, fields = {}) =>
      app.inject({
        method: 'POST',
        url: url + '/actions',
        headers: { cookie },
        payload: { action, version, reason: 'Проверка', ...fields },
      })
    let detail = await read()
    const automatic = detail.offers[0]
    const [manual, external] = masters.filter(({ id }) => id !== automatic.masterId)
    assert.equal((await change('pause', detail.request.version)).statusCode, 200)
    assert.equal((await change('resume', detail.request.version)).statusCode, 409)
    await drain()
    detail = await read()
    assert.equal(detail.offers.length, 1)
    assert.equal(detail.offers[0].status, 'revoked')
    assert.equal(
      (await change('offer', detail.request.version, { masterId: manual.id })).statusCode,
      200,
    )
    await drain()
    detail = await read()
    const manualOffer = detail.offers[0]
    assert.equal(manualOffer.source, 'manual')
    assert.equal(manualOffer.status, 'active')
    assert.equal(
      (await change('revoke', detail.request.version, { offerId: manualOffer.id })).statusCode,
      200,
    )
    await drain()
    detail = await read()
    assert.equal((await change('resume', detail.request.version)).statusCode, 200)
    await drain()
    detail = await read()
    assert.equal(detail.offers[0].masterId, external.id)
    assert.equal(detail.offers[0].attemptId, automatic.attemptId)
    assert.equal((await change('pause', detail.request.version)).statusCode, 200)
    detail = await read()
    const fields = {
      masterId: external.id,
      consent: { method: 'По телефону', at: new Date().toISOString() },
    }
    const responses = await Promise.all([
      change('accept', detail.request.version, fields),
      change('accept', detail.request.version, fields),
    ])
    assert.deepEqual(responses.map((response) => response.statusCode).sort(), [200, 409])
    detail = await read()
    assert.equal(detail.request.status, 'confirmed')
    assert.equal(detail.request.masterId, external.id)
    assert.equal(detail.offers[0].consent.method, 'По телефону')
    assert.equal(detail.history.length, 6)
  } finally {
    await app.close()
  }
})

test('Сценарии 6а и 8г: клиент согласует перенос и новую оценку до повторного предложения', async () => {
  await isolate()
  const master = await addMaster('move-admin-master')
  const id = await addRequest('move-admin-client')
  await drain()
  await send('move-admin-master', button('move-admin-master', /^Принять$/))
  await drain()
  const original = await request(id)
  const app = createApp({ pool })
  try {
    const cookie = await signInAdmin(app)
    const url = '/api/v1/admin/requests/' + id
    const startsAt = new Date(start.getTime() + 60 * 60_000).toISOString()
    const result = await app.inject({
      method: 'POST',
      url: url + '/actions',
      headers: { cookie },
      payload: {
        action: 'revise',
        version: original.version,
        reason: 'По просьбе клиента',
        changes: { startsAt, priceMin: 70000, priceMax: 80000 },
      },
    })
    assert.equal(result.statusCode, 200)
    await drain()
    assert.equal((await request(id)).assignment_id, original.assignment_id)
    assert.equal((await request(id)).estimate.adjustedPrice, undefined)
    await send('move-admin-client', button('move-admin-client', /^Подтвердить изменения$/))
    await drain()
    const updated = await request(id)
    assert.equal(updated.status, 'waiting_assignment')
    assert.equal(updated.assignment_id, null)
    assert.equal(updated.starts_at.toISOString(), startsAt)
    assert.deepEqual(updated.estimate.adjustedPrice, { min: 70000, max: 80000 })
    await send('move-admin-master', button('move-admin-master', /^Принять$/))
    await drain()
    const confirmed = await request(id)
    assert.equal(confirmed.status, 'confirmed')
    assert.equal(confirmed.master_id, master.id)
    assert.notEqual(confirmed.assignment_id, original.assignment_id)
    const detail = (await app.inject({ url, headers: { cookie } })).json()
    assert.equal(detail.estimates.length, 2)
    assert.equal(detail.estimates[0].estimate.adjustedPrice, undefined)
  } finally {
    await app.close()
  }
})

test('Сценарии 5 и 10: закрытие визита проверяет доступ и версию, исправление сохраняется в истории мастера', async () => {
  await isolate()
  const master = await addMaster('completion-admin-master')
  const id = await addRequest('completion-admin-client')
  await drain()
  await send('completion-admin-master', button('completion-admin-master', /^Принять$/))
  await drain()
  const original = await request(id)
  const app = createApp({ pool })
  try {
    const cookie = await signInAdmin(app)
    const url = '/api/v1/admin/requests/' + id + '/actions'
    const complete = {
      action: 'complete',
      version: original.version,
      reason: 'Результат уточнён у клиента',
      result: { price: 180000, paid: true, termsChanged: true },
    }
    const change = (payload, headers = { cookie }) =>
      app.inject({ url, method: 'POST', headers, payload })
    assert.equal((await change(complete, {})).statusCode, 401)
    assert.equal((await change(complete)).statusCode, 409)
    await pool.query(
      "UPDATE service_requests SET starts_at = now() - interval '1 minute' WHERE id = $1",
      [id],
    )
    const completed = await Promise.all([change(complete), change(complete)])
    assert.deepEqual(completed.map(({ statusCode }) => statusCode).sort(), [200, 409])
    const saved = await request(id)
    assert.equal(saved.status, 'completed')
    const correction = {
      ...complete,
      action: 'correct_result',
      version: saved.version,
      result: { price: 190000, paid: false, termsChanged: false },
    }
    assert.equal((await change(correction)).statusCode, 200)
    assert.deepEqual((await request(id)).visit_result, {
      price: 190000,
      paid: false,
      termsChanged: true,
    })
    const history = await app.inject({
      url: '/api/v1/admin/masters/' + master.id + '/requests',
      headers: { cookie },
    })
    assert.equal(history.json().offers[0].visitOutcome, 'completed')
    const trial = await pool.query('SELECT outcome FROM master_trials WHERE assignment_id = $1', [
      original.assignment_id,
    ])
    assert.equal(trial.rows[0].outcome, 'completed')
    await drain()
    const detail = await app.inject({ url: url.replace(/\/actions$/, ''), headers: { cookie } })
    assert.ok(detail.json().notifications.some((notice) => notice.client && !notice.reason))
  } finally {
    await app.close()
  }
})

function dispatchBetweenMessengers() {
  const delivered = []
  const adapters = ['telegram', 'max'].map((name) => ({
    channel: name,
    botId: name + '-bot',
    async send(destinationId, message) {
      delivered.push({ channel: name, destinationId, message })
      return { status: 'sent' }
    },
  }))
  function restart(rejectDestination) {
    return newWorker([
      channel.adapter,
      ...adapters.map((adapter) => ({
        ...adapter,
        async send(destinationId, message) {
          if (
            destinationId === rejectDestination &&
            message.buttons?.some(({ value }) => value.startsWith('/offer '))
          ) {
            return { status: 'permanent_failure', reason: 'provider_rejected' }
          }
          return adapter.send(destinationId, message)
        },
      })),
    ])
  }
  const worker = restart()
  async function incoming(name, id, action) {
    await receiveEvent(pool, {
      eventId: String(++sequence),
      externalUserId: id,
      route: { channel: name, botId: name + '-bot', destinationId: id },
      action,
    })
  }
  function last(id) {
    return delivered.findLast((item) => item.destinationId === id)
  }
  async function command(name, id, text) {
    await incoming(name, id, { kind: 'text', text })
    await drain(worker)
    return last(id).message.text
  }

  return { adapters, delivered, incoming, command, last, worker, restart }
}

test('15в–15г. Подтверждение связывает профили, смена канала сохраняет открытое предложение', async (t) => {
  await isolate()
  const previousUsername = process.env.MAX_BOT_USERNAME
  process.env.MAX_BOT_USERNAME = 'test_bot'
  t.after(() => {
    if (previousUsername === undefined) {
      delete process.env.MAX_BOT_USERNAME
    } else {
      process.env.MAX_BOT_USERNAME = previousUsername
    }
  })

  const telegramId = 'telegram-master-max'
  const maxId = 'max-master'
  const { id: masterId } = await addMaster(telegramId, {
    channel: 'telegram',
    botId: 'telegram-bot',
    paid: true,
  })
  const { adapters, delivered, incoming, command, last, worker, restart } =
    dispatchBetweenMessengers()

  const oldRequest = await addRequest('before-max')
  await drain(worker)
  const oldOffer = delivered.at(-1)
  assert.equal(oldOffer.channel, 'telegram')
  assert.match(oldOffer.message.buttons[0].value, /^\/offer a /)
  async function issueLink() {
    const link = await command('telegram', telegramId, '/max-link')
    assert.match(link, /https:\/\/max\.ru\//)
    return new URL(link.match(/https:\/\/max\.ru\/\S+/)[0]).searchParams.get('start')
  }

  await command('telegram', telegramId, '/master')
  assert.ok(last(telegramId).message.buttons.some(({ value }) => value === '/max-link'))
  const telegramOnly = newWorker(adapters.filter(({ channel }) => channel === 'telegram'))
  await incoming('telegram', telegramId, { kind: 'text', text: '/max-link' })
  await drain(telegramOnly)
  assert.match(last(telegramId).message.text, /недоступно/)

  const expired = await issueLink()
  await pool.query(
    "UPDATE master_invitations SET expires_at = now() - interval '1 minute' WHERE master_id = $1",
    [masterId],
  )
  await incoming('max', maxId, { kind: 'start', payload: expired })
  await drain(worker)
  assert.match(last(maxId).message.text, /недоступно/)

  const payload = await issueLink()
  await addMaster('other-max-master', { channel: 'max', botId: 'max-bot' })
  await incoming('max', 'other-max-master', { kind: 'start', payload })
  await drain(worker)
  assert.match(last('other-max-master').message.text, /недоступно/)
  await pool.query("UPDATE master_profiles SET status = 'paused' WHERE name = 'other-max-master'")

  const maxClientRequest = await addRequest('max-client-history')
  await pool.query(
    `UPDATE service_requests SET user_id = a.user_id, channel = 'max', status = 'waiting_time',
       route = jsonb_build_object('channel', 'max', 'botId', 'max-bot', 'destinationId', a.external_user_id)
     FROM channel_accounts a WHERE service_requests.id = $1 AND a.channel = 'max' AND a.external_user_id = $2`,
    [maxClientRequest, maxId],
  )
  await incoming('max', maxId, { kind: 'start', payload })
  await drain(worker)
  const confirm = delivered.at(-1).message.text.match(/\/max-confirm [A-Za-z0-9_-]+/)?.[0]
  assert.ok(confirm)
  assert.match(await command('max', maxId, '/master'), /недоступно/)
  assert.match(await command('telegram', 'another-telegram', confirm), /недоступно/)
  await Promise.all([
    incoming('telegram', telegramId, { kind: 'text', text: confirm }),
    incoming('telegram', telegramId, { kind: 'text', text: confirm }),
  ])
  await Promise.all([worker.processNext(), worker.processNext()])
  await drain(worker)
  assert.equal(delivered.filter(({ message }) => /MAX подключён/.test(message.text)).length, 1)
  await command('max', maxId, '/master')
  assert.ok(last(maxId).message.buttons.some(({ value }) => value === '/offer-channel'))
  assert.match(await command('max', maxId, '/subscription'), /Подписка активна/)
  assert.match(await command('max', maxId, '/schedule'), /08:00.*20:00/)
  await command('max', maxId, '/mine')
  assert.ok(last(maxId).message.buttons.some(({ value }) => value.includes(maxClientRequest)))
  await command('telegram', telegramId, '/mine')
  assert.ok(!last(telegramId).message.buttons.some(({ value }) => value.includes(maxClientRequest)))

  await incoming('max', 'other-max', { kind: 'start', payload })
  await drain(worker)
  assert.match(await command('max', 'other-max', '/master'), /недоступно/)
  const replacementBot = newWorker(
    adapters.map((adapter) =>
      adapter.channel === 'max' ? { ...adapter, botId: 'replacement-max-bot' } : adapter,
    ),
  )
  for (const workerWithoutLinkedBot of [telegramOnly, replacementBot]) {
    await incoming('telegram', telegramId, { kind: 'text', text: '/offer-channel max' })
    await drain(workerWithoutLinkedBot)
    assert.match(last(telegramId).message.text, /Канал новых предложений — Telegram/)
    assert.ok(last(telegramId).message.buttons.every(({ value }) => value !== '/offer-channel max'))
  }
  await command('telegram', telegramId, '/offer-channel max')
  await command('max', maxId, oldOffer.message.buttons[0].value)
  assert.equal((await request(oldRequest)).status, 'waiting_assignment')
  await command('telegram', telegramId, oldOffer.message.buttons[0].value)
  assert.equal((await request(oldRequest)).master_id, masterId)

  const nextRequest = await addRequest('after-max', new Date(start.getTime() + 3_600_000))
  await drain(worker)
  const nextOffer = delivered.at(-1)
  assert.equal(nextOffer.channel, 'max')
  assert.equal(nextOffer.destinationId, maxId)
  await command('max', maxId, '/offer-channel telegram')
  const overlappingRequest = await addRequest(
    'overlapping-max',
    new Date(start.getTime() + 5_400_000),
  )
  await drain(worker)
  const overlappingOffer = last(telegramId)
  assert.match(overlappingOffer.message.buttons[0].value, /^\/offer a /)
  await Promise.all([
    incoming('max', maxId, { kind: 'button', value: nextOffer.message.buttons[0].value }),
    incoming('telegram', telegramId, {
      kind: 'button',
      value: overlappingOffer.message.buttons[0].value,
    }),
  ])
  await Promise.all([worker.processNext(), worker.processNext()])
  await drain(worker)
  const results = await Promise.all([request(nextRequest), request(overlappingRequest)])
  assert.deepEqual(
    results.filter(({ status }) => status === 'confirmed').map(({ master_id }) => master_id),
    [masterId],
  )

  await command('max', maxId, '/offer-channel max')
  const later = new Date(start.getTime() + 10_800_000)
  const declinedRequest = await addRequest('declined-max', later)
  await drain(worker)
  await command(
    'max',
    maxId,
    last(maxId).message.buttons.find(({ value }) => value.startsWith('/offer d ')).value,
  )
  assert.equal((await offers(declinedRequest))[0].status, 'declined')
  assert.equal((await request(declinedRequest)).status, 'waiting_time')

  const expiredRequest = await addRequest('expired-max', later)
  await drain(worker)
  const [expiring] = await offers(expiredRequest)
  await pool.query("UPDATE request_offers SET expires_at = now() - interval '1 ms' WHERE id = $1", [
    expiring.id,
  ])
  await pool.query(
    "UPDATE jobs SET available_at = now() WHERE kind = 'expire_offer' AND payload->>'offerId' = $1",
    [expiring.id],
  )
  await drain(restart())
  assert.equal((await offers(expiredRequest))[0].status, 'expired')
  assert.equal((await request(expiredRequest)).status, 'waiting_time')

  const failedRequest = await addRequest('failed-max', later)
  await drain(restart(maxId))
  assert.deepEqual(
    (await offers(failedRequest)).map(({ route, status }) => [route.channel, status]),
    [['max', 'delivery_failed']],
  )
  assert.equal((await request(failedRequest)).status, 'waiting_time')
})

test('15г–15д. Первичное подключение в MAX, ручное предложение и завершение визита', async (t) => {
  await isolate()
  const { incoming, command, last, worker } = dispatchBetweenMessengers()
  const maxId = 'new-master-in-max'
  const app = createApp({ pool })
  t.after(() => app.close())
  const cookie = await signInAdmin(app)
  const admin = (method, path, payload) =>
    app.inject({ method, url: '/api/v1/admin' + path, headers: { cookie }, payload })
  const fields = {
    name: 'Мастер MAX',
    contact: '',
    contactMethod: 'phone',
    categories: ['electric'],
    specializations: [],
    zones: ['center'],
    diagnostic: true,
    verified: false,
    status: 'pending',
  }
  const created = await admin('POST', '/masters', fields)
  assert.equal(created.statusCode, 201, created.body)
  const { id: masterId, version } = created.json()
  const path = '/masters/' + masterId
  const invited = await admin('POST', path + '/invitation', { minutes: 30 })
  assert.equal(invited.statusCode, 201, invited.body)
  await incoming('max', maxId, { kind: 'start', payload: invited.json().token })
  await drain(worker)
  assert.match(last(maxId).message.text, /привязано/)
  const activated = await admin('PUT', path, {
    ...fields,
    version,
    status: 'active',
    verified: true,
  })
  assert.equal(activated.statusCode, 200, activated.body)
  for (let day = 1; day <= 7; day++) {
    await command('max', maxId, '/week ' + day + ' 08:00-20:00')
  }

  const id = await addRequest('manual-client-for-max')
  const actionsPath = '/requests/' + id + '/actions'
  const pause = await admin('POST', actionsPath, {
    action: 'pause',
    version: (await request(id)).version,
    reason: 'Проверка',
  })
  assert.equal(pause.statusCode, 200, pause.body)
  const offered = await admin('POST', actionsPath, {
    action: 'offer',
    version: (await request(id)).version,
    masterId,
    reason: 'Проверка',
  })
  assert.equal(offered.statusCode, 200, offered.body)
  await drain(worker)
  assert.equal((await offers(id))[0].route.channel, 'max')
  async function press(label) {
    const found = last(maxId).message.buttons?.find((button) => label.test(button.label))
    assert.ok(found, last(maxId).message.text)
    await incoming('max', maxId, { kind: 'button', value: found.value })
    await drain(worker)
  }
  await press(/^Принять$/)
  assert.equal((await request(id)).master_id, masterId)
  await pool.query(
    "UPDATE service_requests SET starts_at = now() - interval '1 minute' WHERE id = $1",
    [id],
  )
  await press(/^Открыть визит$/)
  assert.match(last(maxId).message.text, /Секретный адрес/)
  await press(/^Работы выполнены$/)
  await command('max', maxId, '1500')
  await press(/^Неизвестно$/)
  await press(/^Без изменений$/)
  assert.equal((await request(id)).status, 'completed')
  const { rows } = await pool.query('SELECT outcome FROM master_trials WHERE master_id = $1', [
    masterId,
  ])
  assert.deepEqual(rows, [{ outcome: 'completed' }])
  assert.match(messages('manual-client-for-max').at(-1).text, /Выполнена/)
  const detail = await admin('GET', '/requests/' + id)
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().offers[0].channel, 'max')
  assert.equal(detail.json().offers[0].visitOutcome, 'completed')
  assert.ok(
    detail
      .json()
      .notifications.some(
        ({ client, channel, reason }) => !client && channel === 'max' && reason === null,
      ),
  )
})
