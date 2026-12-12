import { Link, useParams } from 'react-router'
import type { PilotSettings } from '../../../../server/src/admin/settings'
import { requestStatusLabels } from '../../../../server/src/requests/constants'
import type { Intervention } from '../../../../server/src/requests/interventions'
import { formatRequestEstimate } from '../../../../server/src/requests/messages'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { readSettings } from '../../shared/api/reference-data'
import { formatChannel, formatRubles } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { readRequest, type RequestDetail } from './api'
import { registryText as copy, requestActionLabels, requestEventLabels } from './constants'
import { displayTime } from './format'
import { OfferHistory } from './OfferHistory'
import { RequestActions } from './RequestActions'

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
  const detail = useAdminData(readRequest, id)
  const settings = useAdminData(readSettings)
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
