import { loadingLabel, retryLabel } from '../constants'

export function RequestFeedback({ error, reload }: { error?: string; reload?: () => void }) {
  if (error) {
    return (
      <div className="feedback">
        <p role="alert">{error}</p>
        {reload && (
          <button type="button" onClick={reload}>
            {retryLabel}
          </button>
        )}
      </div>
    )
  }
  return null
}

export function Loading() {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">{loadingLabel}</span>
      <i />
      <i />
      <i />
    </div>
  )
}
