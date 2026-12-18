import { randomUUID } from 'node:crypto'
import { parse, CsvError } from 'csv-parse/sync'
import { priceCsv } from '../constants.ts'
import {
  maxPrice,
  type PricePosition,
  type PriceCatalogs,
  type PriceImportSummary,
} from './types.ts'

function key(name: string, unit: string) {
  return JSON.stringify([name.trim().toLowerCase(), unit.trim().toLowerCase()])
}

function cents(value: string) {
  return /^\d+(?:[.,]\d{1,2})?$/.test(value)
    ? Math.round(Number(value.replace(',', '.')) * 100)
    : NaN
}

export function mergePriceCsv(
  csv: string,
  positions: PricePosition[],
  catalogs: PriceCatalogs,
): PriceImportSummary | { error: string } {
  let records: string[][]
  try {
    records = parse(csv, { delimiter: ';', bom: true, skip_empty_lines: true, trim: true })
  } catch (error) {
    if (error instanceof CsvError) {
      return { error: priceCsv.row + String(error.lines) + ' — ' + priceCsv.format }
    }
    throw error
  }
  const [header, ...rows] = records
  if (
    !header ||
    header.length !== priceCsv.header.length ||
    priceCsv.header.some((title, i) => title !== header[i]) ||
    csv.includes('\u0000') ||
    csv.includes('\ufffd')
  ) {
    return { error: priceCsv.format }
  }
  if (!rows.length) {
    return { error: priceCsv.empty }
  }

  const existing = new Map<string, PricePosition | null>()
  for (const position of positions) {
    const id = key(position.name, position.unit)
    existing.set(id, existing.has(id) ? null : position)
  }
  const seen = new Set<string>()
  const summary = { added: 0, updated: 0, unchanged: 0 }
  const updatedAt = new Date().toISOString()
  for (const [index, row] of rows.entries()) {
    const [name, unit, low, high, duration, description, active] = row.map((value) => value.trim())
    const invalid = (reason: string) => ({ error: priceCsv.row + (index + 2) + ' — ' + reason })
    if (
      !name ||
      name.length > 120 ||
      !unit ||
      unit.length > 80 ||
      !description ||
      description.length > 1000
    ) {
      return invalid(priceCsv.fields)
    }
    const id = key(name, unit)
    const position = existing.get(id)
    if (position === null || seen.has(id)) {
      return invalid(priceCsv.duplicate)
    }
    seen.add(id)
    const min = cents(low)
    const max = cents(high)
    if (!(min <= max && max <= maxPrice)) {
      return invalid(priceCsv.amount)
    }
    const minutes = Number(duration)
    if (!/^\d+$/.test(duration) || minutes < 1 || minutes > 1440) {
      return invalid(priceCsv.minutes)
    }
    if (active !== priceCsv.active && active !== priceCsv.archived) {
      return invalid(priceCsv.status)
    }
    if (position) {
      if (position.min === min && position.max === max) {
        summary.unchanged++
      } else {
        Object.assign(position, { min, max, updatedAt })
        summary.updated++
      }
      continue
    }
    positions.push({
      id: randomUUID(),
      name,
      unit,
      min,
      max,
      description,
      minutes,
      updatedAt,
      active: active === priceCsv.active,
      category: catalogs.categories.length === 1 ? catalogs.categories[0].code : '',
      specialization: catalogs.specializations.length === 1 ? catalogs.specializations[0].code : '',
      calculation: 'quantity',
      trip: 'included',
      tripMin: null,
      tripMax: null,
      materials: 'separate',
    })
    summary.added++
  }
  return summary
}
