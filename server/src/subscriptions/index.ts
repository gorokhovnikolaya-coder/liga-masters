import type { Pool, PoolClient } from 'pg'
import { recordOperation } from '../audit.ts'

export interface PaymentFields {
  startAt: string
  endAt: string
  paidAt: string
  amount: number
  basis: string
}

export interface RefundFields {
  version: number
  amount: number
  at: string
}

interface Payment extends PaymentFields {
  id: string
  version: number
  voidedAt: Date | null
  refunds: Omit<RefundFields, 'version'>[]
}

interface Trial {
  assignmentId: string
  reservedAt: Date
  settledAt: Date | null
  outcome: 'released' | 'completed' | null
}

type PaymentChange =
  | { kind: 'record'; fields: PaymentFields }
  | { kind: 'correct'; id: string; version: number; reason: string; fields: PaymentFields }
  | { kind: 'refund'; id: string; refund: RefundFields }
  | { kind: 'void'; id: string; version: number; reason: string }

const moscowTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Europe/Moscow',
})

export function formatSubscriptionTime(value: string) {
  const date = new Date(value)
  const formatted = moscowTime.format(date)
  const milliseconds = date.getUTCMilliseconds()
  return milliseconds ? formatted + ',' + String(milliseconds).padStart(3, '0') : formatted
}

async function lockMaster(client: PoolClient, masterId: string) {
  const { rows } = await client.query('SELECT id FROM master_profiles WHERE id = $1 FOR UPDATE', [
    masterId,
  ])
  return rows.length > 0
}

async function listPayments(db: Pool | PoolClient, masterId: string) {
  const { rows } = await db.query<
    Omit<Payment, 'startAt' | 'endAt' | 'paidAt'> & {
      startAt: Date
      endAt: Date
      paidAt: Date
    }
  >(
    `SELECT p.id, p.start_at AS "startAt", p.end_at AS "endAt", p.paid_at AS "paidAt",
            p.amount, p.basis, p.version, p.voided_at AS "voidedAt",
            coalesce((SELECT jsonb_agg(jsonb_build_object(
              'at', to_char(r.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
              'amount', r.amount) ORDER BY r.at, r.id)
              FROM subscription_refunds AS r WHERE r.payment_id = p.id), '[]') AS refunds
       FROM subscription_payments AS p WHERE p.master_id = $1 ORDER BY p.start_at, p.id`,
    [masterId],
  )
  return rows.map(({ startAt, endAt, paidAt, ...row }): Payment => ({
    ...row,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    paidAt: paidAt.toISOString(),
  }))
}

async function listTrials(db: Pool | PoolClient, masterId: string) {
  const { rows } = await db.query<Trial>(
    `SELECT assignment_id AS "assignmentId", reserved_at AS "reservedAt",
            settled_at AS "settledAt", outcome
       FROM master_trials WHERE master_id = $1 ORDER BY reserved_at DESC, assignment_id`,
    [masterId],
  )
  return rows
}

function refundedAmount(payment: Pick<Payment, 'refunds'>) {
  return payment.refunds.reduce((total, refund) => total + refund.amount, 0)
}

export function effectiveEnd(payment: Pick<Payment, 'amount' | 'refunds' | 'endAt'>) {
  const lastRefund = payment.refunds.at(-1)
  if (lastRefund && refundedAmount(payment) === payment.amount && lastRefund.at < payment.endAt) {
    return lastRefund.at
  }
  return payment.endAt
}

function paidPeriods(payments: Payment[]) {
  return payments.flatMap((payment) => {
    const endAt = effectiveEnd(payment)
    return !payment.voidedAt && payment.startAt < endAt ? [{ startAt: payment.startAt, endAt }] : []
  })
}

function masterAccess(payments: Payment[], trials: Trial[], at: Date) {
  const instant = at.toISOString()
  const periods = paidPeriods(payments)
  let paidUntil = periods.find(({ startAt, endAt }) => startAt <= instant && instant < endAt)?.endAt
  if (paidUntil) {
    for (const period of periods) {
      if (period.startAt === paidUntil) {
        paidUntil = period.endAt
      }
    }
    return { status: 'subscription_active', paidUntil } as const
  }
  const trial = trials.find(({ outcome }) => outcome !== 'released')
  if (!trial) {
    return { status: 'trial_available' } as const
  }
  return {
    status: trial.outcome === 'completed' ? 'subscription_required' : 'trial_reserved',
  } as const
}

export async function readMasterAccess(
  db: Pool | PoolClient,
  masterId: string,
  at = new Date(),
  releasingAssignmentId?: string,
) {
  const payments = await listPayments(db, masterId)
  const trials = (await listTrials(db, masterId)).filter(
    ({ assignmentId, outcome }) => assignmentId !== releasingAssignmentId || outcome !== null,
  )
  return masterAccess(payments, trials, at)
}

export async function readSubscription(client: PoolClient, masterId: string) {
  if (!(await lockMaster(client, masterId))) {
    return
  }
  const payments = await listPayments(client, masterId)
  const trials = await listTrials(client, masterId)
  return { access: masterAccess(payments, trials, new Date()), payments, trials }
}

