import type { CatalogEntry } from '../admin/settings.ts'

export const maxPrice = 1_000_000_000

export interface PriceFields {
  name: string
  category: string
  specialization: string
  unit: string
  calculation: 'fixed' | 'quantity'
  min: number | null
  max: number | null
  trip: 'included' | 'separate' | 'unknown'
  tripMin: number | null
  tripMax: number | null
  materials: 'included' | 'separate'
  minutes: number | null
  description: string
  active: boolean
}

export interface PricePosition extends PriceFields {
  id: string
  updatedAt: string
}

export interface PublishedPosition extends PricePosition {
  min: number
  max: number
  minutes: number
}

export interface PriceCatalogs {
  categories: CatalogEntry[]
  specializations: CatalogEntry[]
}

export interface DiagnosticTerms {
  terms: string
  minutes: number
}

export interface PublishedPrice {
  version: number
  positions: PublishedPosition[]
  catalogs: PriceCatalogs
  diagnostic: DiagnosticTerms | null
}

export interface PriceAdminData extends PriceCatalogs {
  revision: number
  settingsVersion: number
  draft: PricePosition[]
  invalidIds: string[]
  diagnostic: DiagnosticTerms | null
  published: PublishedPrice | null
  history: { version: number; actor: string; publishedAt: string }[]
}

export interface PriceImport {
  revision: number
  csv: string
  preview: boolean
}

export interface PriceImportSummary {
  added: number
  updated: number
  unchanged: number
}
