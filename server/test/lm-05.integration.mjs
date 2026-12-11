import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { hashPassword } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool } from '../src/db.ts'
import { createWorker } from '../src/jobs/worker.ts'
import { createMaxAdapter, registerMaxWebhook } from '../src/messaging/max.ts'
import { createTelegramAdapter } from '../src/messaging/telegram.ts'
import { createTestAdapter } from '../src/messaging/test-adapter.ts'
import { migrateDatabase } from '../src/migrations.ts'
import { createDispatchHandlers } from '../src/requests/dispatch.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const schemaUrl = new URL(databaseUrl)
schemaUrl.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(schemaUrl.toString())
const telegram = { botId: '123', token: '123:test', webhookSecret: 'secret-for-test' }
const app = createApp({ pool, telegram })
const testChannel = createTestAdapter(pool)
const telegramSent = []
const zoneCode = 'c'.repeat(64)
const telegramAdapter = createTelegramAdapter(telegram, async (_url, init) => {
  const { text, reply_markup } = JSON.parse(init.body)
  const buttons = reply_markup?.inline_keyboard.flat().map(({ text, callback_data }) => ({
    label: text,
    value: callback_data,
  }))
  assert.ok(buttons?.every(({ value }) => Buffer.byteLength(value) <= 64) ?? true)
  telegramSent.push({ text, buttons })
  return Response.json({ ok: true })
})
const worker = createWorker({ pool, adapters: [testChannel.adapter, telegramAdapter] })
const catalogs = {
  categories: [{ code: 'electric', name: 'Электрика' }],
  specializations: [
    { code: 'install', name: 'Монтаж' },
    { code: 'repair', name: 'Ремонт' },
  ],
}
const position = {
  id: randomUUID(),
  active: true,
  name: 'Монтаж розетки',
  category: 'electric',
  specialization: 'install',
  calculation: 'quantity',
  unit: 'точка',
  min: 50000,
  max: 70000,
  trip: 'separate',
  tripMin: 10000,
  tripMax: 10000,
  materials: 'separate',
  minutes: 45,
  description: '',
  updatedAt: new Date().toISOString(),
}
const fixed = {
  ...position,
  id: randomUUID(),
  name: 'Проверка сети',
  calculation: 'fixed',
  specialization: 'repair',
}
const schedule = (end) =>
  Object.fromEntries(
    Array.from({ length: 7 }, (_, index) => [index + 1, [{ start: '08:00', end }]]),
  )
let staffId
let masterId
async function publish(positions = [position, fixed]) {
  const { rows } = await pool.query(
    'INSERT INTO price_versions(staff_id, positions, catalogs, diagnostic) VALUES ($1,$2,$3,$4) RETURNING version',
    [staffId, JSON.stringify(positions), catalogs, { minutes: 60, terms: 'Выезд 500 ₽' }],
  )
  return rows[0].version
}

before(async () => {
  await db.query('SELECT 1')
  await migrateDatabase(databaseUrl, schema)
  const { rows } = await pool.query(
    "INSERT INTO staff(username,password_hash) VALUES ('owner','test') RETURNING id",
  )
  staffId = rows[0].id
  await publish()
  await pool.query('UPDATE pilot_settings SET data = data || $1', [
    {
      ...catalogs,
      zones: [{ code: zoneCode, name: 'Центр' }],
      sources: [
        { code: 'pilot', name: 'Пилот' },
        { code: 'maxlink_pilot', name: 'Пилот MAX' },
      ],
      workingHours: schedule('20:00'),
      bookingDays: 2,
      slotMinutes: 60,
    },
  ])
  const user = await pool.query('INSERT INTO users DEFAULT VALUES RETURNING id')
  const account = await pool.query(
    "INSERT INTO channel_accounts(user_id,channel,external_user_id) VALUES ($1,'test','master') RETURNING id",
    [user.rows[0].id],
  )
  await pool.query(
    "INSERT INTO dialogs(account_id,bot_id,destination_id) VALUES ($1,'test-bot','master')",
    [account.rows[0].id],
  )
  const master = await pool.query(
    `
    INSERT INTO master_profiles(user_id,name,contact,contact_method,categories,specializations,zones,diagnostic,verified,status,weekly)
    VALUES ($1,'Мастер','','telegram',ARRAY['electric'],ARRAY['install','repair'],ARRAY[$3],true,true,'active',$2)
    RETURNING id`,
    [user.rows[0].id, schedule('20:00'), zoneCode],
  )
  masterId = master.rows[0].id
})

