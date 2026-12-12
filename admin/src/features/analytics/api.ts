import type { ExpenseFields } from '../../../../server/src/analytics/expenses'
import type { readAnalytics } from '../../../../server/src/analytics/index'
import { adminRequest } from '../../shared/api/admin-api'
import type { Wire } from '../../shared/api/wire'

export type Report = Wire<NonNullable<Awaited<ReturnType<typeof readAnalytics>>>>

export function readReport(signal: AbortSignal, query: string) {
  return adminRequest<Report>('/analytics?' + query, { signal })
}

export function recordExpense(fields: ExpenseFields) {
  return adminRequest('/analytics/expenses', { method: 'POST', body: fields })
}

export function correctExpense(id: string, fields: ExpenseFields & { version: number }) {
  return adminRequest('/analytics/expenses/' + id, { method: 'PUT', body: fields })
}
