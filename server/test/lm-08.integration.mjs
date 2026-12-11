import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { hashPassword } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool } from '../src/db.ts'
import { migrateDatabase } from '../src/migrations.ts'

const databaseUrl =
  process.env.LIGA_TEST_DATABASE_URL || readDatabaseUrl({ LIGA_DB_PORT: process.env.LIGA_DB_PORT })
const db = createPool(databaseUrl)
const schema = `lm_test_${randomUUID().replaceAll('-', '')}`
const url = new URL(databaseUrl)
url.searchParams.set('options', `-c search_path=${schema}`)
const pool = createPool(url.toString())
const app = createApp({ pool })
const estimate = {
  kind: 'works',
  trip: { kind: 'included' },
  knownTotal: { min: 50000, max: 100000 },
  lines: [{ category: 'electric' }],
}
const base = '/api/v1/admin/analytics'
let cookie
let masterIds

before(async () => {
  await db.query('SELECT 1')
  await migrateDatabase(databaseUrl, schema)
  const password = 'analytics-test-password'
  await pool.query(
    `WITH owner AS (INSERT INTO staff(username, password_hash) VALUES ('owner', $1) RETURNING id)
     INSERT INTO price_versions(staff_id, positions, catalogs, diagnostic)
     SELECT id, '[]', '{}', '{}' FROM owner`,
    [await hashPassword(password)],
  )
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/login',
    payload: { username: 'owner', password },
  })
  assert.equal(login.statusCode, 200)
  cookie = login.cookies[0].name + '=' + login.cookies[0].value
  const { rows } = await pool.query(`
    INSERT INTO master_profiles(name, contact, contact_method, categories, specializations, zones,
      diagnostic, verified, status)
    SELECT name, '', 'telegram', '{}', '{}', '{}', true, true, 'pending'
    FROM unnest(ARRAY['Первый', 'Второй', 'Третий']) AS name RETURNING id`)
  masterIds = rows.map(({ id }) => id)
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

async function request(
  created,
  {
    channel = 'telegram',
    source = 'ads',
    status = 'waiting_time',
    snapshot = estimate,
    result = null,
  } = {},
) {
  const id = randomUUID()
  await pool.query(
    `WITH person AS (INSERT INTO users DEFAULT VALUES RETURNING id)
     INSERT INTO service_requests(id, user_id, channel, source, route, created_at, status, selection,
       zone, address, price_version, estimate, visit_result)
     SELECT $1, id, $2, $3, '{}', $4, $5, '{}', 'center', 'Адрес не для отчёта', 1, $6, $7
     FROM person`,
    [id, channel, source, created, status, snapshot, result],
  )
  return id
}

async function offer(
  requestId,
  attemptId,
  masterId,
  status,
  sentAt,
  closedAt,
  outcome = null,
  endedAt = null,
) {
  const {
    rows: [{ id }],
  } = await pool.query(
    `INSERT INTO request_offers(request_id, attempt_id, master_id, route, starts_at, ends_at,
       status, created_at, sent_at, closed_at, visit_outcome, visit_ended_at)
     VALUES ($1, $2, $3, '{}', '2026-10-12T10:00Z', '2026-10-12T11:00Z',
       $4, $6, $5, $6, $7, $8) RETURNING id`,
    [requestId, attemptId, masterId, status, sentAt, closedAt, outcome, endedAt],
  )
  return id
}

async function report(query) {
  const response = await app.inject({ url: base + '?' + query, headers: { cookie } })
  assert.equal(response.statusCode, 200, response.payload)
  return response.json()
}

test('15д. Отчёт по MAX выделяет завершённые заявки из общей когорты', async () => {
  const date = '2026-09-11'
  await request(date + 'T09:00Z', {
    channel: 'max',
    status: 'completed',
    result: { price: 60000, paid: true, termsChanged: false },
  })
  await request(date + 'T10:00Z')
  const query = 'from=' + date + '&to=' + date
  assert.equal((await app.inject({ url: base + '?' + query + '&channel=max' })).statusCode, 401)
  assert.equal((await report(query)).requests.total, 2)
  const maxReport = await report(query + '&channel=max')
  assert.equal(maxReport.requests.total, 1)
  assert.equal(maxReport.requests.statuses.completed, 1)
  assert.equal((await report(query + '&channel=telegram')).requests.total, 1)
})

