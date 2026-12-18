import type { readMaxMenu } from '../../../../server/src/admin/max-menu'
import type { MaxMenu } from '../../../../server/src/dialogs/max-menu'
import { adminRequest } from '../../shared/api/admin-api'

export type MenuDocument = Awaited<ReturnType<typeof readMaxMenu>>
const path = '/max-menu'
export function loadMenu(signal: AbortSignal) {
  return adminRequest<MenuDocument>(path, { signal })
}
export function saveMenu(revision: number, draft: MaxMenu) {
  return adminRequest(path, { method: 'PUT', body: { revision, draft } })
}
export function publishMenu(revision: number) {
  return adminRequest(path + '/publish', { method: 'POST', body: { revision } })
}
export function restoreMenu(revision: number, version: number) {
  return adminRequest(path + '/rollback', { method: 'POST', body: { revision, version } })
}
