import { adminRequest } from '../../shared/api/admin-api'

interface AuditPageData {
  entries: {
    id: string
    actor: string
    action: string
    targetId: string | null
    changes: Record<string, unknown>
    at: string
  }[]
  next: string | null
}

export function readAudit(signal: AbortSignal, before: string) {
  return adminRequest<AuditPageData>(before ? '/audit?before=' + before : '/audit', { signal })
}
