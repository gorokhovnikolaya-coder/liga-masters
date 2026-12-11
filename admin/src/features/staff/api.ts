import type { StaffAccount, StaffCredentials } from '../../../../server/src/admin/staff'
import { adminRequest } from '../../shared/api/admin-api'

export function listStaff(signal: AbortSignal) {
  return adminRequest<StaffAccount[]>('/staff', { signal })
}

export function createStaff(credentials: StaffCredentials) {
  return adminRequest('/staff', { method: 'POST', body: credentials })
}

export function disableStaff(id: string) {
  return adminRequest('/staff/' + id, { method: 'DELETE' })
}
