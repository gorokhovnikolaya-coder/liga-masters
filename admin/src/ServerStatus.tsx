import { useEffect, useState } from 'react'

import {
  adminTitle,
  retryServerStatusLabel,
  serverStatusCaptions,
  serverStatusTitle,
} from './constants'

type Status = keyof typeof serverStatusCaptions

export function ServerStatus() {
  const [status, setStatus] = useState<Status>('checking')

  useEffect(() => {
    if (status !== 'checking') {
      return
    }

    const controller = new AbortController()

    async function readStatus() {
      try {
        const response = await fetch('/api/v1/admin/status', { signal: controller.signal })
        const statusResponse: unknown = response.ok ? await response.json() : null
        const isReady =
          typeof statusResponse === 'object' &&
          statusResponse !== null &&
          'status' in statusResponse &&
          statusResponse.status === 'ready'

        if (!controller.signal.aborted) {
          setStatus(isReady ? 'ready' : 'unavailable')
        }
      } catch {
        if (!controller.signal.aborted) {
          setStatus('unavailable')
        }
      }
    }

    void readStatus()
    return () => controller.abort()
  }, [status])

  return (
    <>
      <h1>{adminTitle}</h1>
      <section className="status-panel" aria-labelledby="server-status-heading">
        <div>
          <h2 id="server-status-heading">{serverStatusTitle}</h2>
          <p className="status-message" role="status" data-status={status}>
            <span className="status-dot" aria-hidden="true" />
            {serverStatusCaptions[status]}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setStatus('checking')}
          disabled={status === 'checking'}
        >
          {retryServerStatusLabel}
        </button>
      </section>
    </>
  )
}
