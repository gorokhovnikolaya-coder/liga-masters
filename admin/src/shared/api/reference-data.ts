import type { PilotSettings } from '../../../../server/src/admin/settings'
import type { MasterProfile } from '../../../../server/src/masters/index'
import { adminRequest } from './admin-api'
import type { Wire } from './wire'

export type SettingsDocument = PilotSettings & { version: number }
export type MasterCard = Wire<MasterProfile>

export function readSettings(signal: AbortSignal) {
  return adminRequest<SettingsDocument>('/settings', { signal })
}

export function listMasters(signal: AbortSignal) {
  return adminRequest<MasterCard[]>('/masters', { signal })
}
