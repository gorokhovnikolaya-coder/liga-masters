import { Plus } from 'lucide-react'
import { Link } from 'react-router'
import { useAdminData } from '../../shared/api/admin-data'
import { listMasters } from '../../shared/api/reference-data'
import { statusLabel } from '../../shared/constants'
import { Badge } from '../../shared/ui/Badge'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import {
  addMasterLabel,
  contactLabel,
  verificationPending,
  verifiedLabel,
  invitationTitle,
  linkedLabel,
  masterNameLabel,
  masterStatuses,
  mastersTitle,
  noMastersLabel,
  unlinkedLabel,
} from './constants'

export function MastersPage() {
  const masters = useAdminData(listMasters)
  return (
    <>
      <div className="page-heading">
        <h1>{mastersTitle}</h1>
        <Link className="button primary" to="new">
          <Plus />
          {addMasterLabel}
        </Link>
      </div>
      <RequestFeedback error={masters.error} reload={masters.reload} />
      {!masters.data && !masters.error && <Loading />}
      {masters.data?.length === 0 && <p className="panel">{noMastersLabel}</p>}
      {masters.data && masters.data.length > 0 && (
        <div className="panel table-scroll masters">
          <table>
            <thead>
              <tr>
                <th scope="col">{masterNameLabel}</th>
                <th scope="col">{contactLabel}</th>
                <th scope="col">{invitationTitle}</th>
                <th scope="col">{statusLabel}</th>
              </tr>
            </thead>
            <tbody>
              {masters.data.map((master) => (
                <tr key={master.id}>
                  <th scope="row">
                    <Link className="person" to={master.id}>
                      <span className="avatar" aria-hidden="true">
                        {master.name[0]}
                      </span>
                      {master.name}
                    </Link>
                  </th>
                  <td>{master.contact || '—'}</td>
                  <td>
                    {master.linked ? linkedLabel : unlinkedLabel}
                    <small>{master.verified ? verifiedLabel : verificationPending}</small>
                  </td>
                  <td>
                    <Badge tone={master.status === 'active' ? 'success' : 'warning'}>
                      {masterStatuses[master.status]}
                    </Badge>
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
