import { adminRequest } from '../../shared/api/admin-api'
import type { SettingsDocument } from '../../shared/api/reference-data'

export function saveSettings(fields: SettingsDocument) {
  return adminRequest('/settings', { method: 'PUT', body: fields })
}
