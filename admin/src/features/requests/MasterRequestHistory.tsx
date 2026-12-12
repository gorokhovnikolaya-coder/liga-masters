import { Link } from 'react-router'
import { useAdminData } from '../../shared/api/admin-data'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { readMasterHistory } from './api'
import { registryText as copy } from './constants'
import { displayTime } from './format'
import { OfferHistory } from './OfferHistory'

export function useMasterHistory(id: string) {
  return useAdminData(readMasterHistory, id)
}
export function MasterRequestHistory({
  history,
  offers = false,
}: {
  history: ReturnType<typeof useMasterHistory>
  offers?: boolean
}) {
  return (
    <>
      <RequestFeedback error={history.error} reload={history.reload} />
      {history.loading ? (
        <Loading />
      ) : (
        history.data &&
        (offers ? (
          <OfferHistory offers={history.data.offers} master />
        ) : (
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
        ))
      )}
    </>
  )
}
