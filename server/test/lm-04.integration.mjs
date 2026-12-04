import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createFirstStaff } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool, inTransaction } from '../src/db.ts'
import { migrateDatabase } from '../src/migrations.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const schemaUrl = new URL(databaseUrl)
schemaUrl.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(schemaUrl.toString())
const app = createApp({ pool })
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

async function createMaster() {
  const result = await admin(
    'POST',
    '/masters',
    {
      name: 'Мастер',
      contact: '',
      contactMethod: 'telegram',
      categories: [],
      specializations: [],
      zones: [],
      diagnostic: false,
      verified: false,
      status: 'pending',
    },
    owner,
  )
  assert.equal(result.statusCode, 201, result.body)
  return result.json().id
}

const instant = (day) => new Date(`2025-01-${day}T00:00:00.000Z`)

test('7а. Пробное право закрепляется за одним назначением и списывается только при его выполнении', async () => {
  const masterId = await createMaster()
  const { readMasterAccess, authorizeAssignment, settleTrial } =
    await import('../src/subscriptions/index.ts')
  const first = randomUUID()
  const second = randomUUID()
  const reserve = (id) => inTransaction(pool, (client) => authorizeAssignment(client, masterId, id))
  const settle = (id, outcome) =>
    inTransaction(pool, (client) => settleTrial(client, masterId, id, outcome))

  assert.equal((await readMasterAccess(pool, masterId)).status, 'trial_available')
  await assert.rejects(
    inTransaction(pool, async (client) => {
      assert.equal(await authorizeAssignment(client, masterId, randomUUID()), 'trial')
      throw new Error('Визит не подтверждён')
    }),
    /Визит не подтверждён/,
  )
  const results = await Promise.all([reserve(first), reserve(second)])
  assert.deepEqual([...results].sort(), ['denied', 'trial'])
  const winner = results[0] === 'trial' ? first : second
  const loser = winner === first ? second : first
  assert.equal(await reserve(winner), 'trial')
  assert.equal(await settle(loser, 'completed'), false)
  assert.equal((await readMasterAccess(pool, masterId)).status, 'trial_reserved')
  assert.equal(await settle(winner, 'released'), true)
  assert.equal(await reserve(loser), 'trial')
  assert.equal(await settle(winner, 'completed'), false)
  assert.equal(await settle(loser, 'completed'), true)
  assert.equal(await settle(loser, 'completed'), false)
  assert.equal(await reserve(first), 'denied')
  assert.equal((await readMasterAccess(pool, masterId)).status, 'subscription_required')
})

test('7б. Оплаты, продление, исправление и возврат проверяются на сервере и остаются в журнале', async () => {
  const masterId = await createMaster()
  const path = '/masters/' + masterId + '/subscription'
  const { readMasterAccess, authorizeAssignment, settleTrial } =
    await import('../src/subscriptions/index.ts')
  const add = (fields) => admin('POST', path, fields, owner)
  const fields = {
    startAt: instant('01').toISOString(),
    endAt: instant('10').toISOString(),
    paidAt: instant('01').toISOString(),
    amount: 100_000,
    basis: 'Оплата по выписке',
  }
  const trialVisit = randomUUID()
  await inTransaction(pool, async (client) => {
    assert.equal(await authorizeAssignment(client, masterId, trialVisit), 'trial')
    assert.equal(await settleTrial(client, masterId, trialVisit, 'completed'), true)
  })
  assert.equal((await admin('POST', path, fields)).statusCode, 401)
  const additions = await Promise.all([add(fields), add(fields)])
  assert.deepEqual(additions.map((response) => response.statusCode).sort(), [201, 409])
  const first = additions.find((response) => response.statusCode === 201).json()
  const firstPath = path + '/' + first.id
  const renewal = {
    ...fields,
    paidAt: instant('08').toISOString(),
    endAt: instant('20').toISOString(),
  }
  assert.equal((await add({ ...renewal, startAt: instant('11').toISOString() })).statusCode, 409)
  const added = await add({ ...renewal, startAt: fields.endAt })
  assert.equal(added.statusCode, 201, added.body)
  const second = added.json()
  const correct = (payload) => admin('PUT', firstPath, payload, owner)
  assert.equal((await correct({ ...fields, version: 1, reason: ' ' })).statusCode, 400)
  assert.equal(
    (await correct({ ...fields, endAt: instant('11').toISOString(), version: 1, reason: 'Сверка' }))
      .statusCode,
    409,
  )
  assert.equal(
    (
      await correct({
        ...fields,
        basis: 'По выписке банка',
        version: 1,
        reason: 'Уточнение основания',
      })
    ).statusCode,
    200,
  )
  assert.equal(
    (await correct({ ...fields, version: 1, reason: 'Устаревшее действие' })).statusCode,
    409,
  )

  const refund = (amount, day, version) =>
    admin(
      'POST',
      firstPath + '/refunds',
      { amount, at: instant(day).toISOString(), version },
      owner,
    )
  const access = async (day) => (await readMasterAccess(pool, masterId, instant(day))).status
  const paidVisit = randomUUID()
  const authorize = (id, day) =>
    inTransaction(pool, (client) => authorizeAssignment(client, masterId, id, instant(day)))
  assert.equal(await authorize(paidVisit, '05'), 'subscription')
  assert.equal(await authorize(randomUUID(), '20'), 'denied')
  assert.equal(await access('01'), 'subscription_active')
  assert.equal(await access('10'), 'subscription_active')
  assert.equal(await access('20'), 'subscription_required')
  assert.equal((await refund(25_000, '02', 2)).statusCode, 201)
  assert.equal(await access('02'), 'subscription_active')
  assert.equal((await refund(75_001, '03', 3)).statusCode, 409)
  assert.equal((await refund(75_000, '03', 3)).statusCode, 201)
  assert.equal(await access('02'), 'subscription_active')
  assert.equal(await access('03'), 'subscription_required')
  assert.equal(await access('10'), 'subscription_active')
  assert.equal(
    await inTransaction(pool, (client) => settleTrial(client, masterId, paidVisit, 'completed')),
    false,
  )
  const secondPath = path + '/' + second.id + '/void'
  assert.equal(
    (await admin('POST', secondPath, { version: 1, reason: 'Ошибочная запись' }, owner)).statusCode,
    200,
  )
  assert.equal(await access('10'), 'subscription_required')

  const ledger = await admin('GET', path, undefined, owner)
  assert.equal(ledger.statusCode, 200, ledger.body)
  assert.equal(ledger.json().payments.length, 2)
  assert.deepEqual(
    ledger
      .json()
      .payments.find(({ id }) => id === first.id)
      .refunds.map(({ amount }) => amount),
    [25_000, 75_000],
  )
  const journal = (await admin('GET', '/audit', undefined, owner)).json()
  assert.deepEqual(
    journal.entries
      .filter(({ targetId, action }) => targetId === masterId && action.startsWith('subscription.'))
      .map(({ action }) => action),
    [
      'subscription.voided',
      'subscription.refunded',
      'subscription.refunded',
      'subscription.corrected',
      'subscription.recorded',
      'subscription.recorded',
    ],
  )
})
