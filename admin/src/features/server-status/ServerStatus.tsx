import { useAdminData } from '../../shared/api/admin-data'
import { readServerStatus } from './api'

import {
  databaseTitle,
  retryServerStatusLabel,
  serverStatusCaptions,
  serverStatusTitle,
} from './constants'

export function ServerStatus() {
  const { data: ready, loading, reload } = useAdminData(readServerStatus)
  const status = loading ? 'checking' : ready ? 'ready' : 'unavailable'

  return (
    <>
      <h1>{serverStatusTitle}</h1>
      <section className="status-panel" aria-labelledby="server-status-heading">
        <div>
          <h2 id="server-status-heading">{databaseTitle}</h2>
          <p className="status-message" role="status" data-status={status}>
            <span className="status-dot" aria-hidden="true" />
            {serverStatusCaptions[status]}
          </p>
        </div>
        <button type="button" onClick={reload} disabled={status === 'checking'}>
          {retryServerStatusLabel}
        </button>
      </section>
    </>
  )
}
