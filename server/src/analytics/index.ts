import type { PoolClient } from 'pg'
import { readSubscriptionAnalytics } from '../subscriptions/report.ts'
import { unknownSourceFilter } from './constants.ts'
import type { Expense } from './expenses.ts'

export interface AnalyticsFilters {
  from?: string
  to?: string
  channel?: string
  source?: string
  zone?: string
  category?: string
}

interface RequestAnalytics {
  total: number
  statuses: Record<
    'waiting_time' | 'waiting_assignment' | 'confirmed' | 'completed' | 'cancelled',
    number
  >
  paid: number
  unknownPayment: number
  withoutAssignment: number
  medianMinutes: number | null
  withoutEstimate: number
  unknownPrice: number
  comparable: number
  withinEstimate: number
}

interface AcquisitionRow {
  source: string | null
  requests: number
  channels: Record<string, number>
  expenses: number | null
  costPerRequest: number | null
}

interface WorkloadRow {
  id: string
  name: string
  sent: number
  accepted: number
  confirmed: number
  completed: number
  declined: number
}

function summarizeChannelAcquisition(acquisition: AcquisitionRow[]) {
  const channels = new Map<string, { requests: number; expenses: number | null }>()
  for (const source of acquisition) {
    const sourceChannels = Object.entries(source.channels)
    for (const [channel, count] of sourceChannels) {
      const current = channels.get(channel) ?? { requests: 0, expenses: 0 }
      current.requests += count
      current.expenses =
        sourceChannels.length === 1 && source.expenses !== null && current.expenses !== null
          ? current.expenses + source.expenses
          : null
      channels.set(channel, current)
    }
  }
  return Array.from(channels, ([channel, { requests, expenses }]) => ({
    channel,
    requests,
    costPerRequest: expenses === null ? null : expenses / requests,
  })).sort((first, second) => first.channel.localeCompare(second.channel))
}

