import { useState, type ReactNode } from 'react'
import { useAdminData } from '../../shared/api/admin-data'
import { noLabel, yesLabel } from '../../shared/constants'
import { formatMoscowTime, formatMoscowTimestamp, formatRubles } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { contactMethods, masterStatuses } from '../masters/constants'
import { staffDisabledLabel, staffEnabledLabel } from '../staff/constants'
import { readAudit } from './api'
import {
  auditActionLabel,
  auditActionLabels,
  auditActorLabel,
  auditChangesLabel,
  auditChannelLabels,
  auditFieldLabels,
  auditTargetLabel,
  auditTimeLabel,
  auditTitle,
  newerAuditLabel,
  noAuditEntries,
  olderAuditLabel,
} from './constants'

function renderValue(key: string, value: unknown): ReactNode {
  if (value === null || value === '') {
    return '—'
  }
  if (Array.isArray(value)) {
    return value.length
      ? value.map((item, index) => <div key={index}>{renderValue(key, item)}</div>)
      : '—'
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
    return entries.length
      ? entries.map(([field, entry]) => (
          <div key={field}>
            {auditFieldLabels[field] ?? field} · {renderValue(field, entry)}
          </div>
        ))
      : '—'
  }
  if (key === 'price' && typeof value === 'number') {
    return formatRubles(value)
  }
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
  return typeof value === 'string' || typeof value === 'number' ? value : '—'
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
  const journal = useAdminData(readAudit, before)
  const entries = journal.data?.entries
  const next = journal.data?.next
  return (
    <>
      <RequestFeedback error={journal.error} reload={journal.reload} />
      {!journal.data && !journal.error && <Loading />}
      {entries?.length === 0 && <p className="panel">{noAuditEntries}</p>}
      {entries && entries.length > 0 && (
        <div className="panel table-scroll journal">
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
