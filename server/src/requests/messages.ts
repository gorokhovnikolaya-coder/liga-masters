import type { Estimate } from '../price/index.ts'
import { requestText as copy } from './constants.ts'

const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export function formatVisitTime(value: number | Date) {
  return clock.format(value)
}

function formatRange({ min, max }: { min: number; max: number }) {
  const minimum = money.format(min / 100)
  return (min === max ? minimum : minimum + '–' + money.format(max / 100)) + ' ' + copy.ruble
}

export function formatRequestEstimate(estimate: Estimate) {
  const adjustment = estimate.adjustedPrice
    ? copy.adjustedPrice + ': ' + formatRange(estimate.adjustedPrice)
    : ''
  const duration = copy.duration + ': ' + estimate.minutes + ' ' + copy.minute
  if (estimate.kind === 'diagnostic') {
    return [
      copy.diagnostic + ' — ' + estimate.category.name,
      copy.trip + ': ' + estimate.terms,
      copy.postInspection,
      adjustment,
      duration,
    ]
      .filter(Boolean)
      .join('\n')
  }
  const lines: string[] = []
  let length = 0
  for (const line of estimate.lines) {
    const quantity = line.calculation === 'quantity' ? ' × ' + line.quantity + ' ' + line.unit : ''
    const materials =
      line.materials === 'included' ? copy.includedMaterials : copy.separateMaterials
    const text = line.name + quantity + ' — ' + formatRange(line.range) + ', ' + materials
    if (length + text.length > 1800) {
      break
    }
    length += text.length + 1
    lines.push(text)
  }
  if (lines.length < estimate.lines.length) {
    const remaining = estimate.lines.length - lines.length
    const materials = new Set(estimate.lines.map((line) => line.materials))
    const materialSummary =
      materials.size > 1
        ? copy.mixedMaterials
        : materials.has('separate')
          ? copy.separateMaterials
          : copy.includedMaterials
    lines.push(copy.remainingWorks + ': ' + remaining, copy.materials + ' — ' + materialSummary)
  }
  const trip =
    estimate.trip.kind === 'separate'
      ? formatRange(estimate.trip.range)
      : estimate.trip.kind === 'included'
        ? copy.included
        : copy.unknownTrip

  return [
    ...lines,
    copy.workPrice + ': ' + formatRange(estimate.work),
    copy.trip + ': ' + trip,
    ...(estimate.trip.kind === 'separate'
      ? [copy.total + ': ' + formatRange(estimate.knownTotal)]
      : []),
    adjustment,
    duration,
  ]
    .filter(Boolean)
    .join('\n')
}

export function formatEstimateAdjustment(price: { min: number; max: number }) {
  return copy.changedPrice + ': ' + formatRange(price)
}