export async function readAnalytics(client: PoolClient, filters: AnalyticsFilters) {
  const {
    rows: [report],
  } = await client.query<{
    updatedAt: Date
    from: string
    to: string
    start: Date
    end: Date
    requests: RequestAnalytics
    timeout: { redirected: number; closed: number }
    acquisition: AcquisitionRow[]
    expenses: Expense[]
    workload: WorkloadRow[]
  }>(
    `WITH dates AS (
       SELECT coalesce($1::date, date_trunc('month', coalesce($2::date, today))::date) AS first_day,
              coalesce($2::date, today) AS last_day
       FROM (SELECT (statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date AS today) current_day
     ), bounds AS (
       SELECT first_day, last_day,
              first_day::timestamp AT TIME ZONE 'Europe/Moscow' AS start_at,
              least((last_day + 1)::timestamp AT TIME ZONE 'Europe/Moscow', statement_timestamp()) AS end_at
       FROM dates
     ), source_requests AS (
       SELECT r.channel, r.source
       FROM service_requests r CROSS JOIN bounds b
       WHERE r.created_at >= b.start_at AND r.created_at < b.end_at
         AND ($3::text IS NULL OR r.source IS NOT DISTINCT FROM nullif($3, $7))
     ), filtered_requests AS (
       SELECT r.id, r.status, r.visit_result, r.created_at, r.estimate FROM service_requests r
       WHERE ($3::text IS NULL OR r.source IS NOT DISTINCT FROM nullif($3, $7))
         AND ($4::text IS NULL OR r.channel = $4)
         AND ($5::text IS NULL OR r.zone = $5)
         AND ($6::text IS NULL OR CASE r.estimate->>'kind'
           WHEN 'diagnostic' THEN r.estimate #>> '{category,code}' = $6
           ELSE EXISTS (SELECT FROM jsonb_array_elements(r.estimate->'lines') AS line WHERE line->>'category' = $6)
         END)
     ), cohort AS (
       SELECT r.status, r.visit_result, r.created_at, assignment.first_confirmation,
              coalesce(original.estimate, r.estimate) AS original
       FROM filtered_requests r CROSS JOIN bounds b
       LEFT JOIN LATERAL (
         SELECT min(closed_at) AS first_confirmation FROM request_offers
         WHERE request_id = r.id AND status = 'accepted'
       ) assignment ON true
       LEFT JOIN LATERAL (
         SELECT estimate FROM request_estimate_history WHERE request_id = r.id ORDER BY id LIMIT 1
       ) original ON true
       WHERE r.created_at >= b.start_at AND r.created_at < b.end_at
     ), evaluated AS (
       SELECT *, CASE WHEN status = 'completed' AND visit_result->'termsChanged' = 'false'::jsonb
                          AND original->>'kind' = 'works' AND original #>> '{trip,kind}' IN ('included', 'separate')
                          AND visit_result->>'price' IS NOT NULL
                      THEN (visit_result->>'price')::bigint BETWEEN
                        (original #>> '{knownTotal,min}')::bigint AND (original #>> '{knownTotal,max}')::bigint
                 END AS within_estimate
       FROM cohort
     ), expense_rows AS (
       SELECT e.id, to_char(e.day, 'YYYY-MM-DD') AS day, e.source, e.amount, e.version
       FROM acquisition_expenses e CROSS JOIN bounds b
       WHERE e.day BETWEEN b.first_day AND b.last_day
         AND ($3::text IS NULL OR e.source IS NOT DISTINCT FROM nullif($3, $7))
     ), acquisition_counts AS (
       SELECT source, sum(requests) AS requests, jsonb_object_agg(channel, requests) AS channels
       FROM (SELECT source, channel, count(*) AS requests FROM source_requests GROUP BY source, channel) channels
       GROUP BY source
     ), acquisition_costs AS (
       SELECT source, sum(amount) AS expenses FROM expense_rows GROUP BY source
     ), acquisition AS (
       SELECT sources.source, coalesce(c.requests, 0) AS requests, coalesce(c.channels, '{}') AS channels,
              e.expenses, e.expenses::numeric / nullif(c.requests, 0) AS "costPerRequest"
       FROM (SELECT source FROM acquisition_counts UNION SELECT source FROM acquisition_costs) sources
       LEFT JOIN acquisition_counts c ON c.source IS NOT DISTINCT FROM sources.source
       LEFT JOIN acquisition_costs e ON e.source IS NOT DISTINCT FROM sources.source
     ), period_offers AS (
       SELECT o.*,
              o.sent_at >= b.start_at AND o.sent_at < b.end_at AS sent,
              o.closed_at >= b.start_at AND o.closed_at < b.end_at AS closed,
              o.visit_ended_at >= b.start_at AND o.visit_ended_at < b.end_at AS ended
       FROM request_offers o JOIN filtered_requests r ON r.id = o.request_id CROSS JOIN bounds b
     ), workload AS (
       SELECT m.id, m.name, count(*) FILTER (WHERE o.sent) AS sent,
              count(*) FILTER (WHERE o.closed AND o.status = 'accepted' AND o.sent_at IS NOT NULL) AS accepted,
              count(*) FILTER (WHERE o.closed AND o.status = 'accepted') AS confirmed,
              count(*) FILTER (WHERE o.ended AND o.visit_outcome = 'completed') AS completed,
              count(*) FILTER (WHERE (o.closed AND o.status = 'declined')
                                  OR (o.ended AND o.visit_outcome = 'declined')) AS declined
       FROM master_profiles m LEFT JOIN period_offers o ON o.master_id = m.id AND (o.sent OR o.closed OR o.ended)
       GROUP BY m.id, m.name
     )
     SELECT statement_timestamp() AS "updatedAt",
            to_char(b.first_day, 'YYYY-MM-DD') AS "from", to_char(b.last_day, 'YYYY-MM-DD') AS "to",
            b.start_at AS start, b.end_at AS end,
            (SELECT jsonb_build_object(
               'total', count(*),
               'statuses', jsonb_build_object(
                 'waiting_time', count(*) FILTER (WHERE status = 'waiting_time'),
                 'waiting_assignment', count(*) FILTER (WHERE status = 'waiting_assignment'),
                 'confirmed', count(*) FILTER (WHERE status = 'confirmed'),
                 'completed', count(*) FILTER (WHERE status = 'completed'),
                 'cancelled', count(*) FILTER (WHERE status = 'cancelled')
               ),
               'paid', count(*) FILTER (WHERE status = 'completed' AND visit_result->'paid' = 'true'::jsonb),
               'unknownPayment', count(*) FILTER (WHERE status = 'completed' AND visit_result->>'paid' IS NULL),
               'withoutAssignment', count(*) FILTER (WHERE first_confirmation IS NULL),
               'medianMinutes', percentile_cont(0.5) WITHIN GROUP (
                 ORDER BY extract(epoch FROM first_confirmation - created_at) / 60
               ),
               'withoutEstimate', count(*) FILTER (WHERE original->>'kind' = 'diagnostic'),
               'unknownPrice', count(*) FILTER (WHERE status = 'completed' AND visit_result->>'price' IS NULL),
               'comparable', count(within_estimate), 'withinEstimate', count(*) FILTER (WHERE within_estimate)
             ) FROM evaluated) AS requests,
            (SELECT jsonb_build_object(
               'closed', count(*), 'redirected', count(*) FILTER (WHERE status = 'expired' AND EXISTS (
                 SELECT FROM request_offers next
                 WHERE next.request_id = o.request_id AND next.attempt_id = o.attempt_id
                   AND next.master_id <> o.master_id AND next.sent_at >= o.closed_at
               ))
             ) FROM period_offers o WHERE o.closed) AS timeout,
            coalesce((SELECT jsonb_agg(a ORDER BY a.source NULLS LAST) FROM acquisition a), '[]') AS acquisition,
            coalesce((SELECT jsonb_agg(e ORDER BY e.day DESC, e.source NULLS LAST) FROM expense_rows e), '[]') AS expenses,
            coalesce((SELECT jsonb_agg(w ORDER BY w.name, w.id) FROM workload w), '[]') AS workload
     FROM bounds b`,
    [
      filters.from ?? null,
      filters.to ?? null,
      filters.source ?? null,
      filters.channel ?? null,
      filters.zone ?? null,
      filters.category ?? null,
      unknownSourceFilter,
    ],
  )
  const { start, end, updatedAt, from, to, ...metrics } = report
  if (from > to) {
    return
  }
  const subscriptions = await readSubscriptionAnalytics(client, {
    start: start.toISOString(),
    end: end.toISOString(),
    updatedAt: updatedAt.toISOString(),
  })
  return {
    ...metrics,
    acquisitionByChannel: summarizeChannelAcquisition(metrics.acquisition),
    subscriptions,
    filters: { ...filters, from, to },
    updatedAt: updatedAt.toISOString(),
  }
}
