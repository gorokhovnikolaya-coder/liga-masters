import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createFirstStaff } from '../src/admin/staff.ts'
import { createApp } from '../src/app.ts'
import { readDatabaseUrl } from '../src/config.ts'
import { createPool } from '../src/db.ts'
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
  const settings = (await admin('GET', '/settings', undefined, owner)).json()
  const updated = await admin(
    'PUT',
    '/settings',
    {
      ...settings,
      categories: [{ code: 'electric', name: 'Электрика' }],
      specializations: [{ code: 'outlets', name: 'Розетки' }],
      diagnosticTerms: 'Выезд на диагностику — 500 ₽',
    },
    owner,
  )
  assert.equal(updated.statusCode, 200, updated.body)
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

const outlet = {
  name: 'Установка розетки',
  category: 'electric',
  specialization: 'outlets',
  unit: 'точка',
  calculation: 'quantity',
  min: 10000,
  max: 20000,
  trip: 'separate',
  tripMin: 50000,
  tripMax: 60000,
  materials: 'separate',
  minutes: 30,
  description: 'На подготовленное место',
  active: true,
}

test('8а, 8б, 10. Публикации атомарны, доступны сотруднику и сохраняют историю расчёта', async () => {
  const read = async () => {
    const response = await admin('GET', '/price', undefined, owner)
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const save = (revision, position, id) =>
    admin('PUT', '/price/draft', { revision, position, id }, owner)
  const publish = ({ revision, settingsVersion }) =>
    admin('POST', '/price/publish', { revision, settingsVersion }, owner)

  const empty = await read()
  assert.equal(empty.published, null)
  const incomplete = await save(empty.revision, { ...outlet, max: null })
  assert.equal(incomplete.statusCode, 200, incomplete.body)
  const { id } = incomplete.json()
  const pending = await read()
  assert.deepEqual(pending.invalidIds, [id])
  assert.equal(
    (
      await admin('POST', '/price/publish', {
        revision: pending.revision,
        settingsVersion: pending.settingsVersion,
      })
    ).statusCode,
    401,
  )
  assert.equal((await publish(pending)).statusCode, 400)
  const reversed = await save(pending.revision, { ...outlet, max: 9000 }, id)
  assert.equal(reversed.statusCode, 200, reversed.body)
  assert.equal((await publish(await read())).statusCode, 400)
  assert.equal((await save(pending.revision, outlet, id)).statusCode, 409)
  assert.equal((await save((await read()).revision, outlet, id)).statusCode, 200)

  const ready = await read()
  const concurrent = await Promise.all([publish(ready), publish(ready)])
  assert.deepEqual(concurrent.map((response) => response.statusCode).sort(), [201, 409])

  const { readPublishedPrice, calculateEstimate, refreshEstimate } =
    await import('../src/price/index.ts')
  const first = await readPublishedPrice(pool)
  const order = { kind: 'works', works: [{ id, quantity: 2 }] }
  const original = calculateEstimate(first, order)
  assert.deepEqual(original.work, { min: 20000, max: 40000 })
  assert.equal(first.diagnostic.terms, 'Выезд на диагностику — 500 ₽')
  const unrelated = await save((await read()).revision, { ...outlet, name: 'Замена розетки' })
  assert.equal(unrelated.statusCode, 200, unrelated.body)
  const preview = await read()
  const settings = (await admin('GET', '/settings', undefined, owner)).json()
  assert.equal(
    (
      await admin(
        'PUT',
        '/settings',
        {
          ...settings,
          categories: [{ code: 'electric', name: 'Электромонтаж' }],
          diagnosticTerms: '800 ₽',
        },
        owner,
      )
    ).statusCode,
    200,
  )
  assert.deepEqual(await readPublishedPrice(pool), first)
  assert.equal((await publish(preview)).statusCode, 409)
  assert.equal((await publish(await read())).statusCode, 201)
  let current = await readPublishedPrice(pool)
  assert.equal(current.diagnostic.terms, '800 ₽')
  assert.equal(current.catalogs.categories[0].name, 'Электромонтаж')
  assert.equal(
    (await readPublishedPrice(pool, first.version)).catalogs.categories[0].name,
    'Электрика',
  )
  assert.equal(refreshEstimate(current, order, original).status, 'unchanged')

  assert.equal((await save((await read()).revision, { ...outlet, min: 15000 }, id)).statusCode, 200)
  const draft = await read()
  assert.equal(draft.published.positions.find((position) => position.id === id).min, 10000)
  assert.equal(draft.draft.find((position) => position.id === id).min, 15000)
  assert.equal((await publish(draft)).statusCode, 201)
  current = await readPublishedPrice(pool)
  const changed = refreshEstimate(current, order, original)
  assert.equal(changed.status, 'changed')
  assert.deepEqual(changed.estimate.work, { min: 30000, max: 40000 })

  assert.equal(
    (await save((await read()).revision, { ...outlet, active: false }, id)).statusCode,
    200,
  )
  assert.equal((await publish(await read())).statusCode, 201)
  current = await readPublishedPrice(pool)
  assert.equal(
    current.positions.some((position) => position.id === id),
    false,
  )
  assert.equal(refreshEstimate(current, order, original).status, 'unavailable')
  assert.deepEqual(
    calculateEstimate(await readPublishedPrice(pool, first.version), order),
    original,
  )
  const history = (await read()).history
  assert.deepEqual(
    history.map(({ actor }) => actor),
    Array(4).fill(credentials.username),
  )
  const historical = await admin('GET', '/price/versions/' + first.version, undefined, owner)
  assert.equal(historical.statusCode, 200, historical.body)
  assert.equal(historical.json().positions[0].min, 10000)
})

test('8а.1, 10. Импорт прайса проверяет файл целиком и обновляет только цены в черновике', async () => {
  const csv = [
    '\uFEFFНазвание работы;Единица расчёта;Цена от;Цена до;Минуты;Описание работы;Активна',
    'Установка розеток;шт.;130;130;30;"Монтаж; без материалов";да',
    'Выезд;услуга;0;0;30;В городе;да',
    'Минимальный заказ;услуга;2500;2500;30;Тест;нет',
    '',
  ].join('\r\n')
  const read = async () => (await admin('GET', '/price', undefined, owner)).json()
  const before = await read()
  const body = { revision: before.revision, csv, preview: false }
  const send = (data) => admin('POST', '/price/import', data, owner)
  assert.equal((await admin('POST', '/price/import', body)).statusCode, 401)
  const preview = await send({ ...body, preview: true })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.deepEqual(preview.json(), { added: 3, updated: 0, unchanged: 0 })
  assert.deepEqual(await read(), before)
  const [header, line] = csv.split(/\r?\n/)
  for (const invalid of [
    csv + line,
    csv + 'bad',
    csv.replace(';2500;2500;', ';2501;2500;'),
    header,
    'bad',
  ]) {
    assert.equal((await send({ ...body, csv: invalid })).statusCode, 400)
  }
  assert.deepEqual(await read(), before)
  assert.equal((await send(body)).statusCode, 200)
  assert.equal((await send(body)).statusCode, 409)
  const after = await read()
  assert.deepEqual(after.published, before.published)
  assert.deepEqual(after.draft.slice(0, before.draft.length), before.draft)
  assert.equal(after.draft.length, before.draft.length + 3)
  const item = after.draft[before.draft.length]
  assert.equal(item.min, 13000)
  assert.equal(item.category, 'electric')
  assert.equal(after.draft.at(-1).active, false)
  assert.equal(after.draft.at(-2).max, 0)
  assert.deepEqual((await send({ ...body, revision: after.revision })).json(), {
    added: 0,
    updated: 0,
    unchanged: 3,
  })
  const updated = await send({
    ...body,
    revision: after.revision,
    csv: header + '\n' + line.replace(';130;130;30;', ';150,50;200;60;'),
  })
  assert.deepEqual(updated.json(), { added: 0, updated: 1, unchanged: 0 })
  const result = await read()
  const changed = result.draft[before.draft.length]
  assert.deepEqual(changed, { ...item, min: 15050, max: 20000, updatedAt: changed.updatedAt })
  assert.equal(result.draft.length, after.draft.length)
  assert.deepEqual(result.published, before.published)
})