after(async () => {
  await app.close()
  await pool.end()
  try {
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  } finally {
    await db.end()
  }
})

let sequence = 0
function chat(user, channel = 'test') {
  let message
  async function send(kind, value) {
    const eventId = ++sequence
    if (channel === 'telegram') {
      const from = { id: user }
      const chat = { id: user, type: 'private' }
      const body =
        kind === 'button'
          ? { callback_query: { id: String(eventId), data: value, from, message: { chat } } }
          : {
              message: {
                from,
                chat,
                text: kind === 'start' ? '/start' + (value ? ' ' + value : '') : value,
              },
            }
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/telegram',
        payload: { update_id: eventId, ...body },
        headers: { 'x-telegram-bot-api-secret-token': telegram.webhookSecret },
      })
      assert.equal(response.statusCode, 200, response.body)
    } else {
      const action =
        kind === 'button'
          ? { kind, value }
          : kind === 'start'
            ? { kind, payload: value }
            : { kind, text: value }
      await testChannel.receive({
        eventId: String(eventId),
        externalUserId: String(user),
        destinationId: String(user),
        action,
      })
    }
    let processed = 0
    while (await worker.processNext()) {
      processed += 1
      assert.ok(processed < 10, 'Очередь не завершилась')
    }
    assert.equal(processed, 2, 'Ожидались обработка события и доставка ответа')
    message = channel === 'telegram' ? telegramSent.at(-1) : testChannel.sent.at(-1).message
    return message
  }
  function button(label) {
    const found = message.buttons?.find((button) =>
      typeof label === 'string' ? button.label === label : label.test(button.label),
    )
    assert.ok(found, `Кнопка ${label} в ${JSON.stringify(message)}`)
    return found.value
  }
  return { send, button, press: (label) => send('button', button(label)) }
}

async function startWorks(client, source) {
  await client.send('start', source)
  await client.press('Новая заявка')
  await client.press('Монтаж розетки')
  await client.send('text', '2')
  await client.press('Проверка сети')
  await client.press('Продолжить')
  await client.press('Центр')
  await client.send('text', 'Тестовая улица, 1')
}

test('1в, 12г. Два канала создают по одной заявке с общей проверкой и исходной оценкой', async () => {
  for (const [user, channel] of [
    [10, 'telegram'],
    [11, 'test'],
  ]) {
    const client = chat(user, channel)
    await startWorks(client, 'pilot')
    await client.send('start', 'unknown')
    await client.press('Продолжить черновик')
    await client.press(slotLabel)
    await client.press('Телефон')
    await client.send('text', '+70000000000')
    await client.press('Инструкции по доступу')
    await client.send('text', 'Позвонить в домофон')
    const submit = client.button('Отправить заявку')
    const result = await client.send('button', submit)
    assert.match(result.text, /Ожидает назначения/)
    assert.match(result.text, /предварительно/)
    assert.equal((await client.send('button', submit)).text, result.text)
  }
  const { rows } = await pool.query('SELECT * FROM service_requests ORDER BY number')
  assert.deepEqual(
    rows.map(({ channel }) => channel),
    ['telegram', 'test'],
  )
  assert.deepEqual(
    rows.map(({ source }) => source),
    ['pilot', 'pilot'],
  )
  assert.ok(
    rows.every(
      ({ phone, access_notes }) =>
        phone === '+70000000000' && access_notes === 'Позвонить в домофон',
    ),
  )
  assert.deepEqual(
    rows.map(({ estimate }) => [estimate.minutes, estimate.knownTotal.min]),
    [
      [135, 160000],
      [135, 160000],
    ],
  )
})

