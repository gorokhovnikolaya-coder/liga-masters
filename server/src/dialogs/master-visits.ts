import type { PoolClient } from 'pg'
import type { ChannelMessage } from '../messaging/types.ts'
import { assignmentText as copy, requestText } from '../requests/constants.ts'
import { answerOffer } from '../requests/dispatch.ts'
import { formatVisitTime } from '../requests/messages.ts'
import {
  enqueueVisitCard,
  finishVisit,
  listVisits,
  readVisit,
  visitButton,
  visitsButton,
} from '../requests/visits.ts'
import { requestIdPattern } from './client-menu.ts'
import { saveDialogState, type ConversationContext } from './index.ts'

type Form =
  | { id: string; step: 'decline' | 'no_work' | 'price' }
  | { id: string; step: 'paid'; price: number | null }
  | { id: string; step: 'terms'; price: number | null; paid: boolean | null }

const unavailable = { text: copy.visitUnavailable, buttons: [visitsButton] }

function parsePrice(value: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value)
  if (match) {
    const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
    if (Number.isSafeInteger(cents)) {
      return cents
    }
  }
}

export async function handleMasterVisits(
  client: PoolClient,
  context: ConversationContext,
  userId: string,
  command: string,
  args: string[],
): Promise<{ message?: ChannelMessage } | undefined> {
  const { event, state } = context
  const form = state.visitForm as Form | undefined
  const [operation, id, value] = args
  const text = event.action.kind === 'text' ? event.action.text.trim() : undefined

  async function saveForm(next?: Form) {
    await saveDialogState(client, context, { ...state, draftOpen: false, visitForm: next })
  }

  if (command === '/offer') {
    const message =
      requestIdPattern.test(id ?? '') && (operation === 'a' || operation === 'd')
        ? await answerOffer(client, id, userId, operation === 'a', event.route)
        : { text: copy.offerUnavailable }
    return { message }
  }
  if (command === '/visits') {
    await saveForm()
    const before =
      /^\d{1,19}$/.test(operation ?? '') && BigInt(operation) <= 9_223_372_036_854_775_807n
        ? operation
        : undefined
    const visits = await listVisits(client, userId, before)
    return {
      message: {
        text: visits.length ? copy.visits : copy.noVisits,
        buttons: [
          ...visits
            .slice(0, 8)
            .map((visit) =>
              visitButton(
                requestText.request + visit.number + ' · ' + formatVisitTime(visit.startsAt),
                'o',
                visit.id,
              ),
            ),
          ...(visits.length > 8
            ? [{ label: requestText.nextPage, value: '/visits ' + visits[7].number }]
            : []),
          { label: copy.masterMenu, value: '/master' },
        ],
      },
    }
  }

  if (command === '/visit' && !requestIdPattern.test(id ?? '')) {
    return { message: unavailable }
  }
  const enteringForm = command === '/visit' && ['d', 'n', 'w'].includes(operation)
  const filingForm = form && (command === '/visit' || (text && !text.startsWith('/')))
  if (command !== '/visit' && !filingForm) {
    return
  }
  if (command === '/visit' && operation === 'o') {
    await saveForm()
    return {
      message: (await enqueueVisitCard(client, id, userId, event.route)) ? undefined : unavailable,
    }
  }

  const visitId = command === '/visit' ? id : form?.id
  const visit = visitId ? await readVisit(client, visitId, userId) : undefined
  if (!visit) {
    await saveForm()
    return { message: unavailable }
  }
  const beforeStart = visit.startsAt.getTime() > Date.now()
  if (enteringForm) {
    if ((operation === 'd') !== beforeStart) {
      await saveForm()
      return {
        message: {
          ...unavailable,
          buttons: [visitButton(copy.openVisit, 'o', visit.id), visitsButton],
        },
      }
    }
    const step = operation === 'd' ? 'decline' : operation === 'n' ? 'no_work' : 'price'
    await saveForm({ id, step })
    return { message: formPrompt(id, step) }
  }
  if (!form || visit.id !== form.id || (form.step === 'decline') !== beforeStart) {
    await saveForm()
    return { message: unavailable }
  }

  if (form.step === 'decline' || form.step === 'no_work') {
    if (text && [...text].length <= 500 && !text.startsWith('/') && !text.includes('\0')) {
      const result = await finishVisit(client, userId, form.id, {
        outcome: form.step === 'decline' ? 'declined' : 'no_work',
        reason: text,
      })
      await saveForm()
      return { message: result ? { text: result, buttons: [visitsButton] } : unavailable }
    }
  }
  if (form.step === 'price') {
    const price = operation === 'p' && value === 'u' ? null : text ? parsePrice(text) : undefined
    if (price !== undefined) {
      await saveForm({ id: form.id, step: 'paid', price })
      return { message: formPrompt(form.id, 'paid') }
    }
  }
  if (form.step === 'paid' && operation === 'a' && ['y', 'n', 'u'].includes(value)) {
    await saveForm({
      id: form.id,
      step: 'terms',
      price: form.price,
      paid: value === 'u' ? null : value === 'y',
    })
    return { message: formPrompt(form.id, 'terms') }
  }
  if (form.step === 'terms' && operation === 'c' && ['y', 'n'].includes(value)) {
    const result = await finishVisit(client, userId, form.id, {
      outcome: 'completed',
      details: { price: form.price, paid: form.paid, termsChanged: value === 'y' },
    })
    await saveForm()
    return { message: result ? { text: result, buttons: [visitsButton] } : unavailable }
  }
  return { message: formPrompt(form.id, form.step) }
}

function formPrompt(id: string, step: Form['step']): ChannelMessage {
  const prompts = {
    decline: { text: copy.declineReason },
    no_work: { text: copy.noWorkReason },
    price: { text: copy.pricePrompt, buttons: [visitButton(copy.unknown, 'p', id, 'u')] },
    paid: {
      text: copy.paidPrompt,
      buttons: [
        visitButton(copy.paid, 'a', id, 'y'),
        visitButton(copy.unpaid, 'a', id, 'n'),
        visitButton(copy.unknown, 'a', id, 'u'),
      ],
    },
    terms: {
      text: copy.termsPrompt,
      buttons: [visitButton(copy.changed, 'c', id, 'y'), visitButton(copy.unchanged, 'c', id, 'n')],
    },
  }
  const prompt: ChannelMessage = prompts[step]
  return {
    text: prompt.text,
    buttons: [...(prompt.buttons ?? []), visitButton(copy.openVisit, 'o', id)],
  }
}
