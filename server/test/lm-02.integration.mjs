import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createFirstStaff } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool } from '../src/db.ts'
import { createWorker } from '../src/jobs/worker.ts'
import { createTestAdapter } from '../src/messaging/test-adapter.ts'
import { createTelegramAdapter } from '../src/messaging/telegram.ts'
import { migrateDatabase } from '../src/migrations.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const schemaUrl = new URL(databaseUrl)
schemaUrl.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(schemaUrl.toString())
const telegram = { botId: '123', token: '123:test', webhookSecret: 'secret-for-test' }
const app = createApp({ pool, telegram })
const password = 'example-password-for-test'
const profile = {
  name: 'Тестовый мастер',
  contact: '+70000000000',
  contactMethod: 'telegram',
  categories: [],
  specializations: [],
  zones: [],
  diagnostic: false,
  verified: false,
  status: 'pending',
}

const admin = (method, path, payload, cookie) =>
  app.inject({
    method,
    url: '/api/v1/admin' + path,
    payload,
    headers: cookie ? { cookie } : undefined,
  })

async function login(username) {
  const response = await admin('POST', '/login', { username, password })
  assert.equal(response.statusCode, 200, response.body)
  assert.match(response.headers['set-cookie'], /HttpOnly; SameSite=Strict/)
  return response.headers['set-cookie'].split(';')[0]
}

