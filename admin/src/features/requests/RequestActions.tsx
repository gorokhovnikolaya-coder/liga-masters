import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { PilotSettings } from '../../../../server/src/admin/settings'
import type { Intervention } from '../../../../server/src/requests/interventions'
import { AdminRequestError } from '../../shared/api/admin-api'
import type { useAdminAction } from '../../shared/api/admin-data'
import { formatMoscowTimestamp } from '../../shared/format'
import { applyRequestAction, type RequestDetail } from './api'
import { registryText as copy, requestEventLabels, requestActionLabels } from './constants'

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

export function RequestActions({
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

  const dangerous =
    action && ['cancel', 'remove', 'no_work', 'revoke', 'withdraw', 'restart'].includes(action)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action) {
      return
    }
    if (
      dangerous &&
      !window.confirm(copy.confirm + ' · №' + request.number + ' · ' + requestActionLabels[action])
    ) {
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
        await applyRequestAction(request.id, body)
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

  return (
    <section className="panel form-stack">
      <h2>{copy.search}</h2>
      <div>
        <small>{copy.master}</small>
        {request.masterId ? (
          <Link to={'/masters/' + request.masterId}>{request.masterName}</Link>
        ) : (
          copy.unassigned
        )}
      </div>
      {open && (
        <div>
          <small>
            {copy.offer} · {requestEventLabels[open.status]}
          </small>
          <Link to={'/masters/' + open.masterId}>{open.masterName}</Link>
          {open.expiresAt && (
            <p>
              {copy.expiresAt} · {formatMoscowTimestamp(open.expiresAt)}
            </p>
          )}
        </div>
      )}
      {actions.length > 0 && (
        <form className="form-stack intervention" onSubmit={submit}>
          <label>
            {copy.actions}
            <select
              disabled={operation.pending}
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
            <fieldset className="form-stack" disabled={operation.pending} key={action}>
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
                      <input
                        name="address"
                        defaultValue={request.address}
                        maxLength={300}
                        required
                      />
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
                <button type="submit" className={dangerous ? 'destructive' : 'primary'}>
                  {requestActionLabels[action]}
                </button>
              </div>
            </fieldset>
          )}
        </form>
      )}
    </section>
  )
}