test('Сценарии 11а и 10: когорта, первое назначение, точность, переадресации и доступ', async () => {
  assert.equal((await app.inject({ url: base })).statusCode, 401)
  const [first, second] = masterIds
  await request('2026-10-09T20:59:59Z')
  const completed = await request('2026-10-09T21:00Z', {
    status: 'completed',
    snapshot: { ...estimate, adjustedPrice: { min: 120000, max: 150000 } },
    result: { price: 60000, paid: true, termsChanged: false },
  })
  await pool.query('INSERT INTO request_estimate_history(request_id, estimate) VALUES ($1, $2)', [
    completed,
    estimate,
  ])
  const attempt = randomUUID()
  await offer(completed, attempt, first, 'expired', '2026-10-09T21:03Z', '2026-10-09T21:08Z')
  await offer(
    completed,
    attempt,
    second,
    'accepted',
    '2026-10-09T21:09Z',
    '2026-10-09T21:10Z',
    'rescheduled',
    '2026-10-10T01:00Z',
  )
  await offer(
    completed,
    randomUUID(),
    first,
    'accepted',
    '2026-10-10T11:00Z',
    '2026-10-10T11:03Z',
    'completed',
    '2026-10-12T11:00Z',
  )

  const diagnostic = await request('2026-10-10T01:00Z', {
    status: 'completed',
    channel: 'test',
    source: null,
    snapshot: { kind: 'diagnostic', category: { code: 'electric' } },
    result: { price: null, paid: null, termsChanged: false },
  })
  const otherAttempt = randomUUID()
  await offer(diagnostic, otherAttempt, first, 'expired', '2026-10-10T01:00Z', '2026-10-10T01:05Z')
  await offer(
    diagnostic,
    randomUUID(),
    second,
    'accepted',
    '2026-10-10T01:15Z',
    '2026-10-10T01:20Z',
    'completed',
    '2026-10-12T11:00Z',
  )
  await request('2026-10-10T20:59:59Z', { status: 'cancelled' })
  await request('2026-10-10T20:00Z')
  await request('2026-10-10T21:00Z')

  const query = 'from=2026-10-10&to=2026-10-10'
  const result = await report(query)
  assert.deepEqual(result.requests, {
    total: 4,
    statuses: { waiting_time: 1, waiting_assignment: 0, confirmed: 0, completed: 2, cancelled: 1 },
    paid: 1,
    unknownPayment: 1,
    withoutAssignment: 2,
    medianMinutes: 15,
    withoutEstimate: 1,
    unknownPrice: 1,
    comparable: 1,
    withinEstimate: 1,
  })
  assert.deepEqual(result.timeout, { redirected: 1, closed: 5 })
  assert.equal(result.workload.find(({ id }) => id === first).sent, 3)
  assert.equal(result.workload.find(({ id }) => id === first).completed, 0)
  assert.equal(result.workload.find(({ id }) => id === second).confirmed, 2)
  assert.equal(result.acquisition.find(({ source }) => source === null).channels.test, 1)
  assert.equal(result.acquisition.find(({ source }) => source === 'ads').costPerRequest, null)
  assert.equal(
    (await report(query + '&channel=telegram&source=ads&zone=center&category=electric')).requests
      .total,
    3,
  )
  assert.equal((await report(query + '&source=~')).requests.total, 1)
  assert.equal((await report(query + '&category=plumbing')).requests.total, 0)
  assert.equal(
    (await app.inject({ url: base + '?from=2026-10-11&to=2026-10-10', headers: { cookie } }))
      .statusCode,
    400,
  )
  assert.doesNotMatch(JSON.stringify(result), /Адрес не для отчёта/)
})

