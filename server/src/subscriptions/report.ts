import type { PoolClient } from 'pg'
import { effectiveEnd, type PaymentFields, type RefundFields } from './index.ts'

interface ReportPeriod {
  start: string
  end: string
  updatedAt: string
}

type AnalyticsPayment = Omit<PaymentFields, 'basis'> & {
  refunds: Omit<RefundFields, 'version'>[]
}

function subscriptionMetrics() {
  return {
    trials: 0,
    firstPayments: 0,
    expired: 0,
    renewed: 0,
    active: 0,
    payments: 0,
    refunds: 0,
    net: 0,
    lateCount: 0,
    lateAmount: 0,
  }
}

export async function readSubscriptionAnalytics(client: PoolClient, period: ReportPeriod) {
  const { rows } = await client.query<{
    id: string
    name: string
    trialCompleted: Date | null
    payments: AnalyticsPayment[]
  }>(
    `SELECT m.id, m.name, t.settled_at AS "trialCompleted",
            coalesce(p.payments, '[]') AS payments
     FROM master_profiles m
     LEFT JOIN master_trials t ON t.master_id = m.id AND t.outcome = 'completed'
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object(
         'startAt', p.start_at, 'endAt', p.end_at, 'paidAt', p.paid_at,
         'amount', p.amount, 'refunds', coalesce(r.refunds, '[]')
       ) ORDER BY p.start_at, p.id) AS payments
       FROM subscription_payments p
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('at', at, 'amount', amount) ORDER BY at, id) AS refunds
         FROM subscription_refunds WHERE payment_id = p.id AND at <= $1
       ) r ON true
       WHERE p.master_id = m.id AND p.voided_at IS NULL AND p.paid_at <= $1
     ) p ON true
     ORDER BY m.name, m.id`,
    [period.updatedAt],
  )

  const inPeriod = (at: string) => period.start <= at && at < period.end
  const total = subscriptionMetrics()
  const masters = rows.map(({ id, name, trialCompleted, payments }) => {
    const metrics = subscriptionMetrics()
    const trial = trialCompleted?.toISOString()
    const ledger = payments.map(({ startAt, endAt, paidAt, amount, refunds }) => ({
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
      paidAt: new Date(paidAt).toISOString(),
      amount,
      refunds: refunds.map(({ at, amount }) => ({ at: new Date(at).toISOString(), amount })),
    }))
    if (trial && inPeriod(trial)) {
      metrics.trials = 1
      const firstPaidAt = ledger.map(({ paidAt }) => paidAt).sort()[0]
      metrics.firstPayments = Number(Boolean(firstPaidAt && firstPaidAt > trial))
    }

    const first = ledger[0]
    if (first && inPeriod(first.endAt) && effectiveEnd(first) === first.endAt) {
      metrics.expired = 1
      metrics.renewed = Number(
        ledger.some(
          (payment) =>
            payment.startAt === first.endAt &&
            payment.paidAt <= first.endAt &&
            effectiveEnd(payment) > payment.startAt,
        ),
      )
    }
    if (period.start < period.end) {
      metrics.active = Number(
        ledger.some(
          (payment) =>
            payment.paidAt < period.end &&
            payment.startAt < period.end &&
            effectiveEnd({
              ...payment,
              refunds: payment.refunds.filter(({ at }) => at < period.end),
            }) >= period.end,
        ),
      )
    }

    for (const payment of ledger) {
      if (inPeriod(payment.paidAt)) {
        metrics.payments += payment.amount
      }
      for (const refund of payment.refunds) {
        if (inPeriod(refund.at)) {
          metrics.refunds += refund.amount
          if (refund.at >= payment.endAt) {
            metrics.lateCount += 1
            metrics.lateAmount += refund.amount
          }
        }
      }
    }
    metrics.net = metrics.payments - metrics.refunds
    for (const key of Object.keys(total) as (keyof typeof total)[]) {
      total[key] += metrics[key]
    }
    return { id, name, ...metrics }
  })
  return { total, masters }
}
