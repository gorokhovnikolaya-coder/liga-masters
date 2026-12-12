import type { FormEvent } from 'react'
import { Link } from 'react-router'
import {
  maximumPaymentAmount,
  monthlySubscriptionAmount,
  subscriptionAccessLabels,
} from '../../../../server/src/subscriptions/constants'
import { AdminRequestError } from '../../shared/api/admin-api'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { amountRublesLabel, savingLabel } from '../../shared/constants'
import { formatMoscowTimestamp, formatRubles } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import {
  subscriptionAddPayment,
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
import {
  correctPayment,
  readMasterSubscription,
  recordPayment,
  refundPayment,
  voidPayment,
  type Payment,
} from './subscription-api'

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
      {amountRublesLabel}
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

type PaymentFormProps = { masterId: string; reload: () => void } & (
  | { kind: 'record'; payment?: never; renewalStart?: string }
  | { kind: 'correct' | 'refund' | 'void'; payment: Payment; renewalStart?: never }
)

function PaymentForm({ masterId, reload, kind, payment, renewalStart }: PaymentFormProps) {
  const operation = useAdminAction()
  const label = actionLabels[kind]

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const amount = Math.round(Number(values.get('amount')) * 100)
    const date = (field: string) => new Date((values.get(field) as string) + '+03:00').toISOString()
    const reason = values.get('reason') as string
    if ((kind === 'refund' || kind === 'void') && !window.confirm(label + '?')) {
      return
    }
    void operation.run(async () => {
      try {
        if (kind === 'refund') {
          await refundPayment(masterId, payment.id, {
            version: payment.version,
            amount,
            at: date('at'),
          })
        } else if (kind === 'void') {
          await voidPayment(masterId, payment.id, { version: payment.version, reason })
        } else {
          const fields = {
            amount,
            paidAt: date('paidAt'),
            startAt: date('startAt'),
            endAt: date('endAt'),
            basis: values.get('basis') as string,
          }
          if (kind === 'correct') {
            await correctPayment(masterId, payment.id, {
              ...fields,
              version: payment.version,
              reason,
            })
          } else {
            await recordPayment(masterId, fields)
          }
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
        <fieldset className="form-grid" disabled={operation.pending}>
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
        <RequestFeedback error={operation.error} reload={reload} />
        <div>
          <button
            className={kind === 'void' || kind === 'refund' ? 'destructive' : 'primary'}
            type="submit"
            disabled={operation.pending}
          >
            {operation.pending ? savingLabel : label}
          </button>
        </div>
      </form>
    </details>
  )
}

function PaymentHistory({
  masterId,
  payment,
  reload,
}: {
  masterId: string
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
          <PaymentForm kind="correct" masterId={masterId} payment={payment} reload={reload} />
          {payment.refunds.reduce((sum, refund) => sum + refund.amount, 0) < payment.amount && (
            <PaymentForm kind="refund" masterId={masterId} payment={payment} reload={reload} />
          )}
          <PaymentForm kind="void" masterId={masterId} payment={payment} reload={reload} />
        </div>
      )}
    </article>
  )
}

export function SubscriptionPanel({ masterId }: { masterId: string }) {
  const { data, error, reload } = useAdminData(readMasterSubscription, masterId)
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
          <PaymentForm kind="record" masterId={masterId} reload={reload} renewalStart={paidUntil} />
          <h3>{subscriptionPaymentHistory}</h3>
          {!data.payments.length && <p>{subscriptionNoPayments}</p>}
          {[...data.payments].reverse().map((payment) => (
            <PaymentHistory
              key={payment.id}
              masterId={masterId}
              payment={payment}
              reload={reload}
            />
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
