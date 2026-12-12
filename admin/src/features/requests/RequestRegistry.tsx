import { MessageCircle, RefreshCw, Search, Send, SlidersHorizontal, X } from 'lucide-react'
import { useRef, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { requestStatusLabels } from '../../../../server/src/requests/constants'
import { useAdminData } from '../../shared/api/admin-data'
import { listMasters, readSettings } from '../../shared/api/reference-data'
import { channelLabels, filterLabel } from '../../shared/constants'
import { formatChannel } from '../../shared/format'
import { Drawer } from '../../shared/ui/Drawer'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { RequestStatus } from './RequestStatus'
import { listRequests } from './api'
import { registryText as copy } from './constants'
import { displayTime } from './format'

const registryColumns = [
  copy.number,
  copy.categoryAndZone,
  copy.channelAndSource,
  copy.visitTime,
  copy.status,
  copy.master,
]

export function RequestRegistry() {
  const [params, setParams] = useSearchParams()
  const registry = useAdminData(listRequests, params.toString())
  const settings = useAdminData(readSettings)
  const masters = useAdminData(listMasters)

  const drawer = useRef<HTMLDialogElement>(null)
  const statuses: Record<string, string> = {
    '': copy.open,
    all: copy.allRequests,
    completed: copy.finished,
    cancelled: copy.cancelled,
  }
  const selected = params.get('status') ?? ''
  const labels: Record<string, string> = {
    number: copy.number,
    from: copy.from,
    to: copy.to,
    zone: copy.zone,
    masterId: copy.master,
    channel: copy.channel,
    status: copy.status,
  }
  const active = Array.from(params).filter(([key]) => Object.hasOwn(labels, key))
  function change(name: string, value = '') {
    const next = new URLSearchParams(params)
    next.delete('before')
    if (value) {
      next.set(name, value)
    } else {
      next.delete(name)
    }
    setParams(next)
  }
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams()
    const number = params.get('number')
    if (number) {
      next.set('number', number)
    }
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value.trim()) {
        next.set(name, value.trim())
      }
    }
    drawer.current?.close()
    setParams(next)
  }
  return (
    <>
      <div className="page-heading">
        <h1>{copy.title}</h1>
        <button onClick={registry.reload} disabled={registry.loading}>
          <RefreshCw />
          {copy.refresh}
        </button>
      </div>
      <div className="registry-tools">
        <div className="segments">
          {Object.entries(statuses).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={selected === value}
              onClick={() => change('status', value)}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          className="lookup"
          key={params.toString()}
          onSubmit={(event) => {
            event.preventDefault()
            change('number', (new FormData(event.currentTarget).get('number') as string).trim())
          }}
        >
          <button className="icon" aria-label={copy.filter}>
            <Search />
          </button>
          <input
            name="number"
            placeholder={copy.lookup}
            aria-label={copy.lookup}
            type="search"
            inputMode="numeric"
            pattern="[1-9][0-9]{0,18}"
            defaultValue={params.get('number') ?? ''}
          />
        </form>
        <button
          onClick={() => {
            drawer.current?.querySelector('form')?.reset()
            drawer.current?.showModal()
          }}
        >
          <SlidersHorizontal />
          {filterLabel}
        </button>
      </div>
      {active.length > 0 && (
        <div className="chips">
          {active.map(([key, value]) => {
            const label =
              key === 'masterId'
                ? masters.data?.find((m) => m.id === value)?.name
                : key === 'zone'
                  ? settings.data?.zones.find((z) => z.code === value)?.name
                  : key === 'status'
                    ? (statuses[value] ??
                      requestStatusLabels[value as keyof typeof requestStatusLabels])
                    : key === 'channel'
                      ? formatChannel(value)
                      : value
            return (
              <button key={key} onClick={() => change(key)}>
                {labels[key]} · {label ?? value}
                <X />
              </button>
            )
          })}
          <button className="link" onClick={() => setParams({})}>
            {copy.reset}
          </button>
        </div>
      )}
      <Drawer ref={drawer} title={filterLabel}>
        <form className="form-stack" key={params.toString()} onSubmit={filter}>
          <div className="form-grid">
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
              {copy.apply}
            </button>
            <button
              type="reset"
              onClick={() => {
                drawer.current?.close()
                setParams({})
              }}
            >
              {copy.reset}
            </button>
          </div>
        </form>
      </Drawer>
      <RequestFeedback error={settings.error} reload={settings.reload} />
      <RequestFeedback error={masters.error} reload={masters.reload} />
      <RequestFeedback error={registry.error} reload={registry.reload} />
      {registry.loading ? (
        <Loading />
      ) : registry.data?.entries.length ? (
        <div
          className="panel table-scroll registry"
          tabIndex={0}
          role="region"
          aria-label={copy.title}
        >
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
                    <Link to={entry.id} state={{ registry: params.toString() }}>
                      №{entry.number}
                    </Link>
                    <small>{displayTime(entry.createdAt)}</small>
                  </th>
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
                    <small>
                      {settings.data?.zones.find(({ code }) => code === entry.zone)?.name ??
                        entry.zone}
                    </small>
                  </td>
                  <td>
                    <span className="channel">
                      {entry.channel === 'telegram' ? <Send /> : <MessageCircle />}
                      {formatChannel(entry.channel)}
                    </span>

                    <small>
                      {settings.data?.sources.find(({ code }) => code === entry.source)?.name ??
                        entry.source ??
                        copy.unmarked}
                    </small>
                  </td>
                  <td>
                    {displayTime(entry.startsAt)}
                    {entry.startsAt && (
                      <small>
                        {entry.status === 'confirmed' || entry.status === 'completed'
                          ? copy.visitConfirmed
                          : copy.provisional}
                      </small>
                    )}
                  </td>
                  <td>
                    <RequestStatus entry={entry} />
                  </td>
                  <td>
                    {entry.masterName && entry.masterId ? (
                      <Link className="person" to={'/masters/' + entry.masterId}>
                        <span aria-hidden="true" className="avatar">
                          {entry.masterName[0]}
                        </span>
                        {entry.masterName}
                      </Link>
                    ) : (
                      <span className="muted">{copy.unassigned}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !registry.error && <p className="panel">{copy.empty}</p>
      )}
      {params.has('before') && <button onClick={() => change('before')}>{copy.first}</button>}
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
