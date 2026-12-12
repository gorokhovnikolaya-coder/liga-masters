import { loadingLabel, retryLabel, savedLabel } from '../constants'

export function RequestFeedback({
  error,
  saved,
  reload,
}: {
  error?: string
  saved?: boolean
  reload?: () => void
}) {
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
  return saved ? (
    <p className="feedback success" role="status">
      {savedLabel}
    </p>
  ) : null
}

export function Loading() {
  return <p role="status">{loadingLabel}</p>
}
