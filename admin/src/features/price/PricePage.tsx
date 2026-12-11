import { useState } from 'react'
import { Link, useParams } from 'react-router'
import type {
  DiagnosticTerms,
  PriceCatalogs,
  PriceFields,
  PricePosition,
} from '../../../../server/src/price/types'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { diagnosticMinutesLabel } from '../../shared/constants'
import { formatMoscowTime } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { publishPrice, readPrice, readPriceVersion, savePricePosition } from './api'
import {
  priceActive,
  priceAllCategories,
  priceAllSpecializations,
  priceArchived,
  priceArchiveStatus,
  priceBackLabel,
  priceCalculationLabels,
  priceCompare,
  priceDiagnosticMissing,
  priceDiagnosticTitle,
  priceDraftInvalid,
  priceDraftTitle,
  priceEditPosition,
  priceFieldLabels,
  priceHistoryTitle,
  priceMaterialsLabels,
  priceNewPosition,
  priceNoPositions,
  priceNoSearchResults,
  priceNoVersion,
  pricePositionChanged,
  pricePositionInvalid,
  pricePositionMissing,
  pricePublishedTitle,
  pricePublishingLabel,
  pricePublishLabel,
  priceSearchLabel,
  priceTitle,
  priceTripLabels,
  priceUnnamedPosition,
  priceUnspecified,
  priceUpdatedAt,
  priceVersionLabel,
  priceViewPosition,
} from './constants'
import { CatalogSelect, PricePositionForm } from './PricePositionForm'

const number = new Intl.NumberFormat('ru-RU')
const amount = (value: number | null) =>
  value === null ? priceUnspecified : number.format(value / 100)

function positionTerms(position: PricePosition, catalogs: PriceCatalogs) {
  const { active, calculation, trip, materials } = position
  return {
    name: position.name,
    category:
      catalogs.categories.find(({ code }) => code === position.category)?.name ?? position.category,
    specialization:
      catalogs.specializations.find(({ code }) => code === position.specialization)?.name ??
      position.specialization,
    unit: position.unit,
    calculation: priceCalculationLabels[calculation],
    min: amount(position.min),
    max: amount(position.max),
    trip: priceTripLabels[trip],
    ...(trip === 'separate'
      ? { tripMin: amount(position.tripMin), tripMax: amount(position.tripMax) }
      : {}),
    materials: priceMaterialsLabels[materials],
    minutes: position.minutes,
    description: position.description,
    active: active ? priceActive : priceArchived,
  }
}

function PositionTerms({
  fields,
  updatedAt,
}: {
  fields: ReturnType<typeof positionTerms>
  updatedAt: string
}) {
  return (
    <dl className="audit-changes">
      {Object.entries(fields).map(([field, value]) => (
        <div key={field}>
          <dt>
            {field === 'active' ? priceArchiveStatus : priceFieldLabels[field as keyof PriceFields]}
          </dt>
          <dd>{value || priceUnspecified}</dd>
        </div>
      ))}
      <div>
        <dt>{priceUpdatedAt}</dt>
        <dd>
          <time dateTime={updatedAt}>{formatMoscowTime(updatedAt)}</time>
        </dd>
      </div>
    </dl>
  )
}

function Diagnostic({
  diagnostic,
  categories,
}: {
  diagnostic: DiagnosticTerms | null
  categories?: PriceCatalogs['categories']
}) {
  return diagnostic ? (
    <>
      <p>{diagnostic.terms}</p>
      <p className="muted">
        {diagnosticMinutesLabel} · {diagnostic.minutes}
      </p>
      <p className="muted">{categories?.map(({ name }) => name).join(', ')}</p>
    </>
  ) : (
    <p className="muted">{priceDiagnosticMissing}</p>
  )
}

export function PriceVersionPage() {
  const { version } = useParams()
  const price = useAdminData(readPriceVersion, version)
  const published = price.data
  return (
    <>
      <Link to="/price" className="back-link">
        {priceBackLabel}
      </Link>
      <h1>
        {priceTitle} · {priceVersionLabel.toLowerCase()} {version}
      </h1>
      <RequestFeedback error={price.error} reload={price.reload} />
      {!published && !price.error && <Loading />}
      {published && (
        <>
          <section className="panel form-stack">
            <h2>{priceDiagnosticTitle}</h2>
            <Diagnostic
              diagnostic={published.diagnostic}
              categories={published.catalogs.categories}
            />
          </section>
          {published.positions.length === 0 && <p className="panel">{priceNoPositions}</p>}
          {published.positions.map((position) => (
            <details className="panel" key={position.id}>
              <summary>{position.name}</summary>
              <PositionTerms
                fields={positionTerms(position, published.catalogs)}
                updatedAt={position.updatedAt}
              />
            </details>
          ))}
        </>
      )}
    </>
  )
}

