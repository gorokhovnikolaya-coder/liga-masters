import type {
  PriceImport,
  PriceImportSummary,
  PriceAdminData,
  PriceFields,
  PublishedPrice,
} from '../../../../server/src/price/types'
import { adminRequest } from '../../shared/api/admin-api'

export function readPrice(signal: AbortSignal) {
  return adminRequest<PriceAdminData>('/price', { signal })
}

export function readPriceVersion(signal: AbortSignal, version: string) {
  return adminRequest<PublishedPrice>('/price/versions/' + version, { signal })
}

export function publishPrice(fields: Pick<PriceAdminData, 'revision' | 'settingsVersion'>) {
  return adminRequest('/price/publish', { method: 'POST', body: fields })
}

export function savePricePosition(fields: {
  position: PriceFields
  revision: number
  id?: string
}) {
  return adminRequest('/price/draft', { method: 'PUT', body: fields })
}

export function importPrice(body: PriceImport) {
  return adminRequest<PriceImportSummary>('/price/import', { method: 'POST', body })
}
