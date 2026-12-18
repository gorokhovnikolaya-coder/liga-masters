import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import { renderWelcome, type MaxMenu } from './max-menu.ts'
import { startDialogPrompt, welcomeDialogMessage } from '../constants.ts'
import {
  confirmMaxLink,
  invitationTokenPattern,
  issueMaxLink,
  masterInvitationPrefix,
  masterMaxLinkPrefix,
  openMaxLink,
  readActiveMaster,
  readOfferChannels,
  redeemInvitation,
  resolveMasterUserId,
  saveMasterAvailability,
  saveMasterContact,
  saveOfferChannel,
} from '../masters/index.ts'
import type { ChannelAdapter } from '../messaging/types.ts'
import { visitsButton } from '../requests/visits.ts'
import { formatIntervals, isCalendarDate, isWeekday, parseIntervals } from '../schedule/index.ts'
import { subscriptionAccessLabels } from '../subscriptions/constants.ts'
import { formatSubscriptionTime, readMasterAccess } from '../subscriptions/index.ts'
import {
  clientMenuLabel,
  dayOff,
  invitationAccepted,
  invitationRejected,
  masterMenuLabel,
  masterMenuTitle,
  masterProfileFormat,
  masterProfileHelp,
  masterSaved,
  masterScheduleFormat,
  masterScheduleHelp,
  masterUnavailable,
  maxGuestName,
  maxLinkAccepted,
  maxLinkButton,
  maxLinkConfirmation,
  maxLinkInstructions,
  maxLinkUnavailable,
  offerChannelButton,
  offerChannelLabels,
  offerChannelPrompt,
  offerChannelUnavailable,
  profileHelpLabel,
  scheduleLabel,
  subscriptionLabel,
  subscriptionPaidUntil,
  subscriptionRenewalHelp,
  weekdayLabels,
  weekdayScheduleApplies,
} from './constants.ts'
import { handleClientDraft } from './client-draft.ts'
import { clientMenuButtons } from './client-menu.ts'
import { handleClientRequests } from './client-requests.ts'
import { saveDialogState, type ConversationContext } from './index.ts'
import { handleMasterVisits } from './master-visits.ts'

const clientButton = { label: clientMenuLabel, value: '/client' }
const masterButton = { label: masterMenuLabel, value: '/master' }
const masterButtons = [
  visitsButton,
  { label: scheduleLabel, value: '/schedule' },
  { label: subscriptionLabel, value: '/subscription' },
  { label: profileHelpLabel, value: '/profile' },
  clientButton,
]