let owner
before(async () => {
  await db.query('SELECT 1')
  await migrateDatabase(databaseUrl, schema)
  await createFirstStaff(pool, { username: 'owner', password })
  owner = await login('owner')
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

test('10а. Отключение сотрудника прекращает все сессии и защищает изменение данных', async () => {
  const account = (await admin('GET', '/session', undefined, owner)).json()
  const self = await admin('DELETE', '/staff/' + account.id.toUpperCase(), undefined, owner)
  assert.equal(self.statusCode, 409)
  const created = await admin('POST', '/staff', { username: 'employee', password }, owner)
  assert.equal(created.statusCode, 201, created.body)
  const { id } = created.json()
  const firstSession = await login('employee')
  const secondSession = await login('employee')
  assert.equal((await admin('GET', '/masters', undefined, firstSession)).statusCode, 200)
  assert.equal((await admin('DELETE', '/staff/' + id, undefined, owner)).statusCode, 204)
  for (const cookie of [firstSession, secondSession, undefined]) {
    assert.equal((await admin('POST', '/masters', profile, cookie)).statusCode, 401)
  }
  assert.equal((await admin('POST', '/login', { username: 'employee', password })).statusCode, 401)
  assert.deepEqual((await admin('GET', '/masters', undefined, owner)).json(), [])
})

async function invite() {
  const card = await admin('POST', '/masters', profile, owner)
  assert.equal(card.statusCode, 201, card.body)
  const { id, version } = card.json()
  const invitation = await admin('POST', `/masters/${id}/invitation`, { minutes: 30 }, owner)
  assert.equal(invitation.statusCode, 201, invitation.body)
  return { id, version, token: invitation.json().token }
}

const testChannel = createTestAdapter(pool)
const telegramSent = []
const telegramAdapter = createTelegramAdapter(telegram, async (_url, init) => {
  telegramSent.push(JSON.parse(init.body))
  return Response.json({ ok: true })
})
const worker = createWorker({ pool, adapters: [testChannel.adapter, telegramAdapter] })
let nextEvent = 100
async function processJobs() {
  for (let count = 0; count < 10; count++) {
    if (!(await worker.processNext())) {
      return
    }
  }
  assert.fail('Очередь не завершилась')
}

async function sendTest(externalUserId, action) {
  await testChannel.receive({
    externalUserId,
    action,
    eventId: String(nextEvent++),
    destinationId: externalUserId,
  })
  await processJobs()
  return testChannel.sent.at(-1).message
}

async function sendTelegram(id, text) {
  const response = await app.inject({
    method: 'POST',
    url: '/webhooks/telegram',
    headers: { 'x-telegram-bot-api-secret-token': telegram.webhookSecret },
    payload: {
      update_id: nextEvent++,
      message: { from: { id }, chat: { id, type: 'private' }, text },
    },
  })
  assert.equal(response.statusCode, 200)
  await processJobs()
  return telegramSent.at(-1)
}

test('12а. Привязка доступна в двух каналах, меню и редактирование расписания доступны после активации', async () => {
  assert.match((await sendTelegram(1001, '/start source-tag')).text, /Лига мастеров/)
  const master = await invite()
  const update = (data) =>
    admin('PUT', '/masters/' + master.id, { ...profile, ...data, version: master.version }, owner)
  assert.equal((await update({ verified: true, status: 'active' })).statusCode, 409)
  assert.match((await sendTelegram(1001, '/start ' + master.token)).text, /привязано/)
  assert.match((await sendTelegram(1001, '/master')).text, /недоступно/)

  const activated = await update({ verified: true, status: 'active' })
  assert.equal(activated.statusCode, 200, activated.body)
  assert.match((await sendTelegram(1001, '/master')).text, /Меню мастера/)
  assert.match((await sendTelegram(1001, '/subscription')).text, /Доступна пробная заявка/)
  assert.match((await sendTelegram(1001, '/client')).text, /Лига мастеров/)
  assert.match((await sendTelegram(1001, '/week 1 09:00-18:00')).text, /Сохранено/)
  assert.match((await sendTelegram(1001, '/date 2026-12-07 off')).text, /Сохранено/)
  assert.match((await sendTelegram(1001, '/week 1 09:00-14:00,13:00-18:00')).text, /Формат/)
  const card = (await admin('GET', '/masters/' + master.id, undefined, owner)).json()
  assert.deepEqual(card.weekly, { 1: [{ start: '09:00', end: '18:00' }] })
  assert.deepEqual(card.exceptions, { '2026-12-07': [] })
  assert.equal((await update({ verified: true, status: 'paused' })).statusCode, 409)

  const paused = await admin(
    'PUT',
    '/masters/' + master.id,
    { ...profile, version: card.version, verified: true, status: 'paused' },
    owner,
  )
  assert.equal(paused.statusCode, 200, paused.body)
  assert.match((await sendTelegram(1001, '/week 1 off')).text, /недоступно/)
  const other = await invite()
  assert.match(
    (await sendTest('other-channel-user', { kind: 'start', payload: other.token })).text,
    /привязано/,
  )
  assert.match(
    (await sendTest('other-channel-user', { kind: 'text', text: '/master' })).text,
    /недоступно/,
  )
  const activatedOther = await admin(
    'PUT',
    '/masters/' + other.id,
    { ...profile, version: other.version, verified: true, status: 'active' },
    owner,
  )
  assert.equal(activatedOther.statusCode, 200)
  assert.match(
    (await sendTest('other-channel-user', { kind: 'text', text: '/master' })).text,
    /Меню мастера/,
  )
  const telegramSubscription = await sendTelegram(1001, '/subscription')
  assert.match(telegramSubscription.text, /недоступно/)
  const testSubscription = await sendTest('other-channel-user', {
    kind: 'text',
    text: '/subscription',
  })
  assert.match(testSubscription.text, /Доступна пробная заявка/)
  assert.match(testSubscription.text, /обратитесь к администратору/)
})

test('12б. Два пользователя одновременно предъявляют приглашение, привязка создаётся один раз', async () => {
  const { id, token } = await invite()
  const externalIds = ['first', 'second']
  await Promise.all(
    externalIds.map((externalUserId) =>
      testChannel.receive({
        externalUserId,
        action: { kind: 'start', payload: token },
        eventId: String(nextEvent++),
        destinationId: externalUserId,
      }),
    ),
  )
  assert.deepEqual(await Promise.all([worker.processNext(), worker.processNext()]), [true, true])
  await processJobs()
  const responses = testChannel.sent.slice(-2)
  assert.equal(responses.filter(({ message }) => /привязано/.test(message.text)).length, 1)
  assert.equal(responses.filter(({ message }) => /недействительно/.test(message.text)).length, 1)
  const successful = responses.find(({ message }) => /привязано/.test(message.text))
  const { rows } = await pool.query(
    'SELECT external_user_id FROM master_profiles JOIN channel_accounts USING (user_id) WHERE master_profiles.id = $1',
    [id],
  )
  assert.deepEqual(rows, [{ external_user_id: successful.destinationId }])
})

test('12в. Просроченное, заменённое и отозванное приглашения не привязывают профиль', async () => {
  const { id, token } = await invite()
  await pool.query(
    "UPDATE master_invitations SET expires_at = now() - interval '1 second' WHERE master_id = $1",
    [id],
  )
  assert.match(
    (await sendTest('expired', { kind: 'start', payload: token })).text,
    /недействительно/,
  )
  const issue = () => admin('POST', `/masters/${id}/invitation`, { minutes: 30 }, owner)
  const replaced = (await issue()).json().token
  const revoked = (await issue()).json().token
  assert.match(
    (await sendTest('replaced', { kind: 'start', payload: replaced })).text,
    /недействительно/,
  )
  assert.equal(
    (await admin('DELETE', `/masters/${id}/invitation`, undefined, owner)).statusCode,
    204,
  )
  assert.match(
    (await sendTest('revoked', { kind: 'start', payload: revoked })).text,
    /недействительно/,
  )
  assert.equal((await admin('GET', '/masters/' + id, undefined, owner)).json().linked, false)
})

test('Настройки пилота сохраняются с версией и журналом, недопустимое расписание отклоняется', async () => {
  const original = (await admin('GET', '/settings', undefined, owner)).json()
  const settings = {
    ...original,
    categories: [{ code: 'electric', name: 'Электрика' }],
    workingHours: { 1: [{ start: '09:00', end: '18:00' }] },
  }
  const save = (data) => admin('PUT', '/settings', data, owner)
  const saved = await save(settings)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal((await save(settings)).statusCode, 409)
  assert.equal(
    (await save({ ...saved.json(), workingHours: { 1: [{ start: '19:00', end: '18:00' }] } }))
      .statusCode,
    400,
  )
  assert.deepEqual((await admin('GET', '/settings', undefined, owner)).json(), saved.json())
  const { entries: journal } = (await admin('GET', '/audit', undefined, owner)).json()
  const change = journal.find((entry) => entry.action === 'settings.updated')
  assert.equal(change.actor, 'owner')
  assert.deepEqual(change.changes.categories, settings.categories)
  assert.ok(change.at)
  const older = await admin('GET', '/audit?before=' + change.id, undefined, owner)
  assert.equal(older.statusCode, 200)
  assert.ok(older.json().entries.every(({ id }) => BigInt(id) < BigInt(change.id)))
  assert.equal((await admin('GET', '/audit')).statusCode, 401)
})
