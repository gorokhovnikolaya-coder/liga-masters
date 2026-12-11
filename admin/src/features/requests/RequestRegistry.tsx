import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { requestStatusLabels } from '../../../../server/src/requests/constants'
import { useAdminData } from '../../shared/api/admin-data'
import { listMasters, readSettings } from '../../shared/api/reference-data'
import { channelLabels } from '../../shared/constants'
import { formatChannel } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { listRequests } from './api'
import { registryText as copy } from './constants'
import { displayTime } from './format'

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
  const registry = useAdminData(listRequests, params.toString())
  const settings = useAdminData(readSettings)
  const masters = useAdminData(listMasters)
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
