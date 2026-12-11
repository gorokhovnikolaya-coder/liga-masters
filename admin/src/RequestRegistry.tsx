import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { PilotSettings } from '../../server/src/admin/settings'
import type {
  listRegistry,
  readMasterRequestHistory,
  readRegistryRequest,
} from '../../server/src/requests/registry'
import { requestStatusLabels } from '../../server/src/requests/constants'
import { useAdminData } from './admin-data'
import { channelLabels, registryText as copy, requestEventLabels } from './constants'
import { formatChannel, formatMoscowTime, formatMoscowTimestamp } from './format'
import type { MasterCard } from './MastersPage'
import { Loading, RequestFeedback } from './RequestFeedback'

type Wire<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Wire<T[K]> } : T
type RegistryPage = Wire<Awaited<ReturnType<typeof listRegistry>>>
export type RequestDetail = Wire<NonNullable<Awaited<ReturnType<typeof readRegistryRequest>>>>
type MasterHistory = Wire<Awaited<ReturnType<typeof readMasterRequestHistory>>>

export function displayTime(value: string | null | undefined) {
  return value ? formatMoscowTime(value) : copy.none
}

const registryColumns = [
  copy.number,
  copy.createdAt,
  copy.channelAndSource,
  copy.categoryAndZone,
  copy.visitTime,
  copy.status,
  copy.master,
]

