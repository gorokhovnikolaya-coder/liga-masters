import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import type { PilotSettings } from '../../server/src/admin/settings'
import type { Intervention } from '../../server/src/requests/interventions'
import { requestStatusLabels } from '../../server/src/requests/constants'
import { formatRequestEstimate } from '../../server/src/requests/messages'
import { AdminRequestError, adminRequest } from './admin-api'
import { useAdminAction, useAdminData } from './admin-data'
import { registryText as copy, requestActionLabels, requestEventLabels } from './constants'
import { formatChannel, formatRubles } from './format'
import { Loading, RequestFeedback } from './RequestFeedback'
import { displayTime, OfferHistory, type RequestDetail } from './RequestRegistry'

function getText(values: FormData, name: string) {
  const value = values.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

function getAmount(values: FormData, name: string) {
  const amount = getText(values, name)
  return amount ? Math.round(Number(amount) * 100) : null
}

function moscowInput(value: string) {
  return new Date(value + ':00+03:00').toISOString()
}

function getActions(detail: RequestDetail) {
  const { request, offers } = detail
  const actions: Intervention['action'][] = []
  const open = offers.find(({ status }) => status === 'sending' || status === 'active')
  const visitStarted = request.startsAt !== null && Date.parse(request.startsAt) <= Date.now()
  if (request.status === 'waiting_assignment' && !request.proposedChange) {
    if (!request.paused || !open) {
      actions.push(request.paused ? 'resume' : 'pause')
    }
    actions.push('restart')
    if (request.paused) {
      if (open?.source === 'manual') {
        actions.push('revoke')
        if (
          (!open.expiresAt || Date.parse(open.expiresAt) > Date.now()) &&
          detail.candidates.some(({ id, status }) => id === open.masterId && status === 'tried')
        ) {
          actions.push('accept')
        }
      } else if (
        !open &&
        detail.candidates.some(({ status }) => status === 'eligible' || status === 'tried')
      ) {
        if (detail.candidates.some(({ status }) => status === 'eligible')) {
          actions.push('offer')
        }
        actions.push('accept')
      }
    }
  }
  if (request.proposedChange) {
    actions.push('withdraw')
  }
  if (request.status === 'confirmed') {
    actions.push('remove')
    if (visitStarted) {
      actions.push('complete', 'no_work')
    }
  }
  if (request.status === 'completed') {
    actions.push('correct_result')
  }
  if (request.status !== 'completed' && request.status !== 'cancelled') {
    if (request.status !== 'confirmed' || !visitStarted) {
      actions.push('revise')
    }
    actions.push('cancel')
  }
  return { actions, open }
}

function ConsentFields() {
  return (
    <>
      <label>
        {copy.method}
        <input name="method" maxLength={150} required />
      </label>
      <label>
        {copy.agreedAt}
        <input name="agreedAt" type="datetime-local" required />
      </label>
    </>
  )
}

function RequestActions({
  detail,
  settings,
  reload,
  operation,
}: {
  detail: RequestDetail
  settings: PilotSettings | undefined
  reload: () => void
  operation: ReturnType<typeof useAdminAction>
}) {
  const [picked, setPicked] = useState<Intervention['action'] | ''>('')
  const [external, setExternal] = useState(false)
  const { actions, open } = getActions(detail)
  const { request } = detail
  const action = actions.find((option) => option === picked)
  const previous = request.visitResult
  const collectsConsent = action === 'accept' || (action === 'revise' && external)
  const resultForm = action === 'complete' || action === 'correct_result'
  const selectedMaster = action === 'offer' || action === 'accept'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action) {
      return
    }
    const values = new FormData(event.currentTarget)
    const body: Intervention = {
      action,
      version: request.version,
      reason: getText(values, 'reason'),
    }
    if (selectedMaster) {
      body.masterId = getText(values, 'masterId')
    }
    if (action === 'revoke') {
      body.offerId = open?.id
    }
    if (collectsConsent) {
      body.consent = {
        method: getText(values, 'method'),
        at: moscowInput(getText(values, 'agreedAt')),
      }
    }
    if (action === 'revise') {
      const startsAt = getText(values, 'startsAt')
      const priceMin = getAmount(values, 'priceMin')
      const priceMax = getAmount(values, 'priceMax')
      const zone = getText(values, 'zone')
      body.changes = {
        startsAt: startsAt ? moscowInput(startsAt) : undefined,
        priceMin: priceMin ?? undefined,
        priceMax: priceMax ?? undefined,
        zone: zone && zone !== request.zone ? zone : undefined,
      }
      const fields = ['address', 'phone', 'accessNotes', 'description'] as const
      for (const field of fields) {
        const value = getText(values, field)
        if (value !== (request[field] ?? '')) {
          body.changes[field] = value
        }
      }
    }
    if (resultForm) {
      const paid = getText(values, 'paid')
      body.result = {
        price: getAmount(values, 'price'),
        paid: paid ? paid === 'yes' : null,
        termsChanged: values.has('termsChanged'),
      }
    }
    void operation.run(async () => {
      try {
        await adminRequest('/requests/' + request.id + '/actions', 'POST', body)
        setPicked('')
        reload()
      } catch (error) {
        if (error instanceof AdminRequestError && error.status === 409) {
          reload()
        }
        throw error
      }
    })
  }

  if (!actions.length) {
    return null
  }
  return (
    <form className="panel form-stack" onSubmit={submit}>
      <h2>{copy.actions}</h2>
      <label>
        {copy.action}
        <select
          value={action ?? ''}
          required
          onChange={(event) => {
            setPicked(actions.find((option) => option === event.target.value) ?? '')
            setExternal(false)
          }}
        >
          <option value="">{copy.choose}</option>
          {actions.map((option) => (
            <option key={option} value={option}>
              {requestActionLabels[option]}
            </option>
          ))}
        </select>
      </label>
      {action && (
        <fieldset className="form-fields form-stack" disabled={operation.pending} key={action}>
          {selectedMaster && (
            <label>
              {copy.master}
              <select name="masterId" required defaultValue="">
                <option value="">{copy.none}</option>
                {detail.candidates
                  .filter(
                    ({ status }) =>
                      status === 'eligible' || (action === 'accept' && status === 'tried'),
                  )
                  .map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {action === 'revise' && (
            <>
              <div className="form-grid">
                <label>
                  {copy.proposeTime}
                  <input name="startsAt" type="datetime-local" />
                </label>
                <label>
                  {copy.zone}
                  <select name="zone" defaultValue={request.zone}>
                    {settings?.zones.map(({ code, name }) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                    {!settings?.zones.some(({ code }) => code === request.zone) && (
                      <option value={request.zone}>{request.zone}</option>
                    )}
                  </select>
                </label>
                <label>
                  {copy.address}
                  <input name="address" defaultValue={request.address} maxLength={300} required />
                </label>
                <label>
                  {copy.phone}
                  <input name="phone" defaultValue={request.phone ?? ''} maxLength={50} />
                </label>
                <label>
                  {copy.accessNotes}
                  <input
                    name="accessNotes"
                    defaultValue={request.accessNotes ?? ''}
                    maxLength={300}
                  />
                </label>
                <label>
                  {copy.description}
                  <textarea
                    name="description"
                    defaultValue={request.description ?? ''}
                    maxLength={1000}
                  />
                </label>
                <label>
                  {copy.estimateMin}
                  <input name="priceMin" type="number" step="0.01" min={0} max={10000000} />
                </label>
                <label>
                  {copy.estimateMax}
                  <input name="priceMax" type="number" step="0.01" min={0} max={10000000} />
                </label>
              </div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={external}
                  onChange={(event) => setExternal(event.target.checked)}
                />
                {copy.externalClient}
              </label>
            </>
          )}
          {collectsConsent && (
            <div className="form-grid">
              <ConsentFields />
            </div>
          )}
          {resultForm && (
            <div className="form-grid">
              <label>
                {copy.price}
                <input
                  name="price"
                  type="number"
                  step="0.01"
                  min={0}
                  max={10000000}
                  defaultValue={
                    action === 'correct_result' && typeof previous?.price === 'number'
                      ? previous.price / 100
                      : ''
                  }
                />
              </label>
              <label>
                {copy.paid}
                <select
                  name="paid"
                  defaultValue={
                    action === 'correct_result' && typeof previous?.paid === 'boolean'
                      ? previous.paid
                        ? 'yes'
                        : 'no'
                      : ''
                  }
                >
                  <option value="">{copy.unknown}</option>
                  <option value="yes">{copy.yes}</option>
                  <option value="no">{copy.no}</option>
                </select>
              </label>
              {action === 'complete' && (
                <label className="checkbox">
                  <input name="termsChanged" type="checkbox" />
                  {copy.termsChanged}
                </label>
              )}
            </div>
          )}
          <label>
            {copy.reason}
            <textarea name="reason" maxLength={1000} required />
          </label>
          <div className="form-actions">
            <button type="submit" className="primary">
              {copy.apply}
            </button>
          </div>
        </fieldset>
      )}
    </form>
  )
}

function RequestCard({ detail, settings }: { detail: RequestDetail; settings?: PilotSettings }) {
  const { request, estimates, candidates, offers, history, notifications } = detail
  const { visitResult, proposedChange } = request
  const zone = settings?.zones.find(({ code }) => code === request.zone)?.name ?? request.zone
  const values = [
    [copy.createdAt, displayTime(request.createdAt)],
    [copy.channel, formatChannel(request.channel)],
    [
      copy.source,
      settings?.sources.find(({ code }) => code === request.source)?.name ?? request.source,
    ],
    [copy.zone, zone],
    [copy.address, request.address],
    [copy.phone, request.phone],
    [copy.accessNotes, request.accessNotes],
    [copy.description, request.description],
    [
      request.status === 'confirmed' || request.status === 'completed'
        ? copy.confirmed
        : copy.selected,
      displayTime(request.startsAt),
    ],
    [
      copy.master,
      request.masterId && <Link to={'/masters/' + request.masterId}>{request.masterName}</Link>,
    ],
  ]
  return (
    <>
      <section className="panel">
        <h2>{copy.data}</h2>
        <dl className="form-grid schedule">
          {values.map(([label, value], index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value || copy.none}</dd>
            </div>
          ))}
        </dl>
      </section>
      {proposedChange && (
        <section className="panel">
          <h2>{copy.changes}</h2>
          <ul>
            {proposedChange.startsAt && <li>{displayTime(proposedChange.startsAt)}</li>}
            {proposedChange.zone && (
              <li>
                {copy.zone} ·{' '}
                {settings?.zones.find(({ code }) => code === proposedChange.zone)?.name ??
                  proposedChange.zone}
              </li>
            )}
            {(['address', 'phone', 'accessNotes', 'description'] as const).map(
              (field) =>
                proposedChange[field] !== undefined && (
                  <li key={field}>
                    {copy[field]} · {proposedChange[field] || copy.none}
                  </li>
                ),
            )}
            {proposedChange.priceMin !== undefined && proposedChange.priceMax !== undefined && (
              <li>
                {formatRubles(proposedChange.priceMin)} – {formatRubles(proposedChange.priceMax)}
              </li>
            )}
          </ul>
        </section>
      )}
      <section className="panel">
        <h2>{copy.estimate}</h2>
        {estimates.map(({ estimate, at }, index) => (
          <details key={index} open={index === estimates.length - 1}>
            <summary>
              {at ? (index ? copy.previous : copy.initial) : copy.current} · {copy.priceVersion}{' '}
              {estimate.version}
              {at && ' · ' + displayTime(at)}
            </summary>
            <p className="request-multiline">{formatRequestEstimate(estimate)}</p>
          </details>
        ))}
      </section>
      {visitResult && (
        <section className="panel">
          <h2>{copy.result}</h2>
          <dl className="form-grid schedule">
            <div>
              <dt>{copy.price}</dt>
              <dd>
                {typeof visitResult.price !== 'number'
                  ? copy.unknown
                  : formatRubles(visitResult.price)}
              </dd>
            </div>
            <div>
              <dt>{copy.paid}</dt>
              <dd>
                {typeof visitResult.paid !== 'boolean'
                  ? copy.unknown
                  : visitResult.paid
                    ? copy.yes
                    : copy.no}
              </dd>
            </div>
            <div>
              <dt>{copy.termsChanged}</dt>
              <dd>{visitResult.termsChanged ? copy.yes : copy.no}</dd>
            </div>
          </dl>
        </section>
      )}
      {request.status === 'waiting_assignment' && (
        <section className="panel">
          <h2>{copy.candidates}</h2>
          {candidates.length ? (
            <ul>
              {candidates.map(({ id, name, status }) => (
                <li key={id}>
                  <Link to={'/masters/' + id}>{name}</Link> · {requestEventLabels[status] ?? status}
                </li>
              ))}
            </ul>
          ) : (
            <p>{copy.noCandidates}</p>
          )}
        </section>
      )}
      <OfferHistory offers={offers} currentAttempt={request.attemptId} />
      {notifications.length > 0 && (
        <section className="panel">
          <h2>{copy.notifications}</h2>
          <ul>
            {notifications.map(({ at, reason, client, channel }, index) => (
              <li key={index}>
                {displayTime(at)} · {client ? copy.client : copy.master} ·{' '}
                {channel && formatChannel(channel) + ' · '}
                {reason ? copy.error + ' — ' + reason : copy.sentAt}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel">
        <h2>{copy.history}</h2>
        {history.length ? (
          <ul>
            {history.map(({ id, actor, action, at, changes }) => {
              const event = action.replace(/^request\./, '')
              const label =
                requestActionLabels[event as keyof typeof requestActionLabels] ??
                requestEventLabels[event] ??
                event
              const consent = changes.consent as Intervention['consent']
              return (
                <li key={id}>
                  {displayTime(at)} · {actor ?? copy.client} · {label}
                  {typeof changes.reason === 'string' && ' · ' + changes.reason}
                  {consent && ' · ' + consent.method + ', ' + displayTime(consent.at)}
                </li>
              )
            })}
          </ul>
        ) : (
          <p>{copy.noActions}</p>
        )}
      </section>
    </>
  )
}

function ExistingRequest({ id }: { id: string }) {
  const detail = useAdminData<RequestDetail>('/requests/' + id)
  const settings = useAdminData<PilotSettings>('/settings')
  const operation = useAdminAction()
  const request = detail.data?.request
  return (
    <>
      <Link to="/requests" className="back-link">
        {copy.title}
      </Link>
      <div className="page-heading">
        <h1>{request ? '№' + request.number : copy.title}</h1>
        <button
          type="button"
          onClick={detail.reload}
          disabled={detail.loading || operation.pending}
        >
          {copy.refresh}
        </button>
      </div>
      {request && (
        <p>
          {requestStatusLabels[request.status]}
          {request.status === 'waiting_assignment' &&
            ' · ' + (request.paused ? copy.paused : copy.active)}
          {request.deliveryFailed && ' · ' + copy.error}
        </p>
      )}
      <RequestFeedback error={detail.error} reload={detail.reload} />
      <RequestFeedback error={settings.error} reload={settings.reload} />
      <RequestFeedback error={operation.error} saved={operation.saved} />
      {detail.loading ? (
        <Loading />
      ) : (
        detail.data && (
          <>
            <RequestActions
              key={detail.data.request.version}
              detail={detail.data}
              settings={settings.data}
              reload={detail.reload}
              operation={operation}
            />
            <RequestCard detail={detail.data} settings={settings.data} />
          </>
        )
      )}
    </>
  )
}

export function RequestPage() {
  const { id } = useParams()
  return id && <ExistingRequest key={id} id={id} />
}