export function PricePage() {
  const price = useAdminData(readPrice)
  const operation = useAdminAction()
  const pending = operation.pending || price.loading
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [specialization, setSpecialization] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const data = price.data
  const editedPosition = data?.draft.find(({ id }) => id === editing)
  const publishedById = new Map(
    data?.published?.positions.map((position) => [position.id, position]),
  )
  const queryText = query.trim().toLocaleLowerCase('ru-RU')
  const filtered = data?.draft.filter(
    (position) =>
      [position.name, position.description].some((text) =>
        text.toLocaleLowerCase('ru-RU').includes(queryText),
      ) &&
      (!category || category === position.category) &&
      (!specialization || specialization === position.specialization),
  )

  return (
    <>
      <h1>{priceTitle}</h1>
      <div className="form-stack">
        <RequestFeedback error={price.error} reload={price.reload} />
        <RequestFeedback error={operation.error} saved={operation.saved} reload={price.reload} />
        {!data && !price.error && <Loading />}
        {data && (
          <>
            <section className="panel form-stack">
              <div className="page-heading">
                <h2>{priceDraftTitle}</h2>
                <span className="muted">
                  {data.published
                    ? pricePublishedTitle +
                      ' · ' +
                      priceVersionLabel.toLowerCase() +
                      ' ' +
                      data.published.version
                    : priceNoVersion}
                </span>
              </div>
              {data.invalidIds.length > 0 && <p className="feedback">{priceDraftInvalid}</p>}
              <div className="form-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={pending || editing !== null || data.invalidIds.length > 0}
                  onClick={() => {
                    void operation.run(async () => {
                      await publishPrice({
                        revision: data.revision,
                        settingsVersion: data.settingsVersion,
                      })
                      price.reload()
                    })
                  }}
                >
                  {operation.pending && editing === null ? pricePublishingLabel : pricePublishLabel}
                </button>
                <button
                  type="button"
                  disabled={pending || editing !== null}
                  onClick={() => setEditing('new')}
                >
                  {priceNewPosition}
                </button>
              </div>
              <div className="form-grid">
                <label>
                  {priceSearchLabel}
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <CatalogSelect
                  name="category-filter"
                  label={priceFieldLabels.category}
                  entries={data.categories}
                  emptyLabel={priceAllCategories}
                  onChange={setCategory}
                />
                <CatalogSelect
                  name="specialization-filter"
                  label={priceFieldLabels.specialization}
                  entries={data.specializations}
                  emptyLabel={priceAllSpecializations}
                  onChange={setSpecialization}
                />
              </div>
            </section>
            {editing !== null && (
              <PricePositionForm
                key={editing + ':' + data.revision}
                data={data}
                position={editedPosition}
                pending={pending}
                onCancel={() => setEditing(null)}
                onSave={(position) => {
                  void operation.run(async () => {
                    await savePricePosition({
                      position,
                      revision: data.revision,
                      id: editedPosition?.id,
                    })
                    setEditing(null)
                    price.reload()
                  })
                }}
              />
            )}
            {filtered?.length === 0 && (
              <p className="panel">{data.draft.length ? priceNoSearchResults : priceNoPositions}</p>
            )}
            {filtered?.map((position) => {
              const published = publishedById.get(position.id)
              const draftTerms = positionTerms(position, data)
              const publishedTerms =
                published && data.published
                  ? positionTerms(published, data.published.catalogs)
                  : undefined
              const changed = publishedTerms
                ? (Object.keys(draftTerms) as (keyof PriceFields)[]).some(
                    (field) => publishedTerms[field] !== draftTerms[field],
                  )
                : position.active
              return (
                <section key={position.id} className="panel form-stack">
                  <div className="top-bar-inner">
                    <div>
                      <h2>{position.name || priceUnnamedPosition}</h2>
                      <p className="muted">
                        {position.active ? priceActive : priceArchived}
                        {changed && ' · ' + pricePositionChanged}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={pending || editing !== null}
                      onClick={() => setEditing(position.id)}
                    >
                      {priceEditPosition}
                    </button>
                  </div>
                  {data.invalidIds.includes(position.id) && (
                    <p className="feedback">{pricePositionInvalid}</p>
                  )}
                  <details>
                    <summary>{changed ? priceCompare : priceViewPosition}</summary>
                    <div className="form-grid">
                      <div>
                        <h3>{priceDraftTitle}</h3>
                        <PositionTerms fields={draftTerms} updatedAt={position.updatedAt} />
                      </div>
                      {changed && (
                        <div>
                          <h3>{pricePublishedTitle}</h3>
                          {published && publishedTerms ? (
                            <PositionTerms
                              fields={publishedTerms}
                              updatedAt={published.updatedAt}
                            />
                          ) : (
                            <p>{pricePositionMissing}</p>
                          )}
                        </div>
                      )}
                    </div>
                  </details>
                </section>
              )
            })}
            <section className="panel form-stack">
              <h2>{priceDiagnosticTitle}</h2>
              <div className="form-grid">
                <div>
                  <h3>{priceDraftTitle}</h3>
                  <Diagnostic diagnostic={data.diagnostic} categories={data.categories} />
                </div>
                <div>
                  <h3>{pricePublishedTitle}</h3>
                  <Diagnostic
                    diagnostic={data.published?.diagnostic ?? null}
                    categories={data.published?.catalogs.categories}
                  />
                </div>
              </div>
            </section>
            <section className="panel form-stack">
              <h2>{priceHistoryTitle}</h2>
              {data.history.length ? (
                <ul>
                  {data.history.map(({ version, actor, publishedAt }) => (
                    <li key={version}>
                      <Link to={'/price/versions/' + version}>
                        {priceVersionLabel} {version}
                      </Link>
                      {' · '}
                      {actor}
                      {' · '}
                      <time dateTime={publishedAt}>{formatMoscowTime(publishedAt)}</time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">{priceNoVersion}</p>
              )}
            </section>
          </>
        )}
      </div>
    </>
  )
}
