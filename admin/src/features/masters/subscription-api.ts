import type {
  PaymentFields,
  readSubscription,
  RefundFields,
} from '../../../../server/src/subscriptions/index'
import { adminRequest } from '../../shared/api/admin-api'
import type { Wire } from '../../shared/api/wire'

type Ledger = Wire<NonNullable<Awaited<ReturnType<typeof readSubscription>>>>
export type Payment = Ledger['payments'][number]

function subscriptionPath(id: string) {
  return '/masters/' + id + '/subscription'
}

function paymentPath(masterId: string, paymentId: string) {
  return subscriptionPath(masterId) + '/' + paymentId
}

export function readMasterSubscription(signal: AbortSignal, id: string) {
  return adminRequest<Ledger>(subscriptionPath(id), { signal })
}

export function recordPayment(masterId: string, fields: PaymentFields) {
  return adminRequest(subscriptionPath(masterId), { method: 'POST', body: fields })
}

export function correctPayment(
  masterId: string,
  paymentId: string,
  fields: PaymentFields & { version: number; reason: string },
) {
  return adminRequest(paymentPath(masterId, paymentId), { method: 'PUT', body: fields })
}

export function refundPayment(masterId: string, paymentId: string, fields: RefundFields) {
  return adminRequest(paymentPath(masterId, paymentId) + '/refunds', {
    method: 'POST',
    body: fields,
  })
}

export function voidPayment(
  masterId: string,
  paymentId: string,
  fields: { version: number; reason: string },
) {
  return adminRequest(paymentPath(masterId, paymentId) + '/void', {
    method: 'POST',
    body: fields,
  })
}
