import { mergePriceCsv } from './import.ts'
import { priceErrors } from './validation.ts'
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { readPilotSettings, type PilotSettings } from '../admin/settings.ts'
import { recordOperation } from '../audit.ts'
import type {
  DiagnosticTerms,
  PriceAdminData,
  PriceFields,
  PriceImport,
  PricePosition,
  PublishedPosition,
  PublishedPrice,
} from './types.ts'

export {
  calculateEstimate,
  refreshEstimate,
  type Estimate,
  type EstimateSelection,
} from './estimate.ts'
export type { PublishedPrice } from './types.ts'

function diagnosticTerms(settings: PilotSettings): DiagnosticTerms | null {
  const terms = settings.diagnosticTerms.trim()
  return terms ? { terms, minutes: settings.diagnosticMinutes } : null
}

function publishable(
  position: PricePosition,
  settings: PilotSettings,
): position is PublishedPosition {
  return Object.keys(priceErrors(position, settings)).length === 0
}

export async function readPublishedPrice(db: Pool | PoolClient, version?: number) {
  const { rows } = await db.query<PublishedPrice>(
    `SELECT version, positions, catalogs, diagnostic FROM price_versions
     WHERE $1::integer IS NULL OR version = $1
     ORDER BY version DESC LIMIT 1`,
    [version ?? null],
  )
  return rows.at(0)
}

export async function readPriceAdminData(client: PoolClient): Promise<PriceAdminData> {
  const { rows } = await client.query<{
    revision: number
    draft: PricePosition[]
    published: PublishedPrice | null
  }>(`SELECT revision, price_draft.positions AS draft, row_to_json(published) AS published
        FROM price_draft LEFT JOIN LATERAL (
          SELECT version, positions, catalogs, diagnostic FROM price_versions ORDER BY version DESC LIMIT 1
        ) AS published ON true`)
  const { revision, draft, published } = rows[0]
  const settings = await readPilotSettings(client)
  const history = await client.query<PriceAdminData['history'][number]>(
    `SELECT version, username AS actor, published_at AS "publishedAt"
     FROM price_versions JOIN staff ON staff.id = price_versions.staff_id
     WHERE version <= $1 ORDER BY version DESC`,
    [published?.version ?? 0],
  )
  return {
    revision,
    settingsVersion: settings.version,
    draft,
    published,
    history: history.rows,
    invalidIds: draft
      .filter((position) => position.active && !publishable(position, settings))
      .map(({ id }) => id),
    categories: settings.categories,
    specializations: settings.specializations,
    diagnostic: diagnosticTerms(settings),
  }
}

async function lockDraft(client: PoolClient, revision: number) {
  const { rows } = await client.query<{ positions: PricePosition[] }>(
    'SELECT positions FROM price_draft WHERE revision = $1 FOR UPDATE',
    [revision],
  )
  return rows.at(0)
}

async function writeDraft(client: PoolClient, positions: PricePosition[]) {
  await client.query('UPDATE price_draft SET positions = $1, revision = revision + 1', [
    JSON.stringify(positions),
  ])
}

export async function importPrice(
  client: PoolClient,
  staffId: string,
  { revision, csv, preview }: PriceImport,
) {
  const draft = await lockDraft(client, revision)
  if (!draft) {
    return
  }
  const summary = mergePriceCsv(csv, draft.positions, await readPilotSettings(client, true))
  if (!preview && !('error' in summary) && (summary.added || summary.updated)) {
    await writeDraft(client, draft.positions)
    await recordOperation(client, { staffId }, 'price.imported', null, { ...summary })
  }
  return summary
}

export async function savePricePosition(
  client: PoolClient,
  staffId: string,
  revision: number,
  fields: PriceFields,
  id?: string,
) {
  const draft = await lockDraft(client, revision)
  if (!draft) {
    return { status: 'conflict' as const }
  }

  const index = id === undefined ? -1 : draft.positions.findIndex((position) => position.id === id)
  if (id !== undefined && index === -1) {
    return { status: 'missing' as const }
  }

  const position: PricePosition = {
    ...fields,
    id: id ?? randomUUID(),
    name: fields.name.trim(),
    unit: fields.unit.trim(),
    description: fields.description.trim(),
    tripMin: fields.trip === 'separate' ? fields.tripMin : null,
    tripMax: fields.trip === 'separate' ? fields.tripMax : null,
    updatedAt: new Date().toISOString(),
  }
  if (index >= 0) {
    draft.positions[index] = position
  } else {
    draft.positions.push(position)
  }

  await writeDraft(client, draft.positions)
  await recordOperation(client, { staffId }, 'price.position-saved', position.id, {
    active: position.active,
  })
  return { status: 'saved' as const, id: position.id }
}

export async function publishPrice(
  client: PoolClient,
  staffId: string,
  revision: number,
  settingsVersion: number,
) {
  const draft = await lockDraft(client, revision)
  if (!draft) {
    return { status: 'conflict' as const }
  }

  const settings = await readPilotSettings(client, true)
  if (settings.version !== settingsVersion) {
    return { status: 'conflict' as const }
  }

  const active = draft.positions.filter(({ active }) => active)
  const positions = active.filter((position) => publishable(position, settings))
  if (active.length !== positions.length) {
    return { status: 'invalid' as const }
  }

  const { categories, specializations } = settings
  const { rows } = await client.query<{ version: number }>(
    `INSERT INTO price_versions (staff_id, positions, catalogs, diagnostic)
     VALUES ($1, $2, $3, $4) RETURNING version`,
    [
      staffId,
      JSON.stringify(positions),
      { categories, specializations },
      diagnosticTerms(settings),
    ],
  )
  const { version } = rows[0]
  await client.query('UPDATE price_draft SET revision = revision + 1')
  await recordOperation(client, { staffId }, 'price.published', null, { version })
  return { status: 'published' as const, version }
}