const slotLabel = /^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/

function tomorrowAtMoscowNoon() {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(tomorrow)
  return new Date(date + 'T12:00:00+03:00')
}

async function requestsFor(...users) {
  const { rows } = await pool.query(
    `SELECT r.* FROM service_requests r JOIN channel_accounts c USING(user_id)
     WHERE c.external_user_id = ANY($1::text[]) ORDER BY r.number`,
    [users.map(String)],
  )
  return rows
}

async function submitWorks(client) {
  await startWorks(client)
  await client.press(slotLabel)
  return client.press('Отправить заявку')
}

test('8в. Изменение цены требует нового согласия, ранее отправленная оценка сохраняется', async (t) => {
  t.after(() => publish())
  await submitWorks(chat(20))
  const client = chat(12)
  await startWorks(client)
  await client.press(slotLabel)
  const stale = client.button('Отправить заявку')
  const version = await publish([{ ...position, min: 55000 }, fixed])
  assert.match((await client.send('button', stale)).text, /Оценка изменилась/)
  await client.send('button', stale)
  assert.equal((await requestsFor(12)).length, 0)
  await client.press('Отправить заявку')
  const [original, revised] = await requestsFor(20, 12)
  assert.equal(original.estimate.work.min, 150000)
  assert.equal(revised.price_version, version)
  assert.equal(revised.estimate.work.min, 160000)
})

test('2а, 17а и 10б. Диагностика без времени, новый слот и защита отмены', async () => {
  const client = chat(13)
  await pool.query('UPDATE master_profiles SET diagnostic = false WHERE id = $1', [masterId])
  await client.send('start')
  await client.press('Новая заявка')
  await client.press('Другая задача')
  await client.send('text', 'Не работает свет')
  await client.press('Электрика')
  await client.press('Подтвердить диагностику')
  await client.press('Центр')
  assert.match((await client.send('text', 'Тестовая улица, 2')).text, /Нет доступного времени/)
  await client.press('Продолжить без времени')
  assert.match((await client.press('Отправить заявку')).text, /Нужно выбрать время/)
  await pool.query('UPDATE master_profiles SET diagnostic = true WHERE id = $1', [masterId])
  await client.press('Выбрать время')
  await client.press(slotLabel)
  assert.match((await client.press('Подтвердить время')).text, /Ожидает назначения/)
  await client.press('Отменить заявку')
  const cancel = client.button('Подтвердить отмену')
  const stranger = chat(14)
  assert.match((await stranger.send('button', cancel)).text, /Заявка недоступна/)
  assert.match((await client.send('button', cancel)).text, /Отменена/)
  assert.match((await client.send('button', cancel)).text, /Отменена/)
  const { rows } = await pool.query(
    "SELECT status, estimate FROM service_requests WHERE address = 'Тестовая улица, 2'",
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'cancelled')
  assert.equal(rows[0].estimate.kind, 'diagnostic')
})

test('17б. Пересекающаяся бронь убирает слот, соседний интервал остаётся доступен', async (t) => {
  const client = chat(15)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format()
  await pool.query('UPDATE master_profiles SET exceptions = $2 WHERE id = $1', [
    masterId,
    { [today]: [] },
  ])
  t.after(() =>
    pool.query("UPDATE master_profiles SET exceptions = '{}' WHERE id = $1", [masterId]),
  )

  await submitWorks(chat(18))
  const [booked] = await requestsFor(18)
  await startWorks(client)
  const summary = await client.press(slotLabel)
  assert.match(summary.text, /135 мин/)
  const start = booked.starts_at.getTime()
  await pool.query(
    `UPDATE service_requests SET status = 'confirmed', starts_at = $3, booked_until = $4, master_id = $2
     WHERE id = $1`,
    [booked.id, masterId, new Date(start - 30 * 60_000), new Date(start + 60 * 60_000)],
  )
  t.after(() => pool.query('DELETE FROM service_requests WHERE id = $1', [booked.id]))

  const result = await client.press('Отправить заявку')
  assert.match(result.text, /Выбранное время больше недоступно/)
  const starts = result.buttons.filter(({ label }) => slotLabel.test(label))
  const adjacent = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(start + 60 * 60_000))
  assert.equal(starts[0]?.label, adjacent)
  assert.equal((await requestsFor(15)).length, 0)
})

