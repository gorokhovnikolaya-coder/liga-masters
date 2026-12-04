import type { FormEvent } from 'react'
import { Link } from 'react-router'
import {
  maximumPaymentAmount,
  monthlySubscriptionAmount,
  subscriptionAccessLabels,
} from '../../server/src/subscriptions/constants'
import type { readSubscription } from '../../server/src/subscriptions/index'
import { AdminRequestError, adminRequest } from './admin-api'
import { useAdminAction, useAdminData } from './admin-data'
import {
  savingLabel,
  subscriptionAddPayment,
  subscriptionAmount,
  subscriptionAuditLink,
  subscriptionBasis,
  subscriptionEditPayment,
  subscriptionEnd,
  subscriptionMoscowTime,
  subscriptionNoPayments,
  subscriptionPaidAt,
  subscriptionPaymentHistory,
  subscriptionReason,
  subscriptionRefundAt,
  subscriptionRefundPayment,
  subscriptionStart,
  subscriptionThrough,
  subscriptionTitle,
  subscriptionTrialHistory,
  subscriptionTrialOutcomes,
  subscriptionVoided,
  subscriptionVoidPayment,
  subscriptionVoidWarning,
} from './constants'
import { formatMoscowTimestamp, formatRubles } from './format'
import { Loading, RequestFeedback } from './RequestFeedback'

type Ledger = NonNullable<Awaited<ReturnType<typeof readSubscription>>>
type Payment = Omit<Ledger['payments'][number], 'voidedAt'> & { voidedAt: string | null }
type Trial = Omit<Ledger['trials'][number], 'reservedAt' | 'settledAt'> & {
  reservedAt: string
  settledAt: string | null
}

function DateInput({ label, name, value }: { label: string; name: string; value?: string }) {
  // Данные пилота вводятся по московскому времени независимо от часового пояса браузера.
  const local = value
    ? new Date(new Date(value).getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, -1)
    : undefined
  return (
    <label>
      {label}
      <input type="datetime-local" step="0.001" name={name} defaultValue={local} required />
    </label>
  )
}

function AmountInput({ amount }: { amount?: number }) {
  return (
    <label>
      {subscriptionAmount}
      <input
        name="amount"
        type="number"
        min={0.01}
        max={maximumPaymentAmount / 100}
        step={0.01}
        defaultValue={amount === undefined ? undefined : amount / 100}
        required
      />
    </label>
  )
}

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{formatMoscowTimestamp(value)}</time>
}

const actionLabels = {
  record: subscriptionAddPayment,
  correct: subscriptionEditPayment,
  refund: subscriptionRefundPayment,
  void: subscriptionVoidPayment,
}

type PaymentFormProps = { path: string; reload: () => void } & (
  | { kind: 'record'; payment?: never; renewalStart?: string }
  | { kind: 'correct' | 'refund' | 'void'; payment: Payment; renewalStart?: never }
)

function PaymentForm({ path, reload, kind, payment, renewalStart }: PaymentFormProps) {
  const operation = useAdminAction()
  const label = actionLabels[kind]

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const amount = Math.round(Number(values.get('amount')) * 100)
    const date = (field: string) => new Date((values.get(field) as string) + '+03:00').toISOString()
    const reason = values.get('reason')
    const paymentPath = payment ? path + '/' + payment.id : path
    void operation.run(async () => {
      try {
        if (kind === 'refund') {
          await adminRequest(paymentPath + '/refunds', 'POST', {
            version: payment.version,
            amount,
            at: date('at'),
          })
        } else if (kind === 'void') {
          await adminRequest(paymentPath + '/void', 'POST', { version: payment.version, reason })
        } else {
          const fields = {
            amount,
            paidAt: date('paidAt'),
            startAt: date('startAt'),
            endAt: date('endAt'),
            basis: values.get('basis'),
          }
          await adminRequest(
            paymentPath,
            kind === 'correct' ? 'PUT' : 'POST',
            payment ? { ...fields, version: payment.version, reason } : fields,
          )
        }
      } catch (error) {
        if (error instanceof AdminRequestError && error.status === 409) {
          reload()
        }
        throw error
      }
      form.reset()
      reload()
    })
  }

  return (
    <details>
      <summary>{label}</summary>
      <form className="form-stack" onSubmit={save}>
        <fieldset className="form-grid form-fields" disabled={operation.pending}>
          {(kind === 'record' || kind === 'correct') && (
            <>
              <AmountInput amount={payment?.amount ?? monthlySubscriptionAmount} />
              <DateInput label={subscriptionPaidAt} name="paidAt" value={payment?.paidAt} />
              <DateInput
                label={subscriptionStart}
                name="startAt"
                value={payment?.startAt ?? renewalStart}
              />
              <DateInput label={subscriptionEnd} name="endAt" value={payment?.endAt} />
              <label>
                {subscriptionBasis}
                <input name="basis" defaultValue={payment?.basis} required maxLength={500} />
              </label>
            </>
          )}
          {kind === 'refund' && (
            <>
              <AmountInput />
              <DateInput label={subscriptionRefundAt} name="at" />
            </>
          )}
          {kind === 'void' && <p>{subscriptionVoidWarning}</p>}
          {(kind === 'correct' || kind === 'void') && (
            <label>
              {subscriptionReason}
              <input name="reason" required maxLength={500} />
            </label>
          )}
        </fieldset>
        <RequestFeedback error={operation.error} saved={operation.saved} reload={reload} />
        <div>
          <button type="submit" disabled={operation.pending}>
            {operation.pending ? savingLabel : label}
          </button>
        </div>
      </form>
    </details>
  )
}

