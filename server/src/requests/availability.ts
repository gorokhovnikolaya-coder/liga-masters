import type { PoolClient } from 'pg'
import type { PilotSettings } from '../admin/settings.ts'
import type { Estimate } from '../price/index.ts'
import type { Schedule, TimeInterval } from '../schedule/index.ts'
import { readMasterAccess } from '../subscriptions/index.ts'

const minute = 60_000
const day = 24 * 60 * minute
const moscowOffset = 3 * 60 * minute

interface Interval {
  start: number
  end: number
}

interface BookingCandidate {
  id: string
  weekly: Schedule
  exceptions: Schedule
}

function clockMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

function workingIntervals(
  firstDay: number,
  days: number,
  intervals: (key: string, weekday: string) => TimeInterval[],
) {
  const result: Interval[] = []
  for (let index = 0; index < days; index += 1) {
    const midnight = firstDay + index * day
    const date = new Date(midnight + moscowOffset)
    const weekday = String(date.getUTCDay() || 7)
    for (const { start, end } of intervals(date.toISOString().slice(0, 10), weekday)) {
      const interval = {
        start: midnight + clockMinutes(start) * minute,
        end: midnight + clockMinutes(end) * minute,
      }
      const previous = result.at(-1)
      if (previous?.end === interval.start) {
        previous.end = interval.end
      } else {
        result.push(interval)
      }
    }
  }
  return result
}

export async function readAvailableStarts(
  client: PoolClient,
  settings: PilotSettings,
  estimate: Estimate,
  zone: string,
  {
    after,
    at,
    limit = 9,
    excludeRequest,
    releasingAssignmentId,
    masterId,
  }: {
    after?: number
    at?: number
    limit?: number
    excludeRequest?: string
    releasingAssignmentId?: string
    masterId?: string
  } = {},
) {
  if (!settings.zones.some(({ code }) => code === zone)) {
    return []
  }
  const now = new Date()
  const firstDay = Math.floor((now.getTime() + moscowOffset) / day) * day - moscowOffset
  const horizon = firstDay + settings.bookingDays * day
  const duration = estimate.minutes * minute
  const step = settings.slotMinutes * minute
  if (
    duration > horizon - now.getTime() ||
    (at !== undefined && (at <= now.getTime() || at >= horizon))
  ) {
    return []
  }
  const pilot = workingIntervals(
    firstDay,
    settings.bookingDays,
    (_, weekday) => settings.workingHours[weekday] ?? [],
  )
  if (!pilot.length) {
    return []
  }

  const specializations =
    estimate.kind === 'works' ? estimate.lines.map(({ specialization }) => specialization) : []
  const category = estimate.kind === 'diagnostic' ? estimate.category.code : null
  const { rows } = await client.query<BookingCandidate>(
    `SELECT id, weekly, exceptions FROM master_profiles
     WHERE status = 'active' AND ($4::uuid IS NULL OR id = $4) AND $1 = ANY(zones) AND specializations @> $2::text[]
       AND ($3::text IS NULL OR (diagnostic AND $3 = ANY(categories)))
       AND EXISTS (
         SELECT 1 FROM dialogs JOIN channel_accounts ON channel_accounts.id = dialogs.account_id
         WHERE channel_accounts.user_id = master_profiles.user_id AND dialogs.destination_id <> ''
       )`,
    [zone, specializations, category, masterId ?? null],
  )
  const candidates = []
  for (const candidate of rows) {
    const access = await readMasterAccess(client, candidate.id, now, releasingAssignmentId)
    if (access.status === 'trial_available' || access.status === 'subscription_active') {
      candidates.push({
        id: candidate.id,
        intervals: workingIntervals(
          firstDay,
          settings.bookingDays,
          (date, weekday) => candidate.exceptions[date] ?? candidate.weekly[weekday] ?? [],
        ),
      })
    }
  }
  if (!candidates.length) {
    return []
  }

  const { rows: bookings } = await client.query<{ masterId: string; start: Date; end: Date }>(
    `SELECT master_id AS "masterId", starts_at AS start, booked_until AS end
     FROM service_requests WHERE status = 'confirmed' AND master_id = ANY($1::uuid[])
       AND starts_at < $2 AND booked_until > $3 AND ($4::uuid IS NULL OR id <> $4)`,
    [candidates.map(({ id }) => id), new Date(horizon), now, excludeRequest ?? null],
  )
  const busy = new Map<string, Interval[]>()
  for (const { masterId, start, end } of bookings) {
    const intervals = busy.get(masterId) ?? []
    intervals.push({ start: start.getTime(), end: end.getTime() })
    busy.set(masterId, intervals)
  }

  const starts: number[] = []
  const earliest = Math.max(now.getTime() + 1, (after ?? 0) + 1, at ?? 0)
  for (const interval of pilot) {
    const first = interval.start + Math.max(0, Math.ceil((earliest - interval.start) / step)) * step
    for (let start = first; start + duration <= interval.end; start += step) {
      if (at !== undefined && start > at) {
        return starts
      }
      const end = start + duration
      if (
        candidates.some(
          ({ id, intervals }) =>
            intervals.some((working) => working.start <= start && end <= working.end) &&
            !busy.get(id)?.some((booking) => start < booking.end && booking.start < end),
        )
      ) {
        starts.push(start)
        if (at !== undefined || starts.length === limit) {
          return starts
        }
      }
    }
  }
  return starts
}
