import { useState } from 'react'
import { useAdminData } from './admin-data'
import {
  auditActionLabel,
  auditActionLabels,
  auditActorLabel,
  auditChannelLabels,
  auditChangesLabel,
  auditFieldLabels,
  auditTargetLabel,
  auditTimeLabel,
  auditTitle,
  contactMethods,
  masterStatuses,
  noAuditEntries,
  olderAuditLabel,
  newerAuditLabel,
  noLabel,
  staffDisabledLabel,
  staffEnabledLabel,
  yesLabel,
} from './constants'
import { formatMoscowTime, formatMoscowTimestamp, formatRubles } from './format'
import { Loading, RequestFeedback } from './RequestFeedback'

interface AuditEntry {
  id: string
  actor: string
  action: string
  targetId: string | null
  changes: Record<string, unknown>
  at: string
}

function renderValue(key: string, value: unknown) {
  if (key === 'channel' && typeof value === 'string' && Object.hasOwn(auditChannelLabels, value)) {
    return auditChannelLabels[value as keyof typeof auditChannelLabels]
  }
  if (key === 'status' && typeof value === 'string' && Object.hasOwn(masterStatuses, value)) {
    return masterStatuses[value as keyof typeof masterStatuses]
  }
  if (
    key === 'contactMethod' &&
    typeof value === 'string' &&
    Object.hasOwn(contactMethods, value)
  ) {
    return contactMethods[value as keyof typeof contactMethods]
  }
  if (key === 'expiresAt' && typeof value === 'string') {
    return formatMoscowTime(value)
  }
  if (['startAt', 'endAt', 'paidAt', 'at'].includes(key) && typeof value === 'string') {
    return formatMoscowTimestamp(value)
  }
  if (key === 'amount' && typeof value === 'number') {
    return formatRubles(value)
  }
  if (typeof value === 'boolean') {
    return key === 'enabled'
      ? value
        ? staffEnabledLabel
        : staffDisabledLabel
      : value
        ? yesLabel
        : noLabel
  }
  return typeof value === 'string' || typeof value === 'number' ? value : JSON.stringify(value)
}

interface AuditPageData {
  entries: AuditEntry[]
  next: string | null
}

export function AuditPage() {
  const [history, setHistory] = useState<string[]>([])
  const before = history.at(-1)
  return (
    <>
      <h1>{auditTitle}</h1>
      <AuditEntries
        key={before ?? 'recent'}
        before={before}
        onOlder={(cursor) => setHistory([...history, cursor])}
        onNewer={before ? () => setHistory(history.slice(0, -1)) : undefined}
      />
    </>
  )
}

function AuditEntries({
  before,
  onOlder,
  onNewer,
}: {
  before?: string
  onOlder: (cursor: string) => void
  onNewer?: () => void
}) {
  const journal = useAdminData<AuditPageData>(before ? '/audit?before=' + before : '/audit')
  const entries = journal.data?.entries
  const next = journal.data?.next
  return (
    <>
      <RequestFeedback error={journal.error} reload={journal.reload} />
      {!journal.data && !journal.error && <Loading />}
      {entries?.length === 0 && <p className="panel">{noAuditEntries}</p>}
      {entries && entries.length > 0 && (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{auditTimeLabel}</th>
                <th scope="col">{auditActorLabel}</th>
                <th scope="col">{auditActionLabel}</th>
                <th scope="col">{auditChangesLabel}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(({ id, actor, action, changes, at, targetId }) => (
                <tr key={id}>
                  <td>
                    <time dateTime={at}>{formatMoscowTime(at)}</time>
                  </td>
                  <td>{actor}</td>
                  <td>
                    {auditActionLabels[action] ?? action}
                    {targetId && (
                      <small className="audit-id">
                        {auditTargetLabel} {targetId}
                      </small>
                    )}
                  </td>
                  <td>
                    <dl className="audit-changes">
                      {Object.entries(changes).map(([key, value]) => (
                        <div key={key}>
                          <dt>{auditFieldLabels[key] ?? key}</dt>
                          <dd>{renderValue(key, value)}</dd>
                        </div>
                      ))}
                    </dl>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="form-actions">
        {onNewer && (
          <button type="button" onClick={onNewer}>
            {newerAuditLabel}
          </button>
        )}
        {next && (
          <button type="button" onClick={() => onOlder(next)}>
            {olderAuditLabel}
          </button>
        )}
      </div>
    </>
  )
}
