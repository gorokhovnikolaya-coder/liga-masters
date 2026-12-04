import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import type { ChannelMessage } from '../messaging/types.ts'
import { readAvailableStarts } from '../requests/availability.ts'
import { answerRequestChanges, describeRequestChanges } from '../requests/changes.ts'
import { requestStatusLabels, requestText as copy } from '../requests/constants.ts'
import {
  cancelRequest,
  confirmRequestTime,
  listClientRequests,
  readClientRequest,
  type ServiceRequest,
} from '../requests/index.ts'
import { formatRequestEstimate, formatVisitTime } from '../requests/messages.ts'
import { clientMenuButtons, myRequestsButton, requestIdPattern } from './client-menu.ts'
import { saveDialogState, type ConversationContext } from './index.ts'

function requestButton(label: string, operation: string, request: ServiceRequest, time?: number) {
  return {
    label,
    value: ['/r', operation, request.id, request.version, time?.toString(36)]
      .filter((part) => part !== undefined)
      .join(' '),
  }
}

export function requestCard(request: ServiceRequest, notice?: string): ChannelMessage {
  const { status, startsAt, proposedAt, masterName, proposedChange } = request
  const confirmed = status === 'confirmed' || status === 'completed'
  return {
    text: [
      notice,
      copy.request + request.number + ' — ' + requestStatusLabels[status],
      copy.time +
        ': ' +
        (startsAt
          ? formatVisitTime(startsAt) +
            ' (' +
            (confirmed ? copy.confirmedTime : copy.preselected) +
            ')'
          : copy.noTime),
      confirmed && masterName ? copy.master + ': ' + masterName : '',
      formatRequestEstimate(request.estimate),
      ...(proposedChange ? [copy.changesProposed, ...describeRequestChanges(proposedChange)] : []),
      !proposedChange && proposedAt ? copy.proposedTime + ': ' + formatVisitTime(proposedAt) : '',
    ]
      .filter(Boolean)
      .join('\n'),
    buttons: [
      ...(proposedChange
        ? [
            requestButton(copy.confirmChanges, 'y', request),
            requestButton(copy.rejectChanges, 'n', request),
          ]
        : []),
      ...(!proposedChange && status === 'waiting_time'
        ? [requestButton(copy.chooseTime, 't', request)]
        : []),
      ...(!proposedChange && proposedAt && status === 'confirmed'
        ? [requestButton(copy.confirmMove, 'm', request)]
        : []),
      ...(status === 'completed' || status === 'cancelled'
        ? []
        : [requestButton(copy.cancel, 'c', request)]),
      myRequestsButton,
    ],
  }
}

async function requestTimes(
  client: PoolClient,
  request: ServiceRequest,
  after?: number,
  notice?: string,
) {
  const settings = await readPilotSettings(client)
  const slots = await readAvailableStarts(client, settings, request.estimate, request.zone, {
    after,
  })
  return {
    text: [notice, slots.length ? copy.timePrompt : copy.noTimes].filter(Boolean).join('\n'),
    buttons: [
      ...slots.slice(0, 8).map((slot) => requestButton(formatVisitTime(slot), 'p', request, slot)),
      ...(slots.length > 8 ? [requestButton(copy.nextPage, 't', request, slots[7])] : []),
      ...(after !== undefined || !slots.length
        ? [requestButton(copy.chooseTime, 't', request)]
        : []),
      requestButton(copy.backToRequest, 'o', request),
    ],
  }
}

export async function handleClientRequests(
  client: PoolClient,
  context: ConversationContext,
  command: string,
  args: string[],
): Promise<ChannelMessage | undefined> {
  const { state, userId } = context
  if (command !== '/mine' && command !== '/r') {
    return
  }
  if (state.draftOpen === true || state.visitForm) {
    await saveDialogState(client, context, { ...state, draftOpen: false, visitForm: undefined })
  }
  if (command === '/mine') {
    const before =
      /^\d{1,19}$/.test(args[0] ?? '') && BigInt(args[0]) <= 9_223_372_036_854_775_807n
        ? args[0]
        : undefined
    const requests = await listClientRequests(client, userId, before)
    return {
      text: requests.length ? copy.myRequests : copy.emptyList,
      buttons: [
        ...requests
          .slice(0, 8)
          .map((request) =>
            requestButton(
              copy.request + request.number + ' — ' + requestStatusLabels[request.status],
              'o',
              request,
            ),
          ),
        ...(requests.length > 8
          ? [{ label: copy.nextPage, value: '/mine ' + requests[7].number }]
          : []),
        ...clientMenuButtons(context).filter(({ value }) => value !== '/mine'),
      ],
    }
  }

  const [operation, id, revision, value] = args
  const request = requestIdPattern.test(id ?? '')
    ? await readClientRequest(client, userId, id)
    : undefined
  if (!request) {
    return { text: copy.unavailable, buttons: [myRequestsButton] }
  }
  if (String(request.version) !== revision) {
    return requestCard(request)
  }

  if (operation === 'c' && request.status !== 'cancelled' && request.status !== 'completed') {
    return {
      text: copy.cancelPrompt,
      buttons: [
        requestButton(copy.cancelConfirm, 'x', request),
        requestButton(copy.backToRequest, 'o', request),
      ],
    }
  }
  if (operation === 'x') {
    await cancelRequest(client, request, userId)
    return requestCard((await readClientRequest(client, userId, id)) ?? request)
  }
  if ((operation === 'y' || operation === 'n') && request.proposedChange) {
    const updated = await answerRequestChanges(
      client,
      id,
      request.version,
      userId,
      operation === 'y',
    )
    const latest = (await readClientRequest(client, userId, id)) ?? request
    return requestCard(
      latest,
      updated || latest.version !== request.version ? undefined : copy.timeUnavailable,
    )
  }
  if (operation === 'm' && request.status === 'confirmed' && request.proposedAt) {
    const settings = await readPilotSettings(client, true)
    const updated = await confirmRequestTime(
      client,
      request,
      userId,
      settings,
      request.proposedAt.getTime(),
    )
    const latest = (await readClientRequest(client, userId, id)) ?? request
    return requestCard(
      latest,
      updated || latest.version !== request.version ? undefined : copy.timeUnavailable,
    )
  }
  if (request.status === 'waiting_time') {
    const time = /^[a-z0-9]{1,9}$/.test(value ?? '') ? Number.parseInt(value, 36) : undefined
    if (operation === 't') {
      return requestTimes(client, request, time)
    }
    if (operation === 'p' && time !== undefined) {
      return {
        text: copy.time + ': ' + formatVisitTime(time) + ' (' + copy.preselected + ')',
        buttons: [
          requestButton(copy.confirmTime, 's', request, time),
          requestButton(copy.chooseTime, 't', request),
          requestButton(copy.backToRequest, 'o', request),
        ],
      }
    }
    if (operation === 's' && time !== undefined) {
      const settings = await readPilotSettings(client, true)
      const updated = await confirmRequestTime(client, request, userId, settings, time)
      const latest = (await readClientRequest(client, userId, id)) ?? request
      if (updated || latest.version !== request.version) {
        return requestCard(latest)
      }
      return requestTimes(client, latest, undefined, copy.timeUnavailable)
    }
  }
  return requestCard(request)
}
