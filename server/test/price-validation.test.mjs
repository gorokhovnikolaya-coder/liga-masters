import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceErrors } from '../src/price/validation.ts'

const catalogs = { categories: [{ code: 'el' }], specializations: [{ code: 'el' }] }
const position = {
  name: 'Замена розетки',
  category: 'el',
  specialization: 'el',
  unit: 'шт.',
  min: 50000,
  max: 100000,
  minutes: 30,
  trip: 'included',
  active: true,
  description: 'В готовом подрозетнике',
}

test('8а. Для публикации требуется применимость активной позиции', () => {
  const draft = { ...position, description: ' ' }
  assert.deepEqual(priceErrors(draft, catalogs), { description: 'required' })
  assert.deepEqual(priceErrors(position, catalogs), {})
  assert.deepEqual(priceErrors({ ...draft, active: false }, catalogs), {})
})

test('8а. Ошибки указывают обе границы неверного диапазона и отсутствующие значения', () => {
  assert.deepEqual(
    priceErrors(
      {
        ...position,
        category: 'old',
        minutes: null,
        min: 120000,
        trip: 'separate',
        tripMin: 100,
        tripMax: 0,
      },
      catalogs,
    ),
    {
      category: 'catalog',
      minutes: 'required',
      min: 'range',
      max: 'range',
      tripMin: 'range',
      tripMax: 'range',
    },
  )
})
