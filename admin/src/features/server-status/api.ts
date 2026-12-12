import { adminRequest } from '../../shared/api/admin-api'

export async function readServerStatus(signal: AbortSignal) {
  const data = await adminRequest('/status', { signal, publicEndpoint: true })
  return typeof data === 'object' && data !== null && 'status' in data && data.status === 'ready'
}