test('Черновик можно удалить, устаревшие кнопки не меняют новый черновик', async () => {
  const client = chat(16)
  await client.send('start')
  await client.press('Новая заявка')
  const stale = client.button('Другая задача')
  await client.send('start')
  assert.match((await client.press('Удалить черновик')).text, /Черновик удалён/)
  await client.press('Новая заявка')
  assert.match((await client.send('button', stale)).text, /Выберите работы/)
})

test('8в. Архивирование позиции требует пересобрать черновик', async (t) => {
  t.after(() => publish())
  const client = chat(17)
  await startWorks(client)
  await client.press(slotLabel)
  await publish([fixed])
  const result = await client.press('Отправить заявку')
  assert.match(result.text, /Выбранные работы или диагностика недоступны/)
  assert.ok(!result.buttons.some(({ label }) => label.includes('Монтаж розетки')))
  assert.ok(!result.buttons.some(({ label }) => label === 'Отправить заявку'))
  assert.equal((await requestsFor(17)).length, 0)
})

test('Клиент видит назначенного мастера и подтверждает предложенный перенос один раз', async () => {
  const client = chat(19, 'telegram')
  await submitWorks(client)
  const [request] = await requestsFor(19)
  const proposed = tomorrowAtMoscowNoon()
  await pool.query(
    `
    UPDATE service_requests SET status = 'confirmed', master_id = $2, booked_until = starts_at + interval '135 minutes',
      proposed_at = $3, version = version + 1 WHERE id = $1
  `,
    [request.id, masterId, proposed],
  )
  await client.send('start')
  await client.press('Мои заявки')
  const confirmed = await client.press(/^Заявка №/)
  assert.match(confirmed.text, /Визит подтверждён/)
  assert.match(confirmed.text, /Мастер: Мастер/)
  const move = client.button('Подтвердить перенос')
  const moved = await client.send('button', move)
  assert.match(moved.text, /Ожидает назначения/)
  assert.equal((await client.send('button', move)).text, moved.text)
  const {
    rows: [updated],
  } = await pool.query('SELECT * FROM service_requests WHERE id = $1', [request.id])
  assert.equal(updated.number, request.number)
  assert.equal(updated.starts_at.getTime(), proposed.getTime())
  assert.equal(updated.booked_until, null)
  assert.equal(updated.proposed_at, null)
  const queued = await pool.query(
    "SELECT id FROM jobs WHERE kind = 'search' AND payload->>'requestId' = $1 AND payload->>'attemptId' = $2",
    [request.id, updated.search_id],
  )
  assert.equal(queued.rowCount, 1)
})

