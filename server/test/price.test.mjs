import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateEstimate } from '../src/price/index.ts'

const outlet = {
  id: 'outlet',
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
const repair = {
  ...outlet,
  id: 'repair',
  name: 'Ремонт выключателя',
  unit: 'работа',
  calculation: 'fixed',
  materials: 'included',
  minutes: 25,
}
const price = {
  version: 3,
  positions: [outlet, repair],
  catalogs: { categories: [{ code: 'electric', name: 'Электрика' }], specializations: [] },
  diagnostic: {
    terms: '500 ₽ за диагностику',
    minutes: 60,
  },
}
const order = {
  kind: 'works',
  works: [{ id: 'outlet', quantity: 2 }, { id: 'repair' }],
}

test('1а. Диапазон и длительность суммируются, плата за выезд применяется один раз', () => {
  const result = calculateEstimate(price, order)
  assert.equal(result.version, 3)
  assert.deepEqual(result.work, { min: 30000, max: 60000 })
  assert.deepEqual(result.trip, { kind: 'separate', range: { min: 50000, max: 60000 } })
  assert.deepEqual(result.knownTotal, { min: 80000, max: 120000 })
  assert.equal(result.minutes, 85)
  assert.deepEqual(
    result.lines.map(({ id, name, quantity, materials }) => ({ id, name, quantity, materials })),
    [
      { id: 'outlet', name: outlet.name, quantity: 2, materials: 'separate' },
      { id: 'repair', name: repair.name, quantity: 1, materials: 'included' },
    ],
  )

  for (const other of [
    { ...repair, trip: 'included' },
    { ...repair, tripMax: 65000 },
    { ...repair, trip: 'unknown' },
  ]) {
    const estimate = calculateEstimate({ ...price, positions: [outlet, other] }, order)
    assert.deepEqual(estimate.work, result.work)
    assert.deepEqual(estimate.trip, { kind: 'unknown' })
    assert.deepEqual(estimate.knownTotal, result.work)
  }
})

test('1а. Расчёт проверяет количество, активность и принадлежность позиций каталогу', () => {
  for (const works of [
    [],
    [{ id: 'outlet' }],
    [{ id: 'outlet', quantity: 0 }],
    [{ id: 'outlet', quantity: -1 }],
    [{ id: 'outlet', quantity: 1.5 }],
    [{ id: 'outlet', quantity: Number.MAX_SAFE_INTEGER }],
    [{ id: 'outlet', quantity: '2' }],
    [{ id: 'repair', quantity: 2 }],
    [{ id: 'repair' }, { id: 'repair' }],
    [{ id: 'unknown', quantity: 1 }],
  ]) {
    assert.equal(calculateEstimate(price, { kind: 'works', works }), undefined)
  }
  assert.equal(
    calculateEstimate({ ...price, positions: [outlet, { ...repair, active: false }] }, order),
    undefined,
  )
})

test('1б. Диагностика использует опубликованные условия, стоимость работ определяется после осмотра', () => {
  assert.deepEqual(calculateEstimate(price, { kind: 'diagnostic', category: 'electric' }), {
    kind: 'diagnostic',
    version: 3,
    category: { code: 'electric', name: 'Электрика' },
    terms: '500 ₽ за диагностику',
    minutes: 60,
    workPrice: 'after-inspection',
  })
  assert.equal(calculateEstimate(price, { kind: 'diagnostic', category: 'unknown' }), undefined)
  assert.equal(
    calculateEstimate({ ...price, diagnostic: null }, { kind: 'diagnostic', category: 'electric' }),
    undefined,
  )
})
