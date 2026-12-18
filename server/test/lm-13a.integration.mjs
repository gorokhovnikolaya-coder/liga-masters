import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createFirstStaff } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { processEvent } from '../src/dialogs/index.ts'
import { handleOnboarding } from '../src/dialogs/onboarding.ts'
import { receiveEvent } from '../src/messaging/inbox.ts'
import { createPool, inTransaction } from '../src/db.ts'
import { migrateDatabase } from '../src/migrations.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const schemaUrl = new URL(databaseUrl)
schemaUrl.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(schemaUrl.toString())
const max = { botId: '12', token: 'test-token', webhookSecret: 'test-secret' }
const app = createApp({ pool, max })
const credentials = { username: 'owner', password: 'example-password-for-test' }

function admin(method, path, payload, cookie) {
  return app.inject({
    method,
    url: '/api/v1/admin' + path,
    payload,
    headers: cookie ? { cookie } : undefined,
  })
}

let owner
before(async () => {
  await db.query('SELECT 1')
  await migrateDatabase(databaseUrl, schema)
  await createFirstStaff(pool, credentials)
  const session = await admin('POST', '/login', credentials)
  assert.equal(session.statusCode, 200, session.body)
  owner = session.headers['set-cookie'].split(';')[0]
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
async function menu(channel = 'max', action = { kind: 'start' }, firstName = 'Анна') {
  let eventId = randomUUID()
  if (channel === 'max' && action.kind === 'start') {
    const timestamp = Date.now()
    eventId = 'start:34:' + timestamp
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/max',
      headers: { 'x-max-bot-api-secret': max.webhookSecret },
      payload: {
        update_type: 'bot_started',
        timestamp,
        user: { user_id: 34, first_name: firstName },
      },
    })
    assert.equal(response.statusCode, 200)
  } else {
    await receiveEvent(pool, {
      eventId,
      route: { channel, botId: '12', destinationId: '34' },
      externalUserId: '34',
      action,
    })
  }
  const { rows } = await pool.query('SELECT id FROM incoming_events WHERE external_event_id=$1', [
    eventId,
  ])
  let message
  await inTransaction(pool, (client) =>
    processEvent(client, rows[0].id, async (connection, context) => {
      message = await handleOnboarding(connection, context, [])
      return message
    }),
  )
  return message
}
test('19а. Длинное имя MAX с эмодзи на границе сохраняется в PostgreSQL', async () => {
  assert.ok(await menu('max', undefined, 'А'.repeat(119) + '😀'))
})
const path = '/max-menu'
async function read() {
  const response = await admin('GET', path, undefined, owner)
  assert.equal(response.statusCode, 200, response.body)
  return response.json()
}
test('19б. Без сессии нельзя сохранить или опубликовать ответы MAX', async () => {
  const before = await read()
  assert.equal(
    (
      await admin('PUT', path, {
        revision: before.revision,
        draft: { ...before.draft, welcome: 'Подмена' },
      })
    ).statusCode,
    401,
  )
  assert.equal(
    (await admin('POST', path + '/publish', { revision: before.revision })).statusCode,
    401,
  )
  assert.deepEqual(await read(), before)
})
test('19а. Новый запуск MAX применяет публикацию и откат, начатый диалог и Telegram сохраняют меню', async () => {
  const initial = await read()
  const original = await menu()
  const draft = { ...initial.draft, welcome: 'Привет, {name}!', newRequest: 'Вызвать электрика' }
  const save = (welcome) =>
    admin('PUT', path, { revision: initial.revision, draft: { ...draft, welcome } }, owner)
  assert.equal((await save('{phone}')).statusCode, 400)
  assert.equal((await save('{name}'.repeat(34))).statusCode, 400)
  assert.deepEqual(await read(), initial)
  assert.equal((await save(draft.welcome)).statusCode, 200)
  assert.deepEqual(await menu(), original)
  const saved = await read()
  const publish = () => admin('POST', path + '/publish', { revision: saved.revision }, owner)
  assert.equal((await publish()).statusCode, 200)
  assert.equal((await publish()).statusCode, 409)
  const back = { kind: 'button', value: '/client' }
  assert.deepEqual(await menu('max', back), original)
  const current = await menu()
  assert.equal(current.text, 'Привет, Анна!')
  assert.deepEqual(current.buttons[0], { label: draft.newRequest, value: '/draft new' })
  assert.deepEqual(await menu('telegram'), original)
  const published = await read()
  assert.equal(published.history[0].author, 'owner')
  assert.equal(
    (await admin('POST', path + '/rollback', { revision: published.revision, version: 1 }, owner))
      .statusCode,
    200,
  )
  assert.deepEqual(await menu('max', back), current)
  assert.deepEqual(await menu(), original)
  assert.deepEqual(
    (await read()).history.map((item) => item.version),
    [3, 2, 1],
  )
  const audit = await pool.query(
    "SELECT action,staff_id FROM audit_entries WHERE action LIKE 'max_menu.%'",
  )
  assert.equal(audit.rowCount, 3)
  assert.ok(audit.rows.every((row) => row.staff_id))
})
