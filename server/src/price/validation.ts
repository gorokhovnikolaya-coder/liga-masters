import type { PriceCatalogs, PriceFields } from './types.ts'

export type PriceErrors = Partial<Record<keyof PriceFields, 'required' | 'catalog' | 'range'>>

export function priceErrors(fields: PriceFields, catalogs: PriceCatalogs): PriceErrors {
  const errors: PriceErrors = {}
  if (!fields.active) {
    return errors
  }

  for (const key of ['name', 'unit', 'description'] as const) {
    if (!fields[key].trim()) {
      errors[key] = 'required'
    }
  }
  if (fields.minutes === null) {
    errors.minutes = 'required'
  }
  if (!catalogs.categories.some(({ code }) => code === fields.category)) {
    errors.category = 'catalog'
  }
  if (!catalogs.specializations.some(({ code }) => code === fields.specialization)) {
    errors.specialization = 'catalog'
  }

  function checkRange(from: 'min' | 'tripMin', to: 'max' | 'tripMax') {
    const min = fields[from]
    const max = fields[to]
    if (min === null) {
      errors[from] = 'required'
    }
    if (max === null) {
      errors[to] = 'required'
    }
    if (min !== null && max !== null && max < min) {
      errors[from] = 'range'
      errors[to] = 'range'
    }
  }

  checkRange('min', 'max')
  if (fields.trip === 'separate') {
    checkRange('tripMin', 'tripMax')
  }
  return errors
}
