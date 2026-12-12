import type { Intervention } from '../../../../server/src/requests/interventions'
import type {
  listRegistry,
  readMasterRequestHistory,
  readRegistryRequest,
} from '../../../../server/src/requests/registry'
import { adminRequest } from '../../shared/api/admin-api'
import type { Wire } from '../../shared/api/wire'

type RegistryPage = Wire<Awaited<ReturnType<typeof listRegistry>>>
export type RequestDetail = Wire<NonNullable<Awaited<ReturnType<typeof readRegistryRequest>>>>
type MasterHistory = Wire<Awaited<ReturnType<typeof readMasterRequestHistory>>>

export function listRequests(signal: AbortSignal, query: string) {
  return adminRequest<RegistryPage>('/requests?' + query, { signal })
}

export function readRequest(signal: AbortSignal, id: string) {
  return adminRequest<RequestDetail>('/requests/' + id, { signal })
}

export function readMasterHistory(signal: AbortSignal, id: string) {
  return adminRequest<MasterHistory>('/masters/' + id + '/requests', { signal })
}

export function applyRequestAction(id: string, action: Intervention) {
  return adminRequest<{ id: string }>('/requests/' + id + '/actions', {
    method: 'POST',
    body: action,
  })
}
