export interface TimeInterval {
  start: string
  end: string
}

export type Schedule = Record<string, TimeInterval[]>

const startTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/

export function isWeekday(value: string) {
  return /^[1-7]$/.test(value)
}

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }

  const date = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function normalizeIntervals(intervals: TimeInterval[]) {
  const sorted = [...intervals].sort((left, right) => left.start.localeCompare(right.start))
  const valid = sorted.every(
    ({ start, end }, index) =>
      startTime.test(start) &&
      (startTime.test(end) || end === '24:00') &&
      start < end &&
      (index === 0 || sorted[index - 1].end <= start),
  )
  return valid ? sorted : undefined
}

export function parseIntervals(value: string) {
  if (value === 'off') {
    return []
  }
  if (!value || value.length > 200) {
    return
  }

  const ranges = value.split(',').map((interval) => interval.trim().split('-'))
  if (ranges.some((range) => range.length !== 2)) {
    return
  }
  return normalizeIntervals(ranges.map(([start, end]) => ({ start, end })))
}

export function formatIntervals(intervals: TimeInterval[]) {
  return intervals.map(({ start, end }) => start + '-' + end).join(', ')
}
