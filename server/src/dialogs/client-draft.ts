import { randomBytes, randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import type { ChannelMessage } from '../messaging/types.ts'
import {
  calculateEstimate,
  readPublishedPrice,
  type Estimate,
  type EstimateSelection,
} from '../price/index.ts'
import { readAvailableStarts } from '../requests/availability.ts'
import { requestText as copy } from '../requests/constants.ts'
import { readClientRequest, submitRequest } from '../requests/index.ts'
import { formatRequestEstimate, formatVisitTime } from '../requests/messages.ts'
import { saveDialogState, type ConversationContext } from './index.ts'
import {
  clientMenuButtons,
  myRequestsButton,
  newRequestsPaused,
  requestIdPattern,
} from './client-menu.ts'
import { requestCard } from './client-requests.ts'

type Button = NonNullable<ChannelMessage['buttons']>[number]
type Step =
  | 'catalog'
  | 'quantity'
  | 'description'
  | 'category'
  | 'diagnostic'
  | 'zone'
  | 'address'
  | 'phone'
  | 'access'
  | 'time'
  | 'review'

interface ClientDraft {
  id: string
  token?: string
  step: Step
  options?: { action: string; value?: string }[]
  page?: number
  after?: number
  workId?: string
  selection: EstimateSelection
  estimate?: Estimate
  description?: string
  zone?: string
  address?: string
  phone?: string
  accessNotes?: string
  startsAt?: number | null
}

export async function handleClientDraft(
  client: PoolClient,
  context: ConversationContext,
  command: string,
  args: string[],
) {
  const { state, event, userId } = context
  const stored = state.clientDraft as ClientDraft | undefined
  const [token, option, requestId] = args
  const fromButton = command === '/d'
  const fromText =
    event.action.kind === 'text' && !command.startsWith('/') && state.draftOpen === true
  if (!(command === '/draft' || fromButton || (fromText && stored))) {
    return
  }

  if (fromButton && option === 'send' && requestIdPattern.test(requestId ?? '')) {
    const submitted = await readClientRequest(client, userId, requestId)
    if (submitted) {
      return requestCard(submitted)
    }
  }

  if (command === '/draft' && token === 'delete' && stored) {
    await saveDialogState(client, context, { ...state, clientDraft: undefined, draftOpen: false })
    return {
      text: copy.deleted,
      buttons: clientMenuButtons({ ...context, state: { ...state, clientDraft: undefined } }),
    }
  }
  if (newRequestsPaused(context)) {
    return { text: copy.newRequestsPaused, buttons: clientMenuButtons(context) }
  }
  const draft: ClientDraft | undefined =
    stored ??
    (command === '/draft' && token === 'new'
      ? { id: randomUUID(), step: 'catalog', selection: { kind: 'works', works: [] } }
      : undefined)
  if (!draft) {
    return { text: copy.unavailable, buttons: clientMenuButtons(context) }
  }

  // Кнопки привязаны к последнему показанному шагу. Номер заявки выдаётся и по старой кнопке отправки.
  const current = fromButton && token === draft.token && state.draftOpen === true
  const selected =
    current && /^\d+$/.test(option ?? '') ? draft.options?.[Number(option)] : undefined
  const send = current && option === 'send' && requestId === draft.id && draft.step === 'review'
  const action = send ? 'send' : selected?.action
  const arg = selected?.value ?? ''
  const settings = await readPilotSettings(client, send)
  const price = await readPublishedPrice(client)
  let notice: string | undefined
  const move = (step: Step) => {
    draft.step = step
    draft.page = undefined
    draft.after = undefined
  }

  if (action) {
    switch (action) {
      case 'catalog':
        move('catalog')
        break
      case 'page':
        draft.page = Math.max(0, Number(arg) || 0)
        break
      case 'work': {
        const position = price?.positions.find(({ id }) => id === arg)
        if (!position) {
          notice = copy.priceUnavailable
          break
        }
        if (draft.selection.kind !== 'works') {
          draft.selection = { kind: 'works', works: [] }
        }
        draft.estimate = undefined
        const works = draft.selection.works
        const selected = works.findIndex(({ id }) => id === arg)
        if (selected !== -1) {
          works.splice(selected, 1)
        } else if (position.calculation === 'fixed') {
          works.push({ id: arg })
        } else {
          draft.workId = arg
          move('quantity')
        }
        break
      }
      case 'other':
        move('description')
        break
      case 'category':
        if (price?.catalogs.categories.some(({ code }) => code === arg)) {
          draft.selection = { kind: 'diagnostic', category: arg }
          draft.estimate = undefined
          move('diagnostic')
        }
        break
      case 'estimate': {
        const estimate = calculateEstimate(price, draft.selection)
        if (!estimate || (estimate.kind === 'diagnostic' && !draft.description)) {
          notice = copy.priceUnavailable
          break
        }
        draft.estimate = estimate
        if (estimate.kind === 'works') {
          draft.description = undefined
        }
        move(
          !draft.zone
            ? 'zone'
            : !draft.address
              ? 'address'
              : draft.startsAt === undefined
                ? 'time'
                : 'review',
        )
        break
      }
      case 'zone':
        move('zone')
        break
      case 'area':
        if (settings.zones.some(({ code }) => code === arg)) {
          if (draft.zone !== arg) {
            draft.address = undefined
          }
          draft.zone = arg
          move('address')
        }
        break
      case 'outside':
        notice = copy.noZone
        break
      case 'address':
      case 'phone':
      case 'access':
      case 'time':
      case 'review':
        move(action)
        break
      case 'skip':
        if (draft.step === 'phone') {
          draft.phone = undefined
        } else if (draft.step === 'access') {
          draft.accessNotes = undefined
        }
        move('review')
        break
      case 'more':
        draft.after = Number(arg)
        break
      case 'slot':
        draft.startsAt = Number(arg)
        move('review')
        break
      case 'no-time':
        draft.startsAt = null
        move('review')
        break
      case 'send': {
        if (draft.startsAt === undefined || !draft.estimate || !draft.zone || !draft.address) {
          notice = copy.incomplete
          break
        }
        const submitted = await submitRequest(
          client,
          userId,
          draft.id,
          event.route,
          state.source as string | undefined,
          {
            ...draft,
            estimate: draft.estimate,
            zone: draft.zone,
            address: draft.address,
            startsAt: draft.startsAt ?? undefined,
          },
          settings,
          price,
        )
        switch (submitted.status) {
          case 'submitted':
            if (submitted.request) {
              await saveDialogState(client, context, {
                ...state,
                clientDraft: undefined,
                draftOpen: false,
              })
              return requestCard(submitted.request)
            }
            break
          case 'changed':
            draft.estimate = submitted.estimate
            notice = copy.priceChanged
            break
          case 'unavailable':
            notice = copy.priceUnavailable
            draft.estimate = undefined
            if (draft.selection.kind === 'works') {
              draft.selection.works = draft.selection.works.filter(({ id }) =>
                price?.positions.some((position) => position.id === id),
              )
              move('catalog')
            } else {
              move('category')
            }
            break
          case 'zone_unavailable':
            draft.zone = undefined
            draft.address = undefined
            draft.startsAt = undefined
            move('zone')
            break
          case 'time_unavailable':
            draft.startsAt = undefined
            notice = copy.timeUnavailable
            move('time')
            break
          case 'incomplete':
            notice = copy.incomplete
            move('catalog')
            break
        }
        break
      }
    }
  }

  if (fromText && event.action.kind === 'text') {
    const value = event.action.text.trim()
    if (draft.step === 'quantity' && draft.workId && draft.selection.kind === 'works') {
      const quantity = Number(value)
      const works = [...draft.selection.works, { id: draft.workId, quantity }]
      if (/^\d+$/.test(value) && calculateEstimate(price, { kind: 'works', works })) {
        draft.selection.works = works
        draft.workId = undefined
        move('catalog')
      } else {
        notice = copy.invalidText
      }
    } else if (['address', 'description', 'phone', 'access'].includes(draft.step)) {
      // Длины ограничены, чтобы детали заявки помещались в сообщение мессенджера.
      const maximum = draft.step === 'phone' ? 50 : 400
      if (!value || value.length > maximum || value.includes('\0')) {
        notice = copy.invalidText
      } else if (draft.step === 'description') {
        draft.description = value
        draft.estimate = undefined
        move('category')
      } else if (draft.step === 'address') {
        draft.address = value
        move(draft.startsAt === undefined ? 'time' : 'review')
      } else {
        if (draft.step === 'phone') {
          draft.phone = value
        } else {
          draft.accessNotes = value
        }
        move('review')
      }
    }
  }

  if (
    draft.step === 'review' &&
    (!draft.estimate || !draft.zone || !draft.address || draft.startsAt === undefined)
  ) {
    move(!draft.estimate ? 'catalog' : !draft.zone ? 'zone' : !draft.address ? 'address' : 'time')
  }
  if (
    draft.step === 'review' &&
    typeof draft.startsAt === 'number' &&
    draft.estimate &&
    draft.zone
  ) {
    const slots = await readAvailableStarts(client, settings, draft.estimate, draft.zone, {
      at: draft.startsAt,
    })
    if (!slots.length) {
      draft.startsAt = undefined
      notice = [notice, copy.timeUnavailable].filter(Boolean).join('\n')
      move('time')
    }
  }

  const message = await renderClientDraft(client, draft, settings, price)
  await saveDialogState(client, context, {
    ...state,
    clientDraft: draft,
    draftOpen: true,
    visitForm: undefined,
  })
  return { ...message, text: [notice, message.text].filter(Boolean).join('\n\n') }
}

async function renderClientDraft(
  client: PoolClient,
  draft: ClientDraft,
  settings: Awaited<ReturnType<typeof readPilotSettings>>,
  price: Awaited<ReturnType<typeof readPublishedPrice>>,
): Promise<ChannelMessage> {
  const token = randomBytes(8).toString('base64url')
  const options: NonNullable<ClientDraft['options']> = []
  const button = (label: string, operation: string, value?: string | number): Button => {
    const index =
      options.push({ action: operation, value: value === undefined ? undefined : String(value) }) -
      1
    return { label, value: ['/d', token, index].join(' ') }
  }
  const pagedButtons = (items: { label: string; value: string }[], operation: string) => {
    const page = Math.min(draft.page ?? 0, Math.max(0, Math.ceil(items.length / 8) - 1))
    draft.page = page
    return [
      ...items
        .slice(page * 8, page * 8 + 8)
        .map(({ label, value }) => button(label, operation, value)),
      ...(page ? [button(copy.previousPage, 'page', page - 1)] : []),
      ...((page + 1) * 8 < items.length ? [button(copy.nextPage, 'page', page + 1)] : []),
    ]
  }
  const estimateText = draft.estimate ? formatRequestEstimate(draft.estimate) : ''
  const back =
    draft.estimate && draft.zone && draft.address && draft.startsAt !== undefined
      ? [button(copy.draftSummary, 'review')]
      : []
  let text: string
  let buttons: Button[] = []
  switch (draft.step) {
    case 'catalog': {
      const works = draft.selection.kind === 'works' ? draft.selection.works : []
      const positions = price?.positions ?? []
      const picked = positions.flatMap(({ id, name }) => {
        const work = works.find((selected) => selected.id === id)
        return work ? [name + ' × ' + (work.quantity ?? 1)] : []
      })
      text = [copy.catalog, picked.join(', ').slice(0, 1000)].filter(Boolean).join('\n')
      buttons = [
        ...pagedButtons(
          positions.map(({ id, name }) => ({
            label: (works.some((work) => work.id === id) ? '✓ ' : '') + name,
            value: id,
          })),
          'work',
        ),
        ...(works.length ? [button(copy.next, 'estimate')] : []),
        button(copy.other, 'other'),
        ...back,
      ]
      break
    }
    case 'quantity': {
      const position = price?.positions.find(({ id }) => id === draft.workId)
      text = position
        ? copy.quantity + ' — ' + position.name + ' (' + position.unit + ').'
        : copy.priceUnavailable
      buttons = [button(copy.editWorks, 'catalog'), ...back]
      break
    }
    case 'description':
      text = copy.descriptionPrompt
      buttons = [button(copy.editWorks, 'catalog'), ...back]
      break
    case 'category':
      text = copy.diagnosticCategory
      buttons = [
        ...pagedButtons(
          (price?.catalogs.categories ?? []).map(({ name, code }) => ({
            label: name,
            value: code,
          })),
          'category',
        ),
        button(copy.editWorks, 'catalog'),
      ]
      break
    case 'diagnostic': {
      const estimate = calculateEstimate(price, draft.selection)
      text = estimate ? formatRequestEstimate(estimate) : copy.priceUnavailable
      buttons = [
        ...(estimate ? [button(copy.diagnosticConfirm, 'estimate')] : []),
        button(copy.other, 'other'),
        button(copy.editWorks, 'catalog'),
      ]
      break
    }
    case 'zone':
      text = [estimateText, settings.zones.length ? copy.zonePrompt : copy.noZone]
        .filter(Boolean)
        .join('\n\n')
      buttons = [
        ...pagedButtons(
          settings.zones.map(({ code, name }) => ({ label: name, value: code })),
          'area',
        ),
        ...(settings.zones.length ? [button(copy.outside, 'outside')] : []),
        button(copy.editWorks, 'catalog'),
        ...back,
      ]
      break
    case 'address':
      text = copy.addressPrompt
      buttons = [button(copy.editZone, 'zone'), ...back]
      break
    case 'phone':
    case 'access':
      text = draft.step === 'phone' ? copy.phonePrompt : copy.accessPrompt
      buttons = [button(copy.skip, 'skip'), ...back]
      break
    case 'time': {
      const slots =
        draft.estimate && draft.zone && draft.address
          ? await readAvailableStarts(client, settings, draft.estimate, draft.zone, {
              after: draft.after,
            })
          : []
      text = slots.length ? copy.timePrompt : copy.noTimes
      buttons = slots.slice(0, 8).map((slot) => button(formatVisitTime(slot), 'slot', slot))
      if (slots.length > 8) {
        buttons.push(button(copy.nextPage, 'more', slots[7]))
      }
      if (draft.after !== undefined) {
        buttons.push(button(copy.previousPage, 'time'))
      }
      if (!slots.length && draft.after === undefined) {
        buttons.push(button(copy.withoutTime, 'no-time'))
      }
      buttons.push(...back)
      break
    }
    case 'review': {
      const zone = settings.zones.find(({ code }) => code === draft.zone)
      text = [
        copy.draft,
        draft.description && copy.description + ': ' + draft.description,
        estimateText,
        copy.zone + ': ' + (zone?.name ?? draft.zone),
        copy.address + ': ' + draft.address,
        draft.phone && copy.phone + ': ' + draft.phone,
        draft.accessNotes && copy.access + ': ' + draft.accessNotes,
        copy.time +
          ': ' +
          (typeof draft.startsAt !== 'number'
            ? copy.noTime
            : formatVisitTime(draft.startsAt) + ' (' + copy.preselected + ')'),
      ]
        .filter(Boolean)
        .join('\n')
      buttons = [
        { label: copy.submit, value: ['/d', token, 'send', draft.id].join(' ') },
        button(copy.editWorks, 'catalog'),
        button(copy.editZone, 'zone'),
        button(copy.editAddress, 'address'),
        button(copy.chooseTime, 'time'),
        button(copy.phone, 'phone'),
        button(copy.access, 'access'),
      ]
      break
    }
  }

  draft.token = token
  draft.options = options
  return { text, buttons: [...buttons, myRequestsButton] }
}
