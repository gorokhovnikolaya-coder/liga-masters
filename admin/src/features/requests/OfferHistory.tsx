import { Link } from 'react-router'
import { formatChannel, formatMoscowTimestamp } from '../../shared/format'
import type { RequestDetail } from './api'
import { registryText as copy, requestEventLabels } from './constants'
import { displayTime } from './format'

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
      {master && <h2>{copy.offers}</h2>}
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