test('Сценарий 11б: пробные визиты, продление, аннулирование и поздний возврат', async () => {
  const [first, second, third] = masterIds
  await pool.query(
    `INSERT INTO master_trials(assignment_id, master_id, reserved_at, settled_at, outcome)
     SELECT gen_random_uuid(), id, '2026-10-01', '2026-10-02', 'completed'
     FROM unnest($1::uuid[]) AS id`,
    [[first, second]],
  )
  const {
    rows: [payment],
  } = await pool.query(
    `INSERT INTO subscription_payments(master_id, start_at, end_at, paid_at, amount, basis, voided_at)
     VALUES
       ($1, '2026-10-03', '2026-10-20', '2026-10-03', 100000, 'test', NULL),
       ($1, '2026-10-20', '2026-11-20', '2026-10-18', 100000, 'test', NULL),
       ($2, '2026-11-01', '2026-12-01', '2026-11-01', 100000, 'test', NULL),
       ($3, '2026-10-01', '2026-11-01', '2026-10-01', 100000, 'test', '2026-10-02'),
       ($3, '2026-10-10', '2026-11-10', '2026-10-10', 100000, 'test', NULL)
     RETURNING id`,
    masterIds,
  )
  await pool.query(
    `INSERT INTO subscription_refunds(payment_id, at, amount) VALUES ($1, '2026-10-25', 30000)`,
    [payment.id],
  )
  const result = await report('from=2026-10-01&to=2026-10-31')
  assert.deepEqual(result.subscriptions.total, {
    trials: 2,
    firstPayments: 2,
    expired: 1,
    renewed: 1,
    active: 2,
    payments: 300000,
    refunds: 30000,
    net: 270000,
    lateCount: 1,
    lateAmount: 30000,
  })
  assert.equal(result.subscriptions.masters.find(({ id }) => id === second).firstPayments, 1)
  assert.equal(result.subscriptions.masters.find(({ id }) => id === second).active, 0)
  assert.equal(result.subscriptions.masters.find(({ id }) => id === third).payments, 100000)
  await pool.query(
    `INSERT INTO subscription_refunds(payment_id, at, amount)
     SELECT id, '2026-10-27', 100000 FROM subscription_payments
     WHERE master_id = $1 AND paid_at = '2026-10-10'`,
    [third],
  )
  const beforeRefund = await report('from=2026-10-01&to=2026-10-26')
  const afterRefund = await report('from=2026-10-01&to=2026-10-27')
  assert.equal(beforeRefund.subscriptions.total.active, 2)
  assert.equal(afterRefund.subscriptions.total.active, 1)
  assert.equal(afterRefund.subscriptions.total.net, 170000)
})

test('Сценарий 11в: расходы, пропуск данных, исправление и аудит', async () => {
  await request('2026-09-10T01:00Z')
  await request('2026-09-10T01:05Z')
  await request('2026-09-10T01:10Z')
  await request('2026-09-10T01:15Z', { channel: 'test', source: null })
  const expense = { day: '2026-09-10', source: 'ads', amount: 90000 }
  const save = (method, path, payload, headers = { cookie }) =>
    app.inject({ method, url: base + '/expenses' + path, headers, payload })
  assert.equal((await save('POST', '', expense, {})).statusCode, 401)
  const saved = await save('POST', '', expense)
  assert.equal(saved.statusCode, 201, saved.payload)
  const { id } = saved.json()
  assert.equal((await save('POST', '', { ...expense, source: 'other', amount: 0 })).statusCode, 201)
  assert.equal((await save('POST', '', expense)).statusCode, 409)
  assert.equal(
    (await save('PUT', '/' + id, { ...expense, source: 'other', version: 1 })).statusCode,
    409,
  )
  const correction = { ...expense, amount: 60000, version: 1 }
  assert.equal((await save('PUT', '/' + id, correction)).statusCode, 200)
  assert.equal((await save('PUT', '/' + id, correction)).statusCode, 409)
  const result = await report('from=2026-09-10&to=2026-09-10&channel=test')
  assert.equal(result.acquisition.find(({ source }) => source === 'ads').costPerRequest, 20000)
  assert.equal(result.acquisition.find(({ source }) => source === 'other').expenses, 0)
  assert.equal(result.acquisition.find(({ source }) => source === 'other').costPerRequest, null)
  assert.equal(result.acquisition.find(({ source }) => source === null).expenses, null)
  assert.deepEqual(result.acquisitionByChannel, [
    { channel: 'telegram', requests: 3, costPerRequest: 20000 },
    { channel: 'test', requests: 1, costPerRequest: null },
  ])
  await request('2026-09-10T02:00Z', { channel: 'test' })
  const shared = await report('from=2026-09-10&to=2026-09-10&source=ads')
  assert.deepEqual(shared.acquisitionByChannel, [
    { channel: 'telegram', requests: 3, costPerRequest: null },
    { channel: 'test', requests: 1, costPerRequest: null },
  ])
  assert.equal(result.expenses.find((expense) => expense.id === id).version, 2)
  const { rows } = await pool.query(
    'SELECT action, changes FROM audit_entries WHERE target_id = $1 ORDER BY id',
    [id],
  )
  assert.deepEqual(
    rows.map(({ action }) => action),
    ['analytics.expense_created', 'analytics.expense_updated'],
  )
  assert.deepEqual(rows[1].changes.amount, 60000)
})