test('15а–15б, 15е. Заявка MAX с меткой, реестр и сопровождение во время паузы', async (t) => {
  const previousPause = process.env.MAX_NEW_REQUESTS_PAUSED
  t.after(() => {
    if (previousPause === undefined) {
      delete process.env.MAX_NEW_REQUESTS_PAUSED
    } else {
      process.env.MAX_NEW_REQUESTS_PAUSED = previousPause
    }
  })
  delete process.env.MAX_NEW_REQUESTS_PAUSED
  const max = { botId: '456', token: 'test-token', webhookSecret: 'max-test-secret' }
  const maxApp = createApp({ pool })
  const maxSent = []
  const answered = []
  maxApp.register(registerMaxWebhook, {
    pool,
    config: max,
    async sendRequest(url, init) {
      assert.equal(url.pathname, '/answers')
      assert.equal(init.headers.authorization, max.token)
      answered.push(url.searchParams.get('callback_id'))
      return Response.json({ success: true })
    },
  })
  t.after(() => maxApp.close())

  const maxAdapter = createMaxAdapter(max, async (url, init) => {
    assert.equal(url.searchParams.get('user_id'), '9007199254740993')
    const { text, attachments } = JSON.parse(init.body)
    const buttons = attachments?.[0].payload.buttons.flat().map(({ text, payload }) => ({
      label: text,
      value: payload,
    }))
    maxSent.push({ text, buttons })
    return Response.json({ message: { body: { mid: 'sent-' + maxSent.length } } })
  })

  const adapters = [telegramAdapter, maxAdapter]
  const maxWorker = createWorker({ pool, adapters, ...createDispatchHandlers(adapters) })
  async function drain() {
    let count = 0
    while (await maxWorker.processNext()) {
      assert.ok(++count < 20, 'Очередь не завершилась')
    }
  }

  const user = { user_id: JSON.rawJSON('9007199254740993') }
  const recipient = { chat_type: 'dialog' }
  async function sendMax(kind, value, expectedMessages = 1) {
    const eventId = ++sequence
    const event =
      kind === 'start'
        ? { update_type: 'bot_started', timestamp: eventId, user, payload: value }
        : kind === 'text'
          ? {
              update_type: 'message_created',
              message: { sender: user, recipient, body: { mid: String(eventId), text: value } },
            }
          : {
              update_type: 'message_callback',
              callback: { user, callback_id: String(eventId), payload: value },
              message: { recipient },
            }
    const payload = JSON.stringify(event)
    const responses = await Promise.all(
      Array.from({ length: 2 }, () =>
        maxApp.inject({
          method: 'POST',
          url: '/webhooks/max',
          headers: {
            'x-max-bot-api-secret': max.webhookSecret,
            'content-type': 'application/json',
          },
          payload,
        }),
      ),
    )
    for (const response of responses) {
      assert.equal(response.statusCode, 200, response.body)
    }
    const previous = maxSent.length
    await drain()
    assert.equal(maxSent.length, previous + expectedMessages)
    if (kind === 'button') {
      assert.ok(answered.includes(String(eventId)))
    }
  }

  function buttonValue(message, label) {
    const button = message.buttons?.find((item) =>
      typeof label === 'string' ? item.label === label : label.test(item.label),
    )
    assert.ok(button, label.toString())
    return button.value
  }
  const client = {
    send: sendMax,
    press: (label) => sendMax('button', buttonValue(maxSent.at(-1), label)),
  }

  await pool.query(
    `WITH person AS (INSERT INTO users DEFAULT VALUES RETURNING id),
       account AS (
         INSERT INTO channel_accounts(user_id, channel, external_user_id)
         SELECT id, 'telegram', '626' FROM person RETURNING id
       ),
       dialog AS (
         INSERT INTO dialogs(account_id, bot_id, destination_id) SELECT id, $2, '626' FROM account
       )
       INSERT INTO master_profiles(user_id, name, contact, contact_method, categories,
         specializations, zones, diagnostic, verified, status, weekly)
       SELECT id, 'Мастер MAX', '', 'telegram', ARRAY['electric'], ARRAY['install','repair'],
         ARRAY[$1], true, true, 'active', $3 FROM person`,
    [zoneCode, telegram.botId, schedule('20:00')],
  )

  await sendMax('text', '/start')
  assert.ok(buttonValue(maxSent.at(-1), 'Новая заявка'))

  await startWorks(client, 'maxlink_pilot')
  await client.press(slotLabel)
  const submit = buttonValue(maxSent.at(-1), 'Отправить заявку')
  process.env.MAX_NEW_REQUESTS_PAUSED = 'true'
  await sendMax('button', submit)
  assert.match(maxSent.at(-1).text, /Приём новых заявок/)
  assert.equal((await requestsFor('9007199254740993')).length, 0)
  delete process.env.MAX_NEW_REQUESTS_PAUSED
  await sendMax('button', submit)
  process.env.MAX_NEW_REQUESTS_PAUSED = 'true'
  await sendMax('button', submit)
  assert.match(maxSent.at(-1).text, /Заявка №/)
  const offer = telegramSent.at(-1)
  assert.match(offer.text, /Монтаж розетки/)
  assert.doesNotMatch(offer.text, /Тестовая улица/)

  const result = await app.inject({
    method: 'POST',
    url: '/webhooks/telegram',
    headers: { 'x-telegram-bot-api-secret-token': telegram.webhookSecret },
    payload: {
      update_id: ++sequence,
      callback_query: {
        id: 'accept-max-request',
        data: buttonValue(offer, 'Принять'),
        from: { id: 626 },
        message: { chat: { id: 626, type: 'private' } },
      },
    },
  })
  assert.equal(result.statusCode, 200)
  await drain()

  const [request, ...duplicates] = await requestsFor('9007199254740993')
  assert.equal(duplicates.length, 0)
  assert.equal(request.channel, 'max')
  assert.equal(request.source, 'maxlink_pilot')
  assert.equal(request.estimate.knownTotal.min, 160000)
  assert.equal(request.status, 'confirmed')
  assert.match(maxSent.at(-1).text, /Визит подтверждён/)

  const password = 'max-test-password'
  await pool.query('UPDATE staff SET password_hash = $2 WHERE id = $1', [
    staffId,
    await hashPassword(password),
  ])
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/login',
    payload: { username: 'owner', password },
  })
  assert.equal(login.statusCode, 200)
  const { name, value } = login.cookies[0]
  const headers = { cookie: name + '=' + value }
  const detailUrl = '/api/v1/admin/requests/' + request.id
  const registryUrl = '/api/v1/admin/requests?status=all&channel=max'
  assert.equal((await app.inject({ url: registryUrl })).statusCode, 401)
  assert.equal((await app.inject({ url: detailUrl })).statusCode, 401)
  const registry = await app.inject({ url: registryUrl, headers })
  assert.equal(registry.statusCode, 200, registry.body)
  assert.deepEqual(
    registry.json().entries.map(({ id }) => id),
    [request.id],
  )
  const detail = await app.inject({ url: detailUrl, headers })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().offers[0].channel, 'telegram')
  assert.ok(detail.json().offers[0].sentAt)
  assert.ok(
    detail
      .json()
      .notifications.some(
        ({ client, channel, reason }) => client && channel === 'max' && reason === null,
      ),
  )
  const startsAt = tomorrowAtMoscowNoon().toISOString()
  const revision = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/requests/' + request.id + '/actions',
    headers,
    payload: {
      action: 'revise',
      version: request.version,
      reason: 'По просьбе клиента',
      changes: { startsAt },
    },
  })
  assert.equal(revision.statusCode, 200, revision.body)
  await drain()
  const confirmMove = buttonValue(maxSent.at(-1), 'Подтвердить изменения')
  await sendMax('button', confirmMove, 2)
  const [moved] = await requestsFor('9007199254740993')
  assert.equal(moved.id, request.id)
  assert.equal(moved.starts_at.toISOString(), startsAt)
  assert.equal(moved.status, 'waiting_assignment')

  const telegramClient = chat(627, 'telegram')
  await startWorks(telegramClient, 'pilot')
  await telegramClient.press(slotLabel)
  assert.match((await telegramClient.press('Отправить заявку')).text, /Заявка №/)
  const telegramRegistry = await app.inject({
    url: '/api/v1/admin/requests?status=all&channel=telegram',
    headers,
  })
  assert.equal(telegramRegistry.statusCode, 200, telegramRegistry.body)
  const [telegramRequest] = await requestsFor('627')
  assert.ok(telegramRegistry.json().entries.some(({ id }) => id === telegramRequest.id))
  assert.ok(!telegramRegistry.json().entries.some(({ id }) => id === request.id))
})
