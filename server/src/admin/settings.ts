import type { PoolClient } from 'pg'
import { changedFields, recordOperation } from '../audit.ts'
import {
  isWeekday,
  normalizeIntervals,
  type Schedule,
  type TimeInterval,
} from '../schedule/index.ts'

export interface CatalogEntry {
  code: string
  name: string
}

export interface PilotSettings {
  categories: CatalogEntry[]
  specializations: CatalogEntry[]
  zones: CatalogEntry[]
  sources: CatalogEntry[]
  workingHours: Schedule
  bookingDays: number
  slotMinutes: number
  diagnosticMinutes: number
  diagnosticTerms: string
}

export async function readPilotSettings(client: PoolClient, lockForPublication = false) {
  const { rows } = await client.query<{ data: PilotSettings; version: number }>(
    'SELECT data, version FROM pilot_settings' + (lockForPublication ? ' FOR SHARE' : ''),
  )
  return { ...rows[0].data, version: rows[0].version }
}

export function normalizePilotSettings(settings: PilotSettings): PilotSettings | undefined {
  for (const catalog of [
    settings.categories,
    settings.specializations,
    settings.zones,
    settings.sources,
  ]) {
    if (new Set(catalog.map(({ code }) => code)).size !== catalog.length) {
      return
    }
  }

  const workingHours: Record<string, TimeInterval[]> = {}
  for (const [weekday, intervals] of Object.entries(settings.workingHours)) {
    const normalized = normalizeIntervals(intervals)
    if (!isWeekday(weekday) || !normalized) {
      return
    }
    workingHours[weekday] = normalized
  }

  return { ...settings, workingHours }
}

export async function updatePilotSettings(
  client: PoolClient,
  staffId: string,
  version: number,
  settings: PilotSettings,
) {
  const current = await readPilotSettings(client)
  const { rows } = await client.query<{ data: PilotSettings; version: number }>(
    `UPDATE pilot_settings SET data = $1, version = version + 1 WHERE version = $2
     RETURNING data, version`,
    [settings, version],
  )
  if (rows[0]) {
    await recordOperation(
      client,
      { staffId },
      'settings.updated',
      null,
      changedFields(current, settings),
    )
    return { ...rows[0].data, version: rows[0].version }
  }
}