// Вызывать в транзакции подтверждения визита.
export async function authorizeAssignment(
  client: PoolClient,
  masterId: string,
  assignmentId: string,
  at?: Date,
) {
  if (!(await lockMaster(client, masterId))) {
    return 'denied'
  }
  const trials = await listTrials(client, masterId)
  const existing = trials.find((trial) => trial.assignmentId === assignmentId)
  if (existing) {
    return existing.outcome === null ? 'trial' : 'denied'
  }
  const access = masterAccess(await listPayments(client, masterId), trials, at ?? new Date())
  if (access.status === 'subscription_active') {
    return 'subscription'
  }
  if (access.status !== 'trial_available') {
    return 'denied'
  }
  const inserted = await client.query(
    'INSERT INTO master_trials (master_id, assignment_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [masterId, assignmentId],
  )
  return inserted.rowCount === 1 ? 'trial' : 'denied'
}

export async function settleTrial(
  client: PoolClient,
  masterId: string,
  assignmentId: string,
  outcome: NonNullable<Trial['outcome']>,
) {
  await lockMaster(client, masterId)
  const result = await client.query(
    `UPDATE master_trials SET outcome = $3, settled_at = clock_timestamp()
      WHERE master_id = $1 AND assignment_id = $2 AND outcome IS NULL`,
    [masterId, assignmentId, outcome],
  )
  return result.rowCount === 1
}

function isInstant(value: string) {
  const date = new Date(value)
  return (
    Number.isFinite(date.getTime()) && !value.startsWith('0000-') && date.toISOString() === value
  )
}

export async function changePayment(
  client: PoolClient,
  staffId: string,
  masterId: string,
  change: PaymentChange,
) {
  if (!(await lockMaster(client, masterId))) {
    return { status: 'missing' } as const
  }
  const payments = await listPayments(client, masterId)
  const now = new Date().toISOString()
  const actor = { staffId }
  const invalid = { status: 'invalid' } as const
  const conflict = { status: 'conflict' } as const
  const payment = change.kind === 'record' ? undefined : payments.find(({ id }) => id === change.id)
  if (change.kind !== 'record') {
    if (!payment) {
      return { status: 'missing' } as const
    }
    const version = change.kind === 'refund' ? change.refund.version : change.version
    if (payment.voidedAt || payment.version !== version) {
      return conflict
    }
  }

  if (change.kind === 'void') {
    const reason = change.reason.trim()
    if (!reason) {
      return invalid
    }
    await client.query(
      'UPDATE subscription_payments SET voided_at = clock_timestamp(), version = version + 1 WHERE id = $1',
      [change.id],
    )
    await recordOperation(client, actor, 'subscription.voided', masterId, {
      paymentId: change.id,
      reason,
    })
    return { status: 'saved', id: change.id } as const
  }

  if (change.kind === 'refund' && payment) {
    const { amount, at } = change.refund
    if (!isInstant(at) || at < payment.paidAt || at > now) {
      return invalid
    }
    if (refundedAmount(payment) + amount > payment.amount) {
      return conflict
    }
    await client.query(
      'INSERT INTO subscription_refunds (payment_id, at, amount) VALUES ($1, $2, $3)',
      [payment.id, at, amount],
    )
    await client.query('UPDATE subscription_payments SET version = version + 1 WHERE id = $1', [
      payment.id,
    ])
    await recordOperation(client, actor, 'subscription.refunded', masterId, {
      paymentId: payment.id,
      amount,
      at,
    })
    return { status: 'saved', id: payment.id } as const
  }

  if (change.kind !== 'record' && change.kind !== 'correct') {
    return invalid
  }
  const { startAt, endAt, paidAt, amount } = change.fields
  const basis = change.fields.basis.trim()
  const reason = change.kind === 'correct' ? change.reason.trim() : undefined
  if (
    ![startAt, endAt, paidAt].every(isInstant) ||
    startAt >= endAt ||
    paidAt > now ||
    !basis ||
    reason === ''
  ) {
    return invalid
  }
  const refunds = payment?.refunds ?? []
  if (refunds.length && (paidAt > refunds[0].at || amount < refundedAmount({ refunds }))) {
    return conflict
  }

  const otherPayments = payments.filter(({ id }) => id !== payment?.id)
  const periods = paidPeriods(otherPayments)
  const newEnd = effectiveEnd({ endAt, amount, refunds })
  if (
    startAt < newEnd &&
    periods.some((period) => startAt < period.endAt && period.startAt < newEnd)
  ) {
    return conflict
  }
  if (change.kind === 'record') {
    if (
      otherPayments.some(
        (entry) =>
          !entry.voidedAt &&
          entry.startAt === startAt &&
          entry.endAt === endAt &&
          entry.paidAt === paidAt &&
          entry.amount === amount &&
          entry.basis === basis,
      )
    ) {
      return conflict
    }
    const accessAtPayment = masterAccess(otherPayments, [], new Date(paidAt))
    if (accessAtPayment.status === 'subscription_active' && startAt !== accessAtPayment.paidUntil) {
      return { status: 'renewal', startAt: accessAtPayment.paidUntil } as const
    }
  }

  const values = [startAt, endAt, paidAt, amount, basis]
  const fields = { startAt, endAt, paidAt, amount, basis }
  if (change.kind === 'correct') {
    await client.query(
      `UPDATE subscription_payments SET start_at = $1, end_at = $2, paid_at = $3, amount = $4,
         basis = $5, version = version + 1 WHERE id = $6`,
      [...values, change.id],
    )
    await recordOperation(client, actor, 'subscription.corrected', masterId, {
      paymentId: change.id,
      ...fields,
      reason,
    })
    return { status: 'saved', id: change.id } as const
  }

  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO subscription_payments (start_at, end_at, paid_at, amount, basis, master_id)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [...values, masterId],
  )
  const { id } = rows[0]
  await recordOperation(client, actor, 'subscription.recorded', masterId, {
    paymentId: id,
    ...fields,
  })
  return { status: 'saved', id } as const
}
