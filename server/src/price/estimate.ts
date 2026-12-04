import { isDeepStrictEqual } from 'node:util'
import type { PublishedPrice } from './types.ts'

type Range = { min: number; max: number }
type Trip = { kind: 'included' | 'unknown' } | { kind: 'separate'; range: Range }

export type EstimateSelection =
  | { kind: 'works'; works: { id: string; quantity?: number }[] }
  | { kind: 'diagnostic'; category: string }

export type Estimate = NonNullable<ReturnType<typeof calculateEstimate>> & { adjustedPrice?: Range }

function sumRange(first: Range, second: Range): Range {
  return { min: first.min + second.min, max: first.max + second.max }
}

export function calculateEstimate(price: PublishedPrice | undefined, selection: EstimateSelection) {
  if (!price) {
    return
  }

  if (selection.kind === 'diagnostic') {
    const diagnostic = price.diagnostic
    const category = price.catalogs.categories.find(({ code }) => code === selection.category)
    if (diagnostic && category) {
      return {
        kind: selection.kind,
        version: price.version,
        category,
        terms: diagnostic.terms,
        minutes: diagnostic.minutes,
        workPrice: 'after-inspection' as const,
      }
    }
    return
  }

  const ids = new Set(selection.works.map(({ id }) => id))
  if (!ids.size || ids.size !== selection.works.length) {
    return
  }

  const positions = new Map(price.positions.map((position) => [position.id, position]))
  let work: Range = { min: 0, max: 0 }
  let trip: Trip | undefined
  let minutes = 0
  const lines = []

  for (const selected of selection.works) {
    const position = positions.get(selected.id)
    if (!position?.active) {
      return
    }

    const quantity = position.calculation === 'fixed' ? (selected.quantity ?? 1) : selected.quantity
    if (
      quantity === undefined ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      (position.calculation === 'fixed' && quantity !== 1)
    ) {
      return
    }

    const range = { min: position.min * quantity, max: position.max * quantity }
    const duration = position.minutes * quantity
    const positionTrip: Trip =
      position.trip === 'separate' && position.tripMin !== null && position.tripMax !== null
        ? { kind: 'separate', range: { min: position.tripMin, max: position.tripMax } }
        : { kind: position.trip === 'included' ? 'included' : 'unknown' }

    work = sumRange(work, range)
    minutes += duration
    trip = !trip || isDeepStrictEqual(trip, positionTrip) ? positionTrip : { kind: 'unknown' }
    lines.push({
      id: position.id,
      name: position.name,
      category: position.category,
      specialization: position.specialization,
      description: position.description,
      unit: position.unit,
      quantity,
      calculation: position.calculation,
      range,
      duration,
      materials: position.materials,
    })
  }

  if (!trip) {
    return
  }
  const knownTotal = trip.kind === 'separate' ? sumRange(work, trip.range) : work
  if (!Number.isSafeInteger(knownTotal.max) || !Number.isSafeInteger(minutes)) {
    return
  }
  return { kind: selection.kind, version: price.version, work, trip, knownTotal, minutes, lines }
}

export function refreshEstimate(
  price: PublishedPrice | undefined,
  selection: EstimateSelection,
  previous: Estimate,
) {
  const estimate = calculateEstimate(price, selection)
  if (!estimate) {
    return { status: 'unavailable' as const }
  }

  return {
    status: isDeepStrictEqual({ ...previous, version: estimate.version }, estimate)
      ? ('unchanged' as const)
      : ('changed' as const),
    estimate,
  }
}