export async function handleOnboarding(
  client: PoolClient,
  context: ConversationContext,
  adapters: readonly ChannelAdapter[],
) {
  const { event, state, userId } = context
  const { action, route } = event
  const masterUserId = await resolveMasterUserId(client, userId, route.channel)

  if (action.kind === 'start') {
    if (
      route.channel === 'max' &&
      action.payload?.startsWith(masterMaxLinkPrefix) &&
      invitationTokenPattern.test(action.payload.slice(masterMaxLinkPrefix.length))
    ) {
      const confirmation = await openMaxLink(client, userId, action.payload)
      return {
        text: confirmation
          ? maxLinkConfirmation + '\n/max-confirm ' + confirmation
          : maxLinkUnavailable,
        buttons: [clientButton],
      }
    }
    if (action.payload?.startsWith(masterInvitationPrefix)) {
      await saveDialogState(client, context, {
        ...state,
        started: true,
        draftOpen: false,
        visitForm: undefined,
      })
      const accepted =
        invitationTokenPattern.test(action.payload.slice(masterInvitationPrefix.length)) &&
        (await redeemInvitation(client, userId, action.payload, route.channel))
      return {
        text: accepted ? invitationAccepted : invitationRejected,
        buttons: [clientButton, masterButton],
      }
    }

    if (route.channel === 'max') {
      const { rows } = await client.query<{ content: MaxMenu }>(
        'SELECT content FROM max_menu_versions ORDER BY version DESC LIMIT 1',
      )
      const menu = rows[0].content
      state.maxMenu = {
        ...menu,
        welcome: renderWelcome(menu.welcome, event.firstName || maxGuestName),
      }
    }
    const settings = action.payload ? await readPilotSettings(client) : undefined
    const source = settings?.sources.find(({ code }) => code === action.payload)?.code
    await saveDialogState(client, context, {
      ...state,
      started: true,
      draftOpen: false,
      visitForm: undefined,
      ...(source ? { source } : {}),
    })
    const master = await readActiveMaster(client, masterUserId)
    return {
      text: state.maxMenu?.welcome ?? welcomeDialogMessage,
      buttons: [...clientMenuButtons(context), ...(master ? [masterButton] : [])],
    }
  }

  const [command, ...args] = (action.kind === 'text' ? action.text : action.value)
    .trim()
    .split(/\s+/)
  if (command === '/max-confirm') {
    const [confirmation] = args
    const accepted =
      route.channel === 'telegram' &&
      invitationTokenPattern.test(confirmation ?? '') &&
      (await confirmMaxLink(client, userId, route.botId, confirmation))
    return { text: accepted ? maxLinkAccepted : maxLinkUnavailable, buttons: [masterButton] }
  }

  if (command === '/client') {
    await saveDialogState(client, context, {
      ...state,
      started: true,
      draftOpen: false,
      visitForm: undefined,
    })
    const master = await readActiveMaster(client, masterUserId)
    return {
      text: state.maxMenu?.welcome ?? welcomeDialogMessage,
      buttons: [...clientMenuButtons(context), ...(master ? [masterButton] : [])],
    }
  }

  const visit = await handleMasterVisits(client, context, masterUserId, command, args)
  if (visit) {
    return visit.message
  }

  const request = await handleClientRequests(client, context, command, args)
  if (request) {
    return request
  }
  const draft = await handleClientDraft(client, context, command, args)
  if (draft) {
    return draft
  }

  const username = process.env.MAX_BOT_USERNAME
  const canIssueMaxLink =
    route.channel === 'telegram' &&
    Boolean(username && /^[A-Za-z0-9_]+$/.test(username)) &&
    adapters.some(({ channel }) => channel === 'max')
  if (command === '/max-link') {
    const token = canIssueMaxLink && (await issueMaxLink(client, userId, route.botId))
    return {
      text: token
        ? maxLinkInstructions + '\nhttps://max.ru/' + username + '?start=' + token
        : maxLinkUnavailable,
      buttons: [masterButton],
    }
  }

  if (
    ![
      '/master',
      '/offer-channel',
      '/schedule',
      '/week',
      '/date',
      '/profile',
      '/name',
      '/contact',
      '/subscription',
    ].includes(command)
  ) {
    return { text: startDialogPrompt }
  }

  const master = await readActiveMaster(client, masterUserId)
  if (!master) {
    return { text: masterUnavailable, buttons: [clientButton] }
  }

  if (command === '/offer-channel') {
    const channels = await readOfferChannels(client, master.id, adapters)
    const selected = channels.find(({ channel }) => channel === args[0])
    if (selected && !selected.preferred) {
      await saveOfferChannel(client, masterUserId, master.id, selected.channel)
    }
    const current = selected ?? channels.find(({ preferred }) => preferred)
    return {
      text: current
        ? offerChannelPrompt + ' ' + offerChannelLabels[current.channel]
        : offerChannelUnavailable,
      buttons: [
        ...channels
          .filter(({ channel }) => channel !== current?.channel)
          .map(({ channel }) => ({
            label: offerChannelLabels[channel],
            value: '/offer-channel ' + channel,
          })),
        masterButton,
      ],
    }
  }

  if (command === '/master') {
    if (state.draftOpen === true || state.visitForm) {
      await saveDialogState(client, context, { ...state, draftOpen: false, visitForm: undefined })
    }
    return {
      text: masterMenuTitle,
      buttons: [
        ...masterButtons,
        ...(canIssueMaxLink && !master.maxLinked ? [maxLinkButton] : []),
        ...(master.maxLinked ? [offerChannelButton] : []),
      ],
    }
  }
  if (command === '/subscription') {
    const access = await readMasterAccess(client, master.id)
    const details = [subscriptionAccessLabels[access.status]]
    if (access.status === 'subscription_active') {
      details.push(subscriptionPaidUntil + ' ' + formatSubscriptionTime(access.paidUntil))
    }
    details.push(subscriptionRenewalHelp)
    return { text: details.join('\n'), buttons: masterButtons }
  }
  if (command === '/profile') {
    return { text: masterProfileHelp, buttons: masterButtons }
  }
  if (command === '/name' || command === '/contact') {
    const value = args.join(' ')
    if (!value || [...value].length > 120 || value.includes('\0')) {
      return { text: masterProfileFormat, buttons: masterButtons }
    }

    const field = command === '/name' ? 'name' : 'contact'
    await saveMasterContact(client, masterUserId, master.id, field, value)
    return { text: masterSaved, buttons: masterButtons }
  }

  if (command === '/schedule') {
    const week = weekdayLabels.map(
      (label, index) =>
        label + ' — ' + (formatIntervals(master.weekly[String(index + 1)] ?? []) || dayOff),
    )
    return { text: week.join('\n') + '\n\n' + masterScheduleHelp, buttons: masterButtons }
  }

  const [key, ...intervalArgs] = args
  const weekday = command === '/week'
  if (!(weekday ? isWeekday(key ?? '') : isCalendarDate(key ?? ''))) {
    return { text: masterScheduleFormat, buttons: masterButtons }
  }

  const value = intervalArgs.join(' ')
  if (!weekday && !value) {
    const intervals = master.exceptions[key]
    return {
      text: intervals ? formatIntervals(intervals) || dayOff : weekdayScheduleApplies,
      buttons: masterButtons,
    }
  }

  const intervals = !weekday && value === 'reset' ? null : parseIntervals(value)
  if (intervals === undefined) {
    return { text: masterScheduleFormat, buttons: masterButtons }
  }

  await saveMasterAvailability(
    client,
    masterUserId,
    master.id,
    weekday ? 'weekly' : 'exceptions',
    key,
    intervals,
  )
  return { text: masterSaved, buttons: masterButtons }
}
