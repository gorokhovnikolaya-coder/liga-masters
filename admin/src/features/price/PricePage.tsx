import { priceErrors } from '../../../../server/src/price/validation'
import { toast } from 'sonner'
import { AdminRequestError } from '../../shared/api/admin-api'
import { FileUp, Plus, Upload } from 'lucide-react'
import { Fragment, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import type {
  DiagnosticTerms,
  PriceCatalogs,
  PriceFields,
  PricePosition,
} from '../../../../server/src/price/types'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { diagnosticMinutesLabel, filterLabel } from '../../shared/constants'
import { formatMoscowTime } from '../../shared/format'
import { Badge } from '../../shared/ui/Badge'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { CatalogSelect, PricePositionForm } from './PricePositionForm'
import { importPrice, publishPrice, readPrice, readPriceVersion, savePricePosition } from './api'
import {
  priceTable,
  priceImportLabels,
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
  const upload = useAdminAction(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const pending = operation.pending || upload.pending || price.loading
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [specialization, setSpecialization] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string>()
  const data = price.data
  const editedPosition = data?.draft.find(({ id }) => id === editing)
  const publishedById = new Map(
    data?.published?.positions.map((position) => [position.id, position]),
  )
  const queryText = query.trim().toLocaleLowerCase('ru-RU')
  const rows =
    data?.draft.map((position) => {
      const published = publishedById.get(position.id)
      const draftTerms = positionTerms(position, data)
      const publishedTerms =
        published && data.published ? positionTerms(published, data.published.catalogs) : undefined
      const changed = publishedTerms
        ? (Object.keys(draftTerms) as (keyof PriceFields)[]).some(
            (field) => publishedTerms[field] !== draftTerms[field],
          )
        : position.active
      return { position, published, draftTerms, publishedTerms, changed }
    }) ?? []
  const filtered = rows
    .filter(
      ({ position }) =>
        [position.name, position.description].some((text) =>
          text.toLocaleLowerCase('ru-RU').includes(queryText),
        ) &&
        (!category || category === position.category) &&
        (!specialization || specialization === position.specialization),
    )
    .sort((a, b) => a.draftTerms.category.localeCompare(b.draftTerms.category, 'ru'))
  async function uploadCsv(file: File, revision: number) {
    if (!file.size || file.size > 512000) {
      throw new AdminRequestError(400, priceImportLabels.size)
    }
    const csv = await file.text()
    const { added, updated, unchanged } = await importPrice({ revision, csv, preview: true })
    if (!added && !updated) {
      toast.info(priceImportLabels.identical)
      return
    }
    const message = [
      priceImportLabels.added + ' · ' + added,
      priceImportLabels.updated + ' · ' + updated,
      priceImportLabels.unchanged + ' · ' + unchanged,
      priceImportLabels.confirm,
    ].join('\n')
    if (window.confirm(message)) {
      await importPrice({ revision, csv, preview: false })
      price.reload()
      toast.success(priceImportLabels.saved)
    }
  }

  function confirmPublish() {
    const diagnosticChanged =
      data?.diagnostic?.terms !== data?.published?.diagnostic?.terms ||
      data?.diagnostic?.minutes !== data?.published?.diagnostic?.minutes
    const changed = rows.filter((row) => row.changed)
    return window.confirm(
      [
        priceTable.confirm,
        priceTable.changes + ' · ' + changed.length,
        ...changed.slice(0, 5).map((row) => row.position.name),
        changed.length > 5 ? '…' : '',
        diagnosticChanged ? priceTable.diagnostic : priceTable.unchanged,
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }
  return (
    <>
      <h1>{priceTitle}</h1>
      <div className="form-stack">
        <RequestFeedback error={price.error} reload={price.reload} />
        <RequestFeedback error={upload.error} reload={price.reload} />
        <RequestFeedback error={operation.error} reload={price.reload} />
        {!data && !price.error && <Loading />}
        {data && (
          <>
            <section className="panel form-stack">
              <div className="page-heading">
                <div className="title-line">
                  <Badge tone="warning">{priceDraftTitle}</Badge>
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
                      if (!confirmPublish()) {
                        return
                      }
                      void operation.run(async () => {
                        await publishPrice({
                          revision: data.revision,
                          settingsVersion: data.settingsVersion,
                        })
                        price.reload()
                      })
                    }}
                  >
                    <Upload />
                    {operation.pending && editing === null
                      ? pricePublishingLabel
                      : pricePublishLabel}
                  </button>
                  <button
                    type="button"
                    disabled={pending || editing !== null}
                    onClick={() => setEditing('new')}
                  >
                    <Plus />
                    {priceNewPosition}
                  </button>
                  <input
                    hidden
                    ref={fileInput}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) {
                        void upload.run(() => uploadCsv(file, data.revision))
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={pending || editing !== null}
                    onClick={() => fileInput.current?.click()}
                  >
                    <FileUp />
                    {upload.pending ? priceImportLabels.pending : priceImportLabels.upload}
                  </button>
                </div>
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
                <details className="price-filters">
                  <summary>
                    {filterLabel}
                    {category || specialization
                      ? ' · ' + [category, specialization].filter(Boolean).length
                      : ''}
                  </summary>
                  <div className="form-grid">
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
                </details>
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
            {filtered.length === 0 && (
              <p className="panel">{data.draft.length ? priceNoSearchResults : priceNoPositions}</p>
            )}

            {filtered.length > 0 && (
              <div className="panel table-scroll price-list">
                <table>
                  <thead>
                    <tr>
                      {[
                        priceFieldLabels.name,
                        priceTable.range,
                        priceTable.duration,
                        priceArchiveStatus,
                        priceCompare,
                        priceEditPosition,
                      ].map((label) => (
                        <th key={label}>
                          {label === priceCompare || label === priceEditPosition ? null : label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(
                      ({ position, published, draftTerms, publishedTerms, changed }, index) => {
                        const opened = expanded === position.id
                        return (
                          <Fragment key={position.id}>
                            {filtered[index - 1]?.draftTerms.category !== draftTerms.category && (
                              <tr className="group">
                                <th colSpan={6}>{draftTerms.category || priceUnspecified}</th>
                              </tr>
                            )}
                            <tr className={changed ? 'changed' : ''}>
                              <th scope="row">
                                {position.name || priceUnnamedPosition}
                                <small>
                                  {draftTerms.specialization} · {position.unit}
                                </small>
                                {data.invalidIds.includes(position.id) && (
                                  <small className="danger">
                                    {pricePositionInvalid}:{' '}
                                    {Object.keys(priceErrors(position, data))
                                      .map((key) => priceFieldLabels[key as keyof PriceFields])
                                      .join(' · ')}
                                  </small>
                                )}
                              </th>
                              <td>
                                {draftTerms.min} – {draftTerms.max}
                              </td>
                              <td>
                                {position.minutes ?? '—'}{' '}
                                <span className="mobile-unit">{priceTable.minutes}</span>
                              </td>
                              <td>
                                {draftTerms.active}
                                {changed && (
                                  <small className="warning">{pricePositionChanged}</small>
                                )}
                              </td>
                              <td>
                                <button
                                  className="link"
                                  aria-expanded={opened}
                                  onClick={() => setExpanded(opened ? undefined : position.id)}
                                >
                                  {changed ? priceCompare : priceViewPosition}
                                </button>
                              </td>
                              <td>
                                <button
                                  disabled={pending || editing !== null}
                                  onClick={() => setEditing(position.id)}
                                >
                                  {priceEditPosition}
                                </button>
                              </td>
                            </tr>
                            {opened && (
                              <tr className="comparison">
                                <td colSpan={6}>
                                  <div className="form-grid">
                                    <div>
                                      <h3>{priceDraftTitle}</h3>
                                      <PositionTerms
                                        fields={draftTerms}
                                        updatedAt={position.updatedAt}
                                      />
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
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        )
                      },
                    )}
                  </tbody>
                </table>
              </div>
            )}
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
