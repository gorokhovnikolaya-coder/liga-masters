import { useEffect, useState } from 'react'

const captions = {
  checking: 'Проверяем подключение к базе данных…',
  ready: 'Подключение к базе данных установлено',
  unavailable: 'Не удалось проверить подключение к базе данных',
}

type Status = keyof typeof captions

export function ServerStatus() {
  const [status, setStatus] = useState<Status>('checking')

  useEffect(() => {
    if (status !== 'checking') return

    const controller = new AbortController()

    async function readStatus() {
      try {
        const response = await fetch('/api/v1/admin/status', { signal: controller.signal })
        const data = response.ok ? await response.json() : null
        if (!controller.signal.aborted) {
          setStatus(data?.status === 'ready' ? 'ready' : 'unavailable')
        }
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable')
      }
    }

    void readStatus()
    return () => controller.abort()
  }, [status])

  return (
    <>
      <h1>Администрирование</h1>
      <section className="status-panel" aria-labelledby="server-status-heading">
        <div>
          <h2 id="server-status-heading">Состояние сервера</h2>
          <p className="status-message" role="status" data-status={status}>
            <span className="status-dot" aria-hidden="true" />
            {captions[status]}
          </p>
        </div>
        <button type="button" onClick={() => setStatus('checking')} disabled={status === 'checking'}>
          Проверить снова
        </button>
      </section>
    </>
  )
}
