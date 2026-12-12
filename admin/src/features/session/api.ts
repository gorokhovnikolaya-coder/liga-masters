import type { StaffAccount, StaffCredentials } from '../../../../server/src/admin/staff'
import { adminRequest } from '../../shared/api/admin-api'

export function readSession(signal: AbortSignal) {
  return adminRequest<StaffAccount>('/session', { signal, publicEndpoint: true })
}

export function signIn(credentials: StaffCredentials) {
  return adminRequest<StaffAccount>('/login', {
    method: 'POST',
    body: credentials,
    publicEndpoint: true,
  })
}

export function signOut() {
  return adminRequest<void>('/logout', { method: 'POST' })
}