function PaymentHistory({
  path,
  payment,
  reload,
}: {
  path: string
  payment: Payment
  reload: () => void
}) {
  return (
    <article className="panel form-stack">
      <h4>
        {formatRubles(payment.amount)}
        {payment.voidedAt && ' · ' + subscriptionVoided}
      </h4>
      <p>
        <Timestamp value={payment.startAt} /> — <Timestamp value={payment.endAt} />
      </p>
      <p>
        {subscriptionPaidAt} <Timestamp value={payment.paidAt} /> · {payment.basis}
      </p>
      {payment.refunds.length > 0 && (
        <ul>
          {payment.refunds.map((refund, index) => (
            <li key={index}>
              {formatRubles(refund.amount)} · {subscriptionRefundAt} <Timestamp value={refund.at} />
            </li>
          ))}
        </ul>
      )}
      {!payment.voidedAt && (
        <div className="form-stack" key={payment.version}>
          <PaymentForm kind="correct" path={path} payment={payment} reload={reload} />
          {payment.refunds.reduce((sum, refund) => sum + refund.amount, 0) < payment.amount && (
            <PaymentForm kind="refund" path={path} payment={payment} reload={reload} />
          )}
          <PaymentForm kind="void" path={path} payment={payment} reload={reload} />
        </div>
      )}
    </article>
  )
}

export function SubscriptionPanel({ masterId }: { masterId: string }) {
  const path = '/masters/' + masterId + '/subscription'
  const { data, error, reload } = useAdminData<{
    access: Ledger['access']
    payments: Payment[]
    trials: Trial[]
  }>(path)
  const paidUntil =
    data?.access.status === 'subscription_active' ? data.access.paidUntil : undefined
  return (
    <section className="panel form-stack">
      <h2>{subscriptionTitle}</h2>
      <RequestFeedback error={error} reload={reload} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <p>
            <strong>{subscriptionAccessLabels[data.access.status]}</strong>
            {paidUntil && (
              <>
                {' '}
                · {subscriptionThrough} <Timestamp value={paidUntil} />
              </>
            )}
          </p>
          <p className="muted">{subscriptionMoscowTime}</p>
          <PaymentForm kind="record" path={path} reload={reload} renewalStart={paidUntil} />
          <h3>{subscriptionPaymentHistory}</h3>
          {!data.payments.length && <p>{subscriptionNoPayments}</p>}
          {[...data.payments].reverse().map((payment) => (
            <PaymentHistory key={payment.id} path={path} payment={payment} reload={reload} />
          ))}
          {data.trials.length > 0 && (
            <details>
              <summary>{subscriptionTrialHistory}</summary>
              <ul>
                {data.trials.map((trial) => (
                  <li key={trial.assignmentId}>
                    {subscriptionTrialOutcomes[trial.outcome ?? 'reserved']} ·{' '}
                    <Timestamp value={trial.settledAt ?? trial.reservedAt} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div>
            <Link to="/audit">{subscriptionAuditLink}</Link>
          </div>
        </>
      )}
    </section>
  )
}