export function RequestRegistry() {
  const [params, setParams] = useSearchParams()
  const registry = useAdminData<RegistryPage>('/requests?' + params.toString())
  const settings = useAdminData<PilotSettings>('/settings')
  const masters = useAdminData<MasterCard[]>('/masters')
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value.trim()) {
        next.set(name, value.trim())
      }
    }
    setParams(next)
  }

  return (
    <>
      <h1>{copy.title}</h1>
      <form className="panel form-stack" key={params.toString()} onSubmit={filter}>
        <div className="form-grid">
          <label>
            {copy.number}
            <input
              name="number"
              inputMode="numeric"
              pattern="[1-9][0-9]{0,18}"
              defaultValue={params.get('number') ?? ''}
            />
          </label>
          <label>
            {copy.from}
            <input name="from" type="date" defaultValue={params.get('from') ?? ''} />
          </label>
          <label>
            {copy.to}
            <input name="to" type="date" defaultValue={params.get('to') ?? ''} />
          </label>
          <label>
            {copy.status}
            <select name="status" defaultValue={params.get('status') ?? ''}>
              <option value="">{copy.open}</option>
              <option value="all">{copy.all}</option>
              {Object.entries(requestStatusLabels).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.channel}
            <input
              name="channel"
              list="registry-channels"
              pattern="[a-z0-9][a-z0-9_\x2d]{0,63}"
              defaultValue={params.get('channel') ?? ''}
            />
          </label>
          <datalist id="registry-channels">
            {Object.entries(channelLabels).map(([code, label]) => (
              <option key={code} value={code} label={label} />
            ))}
          </datalist>
          <label>
            {copy.zone}
            <select
              key={settings.data ? 'zones' : 'loading'}
              name="zone"
              defaultValue={params.get('zone') ?? ''}
            >
              <option value="">{copy.all}</option>
              {settings.data?.zones.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.master}
            <select
              key={masters.data ? 'masters' : 'loading'}
              name="masterId"
              defaultValue={params.get('masterId') ?? ''}
            >
              <option value="">{copy.all}</option>
              {masters.data?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="primary">
            {copy.filter}
          </button>
          <button type="button" onClick={() => setParams({})}>
            {copy.reset}
          </button>
        </div>
      </form>
      <RequestFeedback error={settings.error} reload={settings.reload} />
      <RequestFeedback error={masters.error} reload={masters.reload} />
      <RequestFeedback error={registry.error} reload={registry.reload} />
      {registry.loading ? (
        <Loading />
      ) : registry.data?.entries.length ? (
        <div className="panel table-scroll" tabIndex={0} role="region" aria-label={copy.title}>
          <table>
            <thead>
              <tr>
                {registryColumns.map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {registry.data.entries.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <Link to={entry.id}>№{entry.number}</Link>
                  </th>
                  <td>{displayTime(entry.createdAt)}</td>
                  <td>
                    {formatChannel(entry.channel)}
                    <br />
                    <small>
                      {settings.data?.sources.find(({ code }) => code === entry.source)?.name ??
                        entry.source ??
                        copy.unmarked}
                    </small>
                  </td>
                  <td>
                    {entry.estimate.kind === 'diagnostic'
                      ? entry.estimate.category.name
                      : [
                          ...new Set(
                            entry.estimate.lines.map(
                              ({ category }) =>
                                settings.data?.categories.find(({ code }) => code === category)
                                  ?.name ?? category,
                            ),
                          ),
                        ].join(', ')}
                    <br />
                    <small>
                      {settings.data?.zones.find(({ code }) => code === entry.zone)?.name ??
                        entry.zone}
                    </small>
                  </td>
                  <td>
                    {displayTime(entry.startsAt)}
                    {entry.startsAt && (
                      <>
                        <br />
                        <small>
                          {entry.status === 'confirmed' || entry.status === 'completed'
                            ? copy.confirmed
                            : copy.selected}
                        </small>
                      </>
                    )}
                  </td>
                  <td>
                    {requestStatusLabels[entry.status]}
                    {entry.status === 'waiting_assignment' && (
                      <>
                        <br />
                        <small>{entry.paused ? copy.paused : copy.active}</small>
                      </>
                    )}
                    {entry.deliveryFailed && (
                      <>
                        <br />
                        <small>{copy.error}</small>
                      </>
                    )}
                  </td>
                  <td>{entry.masterName ?? copy.none}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !registry.error && <p className="panel">{copy.empty}</p>
      )}
      {registry.data?.next && !registry.loading && (
        <button
          type="button"
          onClick={() => {
            const next = new URLSearchParams(params)
            next.set('before', registry.data?.next ?? '')
            setParams(next)
          }}
        >
          {copy.next}
        </button>
      )}
    </>
  )
}

export function OfferHistory({
  offers,
  master = false,
  currentAttempt,
}: {
  offers: RequestDetail['offers']
  master?: boolean
  currentAttempt?: string | null
}) {
  return (
    <section className="panel table-scroll">
      <h2>{copy.offers}</h2>
      {!offers.length ? (
        <p>{copy.noOffers}</p>
      ) : (
        <table>
          <thead>
            <tr>
              {[
                master ? copy.number : copy.master,
                copy.selected,
                copy.status,
                copy.sentAt,
                copy.expiresAt,
                copy.closedAt,
              ].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {offers.map((offer) => (
              <tr key={offer.id}>
                <th scope="row">
                  {master ? (
                    <Link to={'/requests/' + offer.requestId}>№{offer.number}</Link>
                  ) : (
                    <Link to={'/masters/' + offer.masterId}>{offer.masterName}</Link>
                  )}
                </th>
                <td>
                  {displayTime(offer.startsAt)}
                  <br />
                  <small>
                    {offer.channel && formatChannel(offer.channel) + ' · '}
                    {offer.source === 'manual' ? copy.manual : copy.automatic}
                    {offer.attemptId === currentAttempt && ' · ' + copy.currentAttempt}
                  </small>
                </td>
                <td>
                  {requestEventLabels[offer.status] ?? offer.status}
                  {offer.closeReason && (
                    <>
                      <br />
                      <small>{requestEventLabels[offer.closeReason] ?? offer.closeReason}</small>
                    </>
                  )}
                  {offer.deliveryError && (
                    <>
                      <br />
                      <small>
                        {copy.error} — {offer.deliveryError}
                      </small>
                    </>
                  )}
                  {offer.consent && (
                    <>
                      <br />
                      <small>
                        {copy.consent} — {offer.consent.method}, {displayTime(offer.consent.at)}
                      </small>
                    </>
                  )}
                  {offer.visitOutcome && (
                    <>
                      <br />
                      <small>
                        {requestEventLabels[offer.visitOutcome]} · {displayTime(offer.visitEndedAt)}{' '}
                        {offer.visitReason}
                      </small>
                    </>
                  )}
                </td>
                <td>{displayTime(offer.sentAt)}</td>
                <td>{offer.expiresAt ? formatMoscowTimestamp(offer.expiresAt) : copy.none}</td>
                <td>{displayTime(offer.closedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function MasterRequestHistory({ id }: { id: string }) {
  const history = useAdminData<MasterHistory>('/masters/' + id + '/requests')
  return (
    <>
      <RequestFeedback error={history.error} reload={history.reload} />
      {history.loading ? (
        <Loading />
      ) : (
        history.data && (
          <>
            <section className="panel">
              <h2>{copy.upcoming}</h2>
              {history.data.visits.length ? (
                <ul>
                  {history.data.visits.map(({ id, number, startsAt }) => (
                    <li key={id}>
                      <Link to={'/requests/' + id}>№{number}</Link> · {displayTime(startsAt)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{copy.noVisits}</p>
              )}
            </section>
            <OfferHistory offers={history.data.offers} master />
          </>
        )
      )}
    </>
  )
}
