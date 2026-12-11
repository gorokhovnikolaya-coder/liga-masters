import type { MasterFields } from '../../../../server/src/masters/index'
import { adminRequest } from '../../shared/api/admin-api'
import type { MasterCard } from '../../shared/api/reference-data'

type Invitation = { token: string; expiresAt: string }

function masterPath(id: string) {
  return '/masters/' + id
}

export function readMaster(signal: AbortSignal, id: string) {
  return adminRequest<MasterCard>(masterPath(id), { signal })
}

export function createMaster(fields: MasterFields) {
  return adminRequest<MasterCard>('/masters', { method: 'POST', body: fields })
}

export function updateMaster(id: string, fields: MasterFields & { version: number }) {
  return adminRequest<MasterCard>(masterPath(id), { method: 'PUT', body: fields })
}

export function issueInvitation(id: string, minutes: number) {
  return adminRequest<Invitation>(masterPath(id) + '/invitation', {
    method: 'POST',
    body: { minutes },
  })
}

export function revokeInvitation(id: string) {
  return adminRequest<void>(masterPath(id) + '/invitation', { method: 'DELETE' })
}
