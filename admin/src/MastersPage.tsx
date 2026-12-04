import { Link } from 'react-router'
import type { MasterProfile } from '../../server/src/masters/index'
import { useAdminData } from './admin-data'
import {
  addMasterLabel,
  linkedLabel,
  masterNameLabel,
  masterStatuses,
  mastersTitle,
  noMastersLabel,
  statusLabel,
  unlinkedLabel,
} from './constants'
import { Loading, RequestFeedback } from './RequestFeedback'

export type MasterCard = Omit<MasterProfile, 'invitationExpiresAt'> & {
  invitationExpiresAt: string | null
}

export function MastersPage() {
  const masters = useAdminData<MasterCard[]>('/masters')
  return (
    <>
      <div className="page-heading">
        <h1>{mastersTitle}</h1>
        <Link className="button primary" to="new">
          {addMasterLabel}
        </Link>
      </div>
      <RequestFeedback error={masters.error} reload={masters.reload} />
      {!masters.data && !masters.error && <Loading />}
      {masters.data?.length === 0 && <p className="panel">{noMastersLabel}</p>}
      {masters.data && masters.data.length > 0 && (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{masterNameLabel}</th>
                <th scope="col">{statusLabel}</th>
              </tr>
            </thead>
            <tbody>
              {masters.data.map((master) => (
                <tr key={master.id}>
                  <th scope="row">
                    <Link to={master.id}>{master.name}</Link>
                  </th>
                  <td>
                    {masterStatuses[master.status]}
                    <br />
                    <small>{master.linked ? linkedLabel : unlinkedLabel}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
