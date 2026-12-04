import { readPilotSettings } from '../admin/settings.ts'
import { startDialogPrompt, welcomeDialogMessage } from '../constants.ts'
import {
  masterInvitationPrefix,
  readActiveMaster,
  redeemInvitation,
  saveMasterAvailability,
  saveMasterContact,
} from '../masters/index.ts'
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
import { saveDialogState, type ConversationHandler } from './index.ts'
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

export const onboardingConversation: ConversationHandler = async (client, context) => {
  const { event, state, userId } = context
  const { action } = event

  if (action.kind === 'start') {
    if (action.payload?.startsWith(masterInvitationPrefix)) {
      await saveDialogState(client, context, {
        ...state,
        started: true,
        draftOpen: false,
        visitForm: undefined,
      })
      const accepted =
        /^[A-Za-z0-9_-]{43}$/.test(action.payload.slice(masterInvitationPrefix.length)) &&
        (await redeemInvitation(client, userId, action.payload))
      return {
        text: accepted ? invitationAccepted : invitationRejected,
        buttons: [clientButton, masterButton],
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
    const master = await readActiveMaster(client, userId)
    return {
      text: welcomeDialogMessage,
      buttons: [...clientMenuButtons(context), ...(master ? [masterButton] : [])],
    }
  }

  const [command, ...args] = (action.kind === 'text' ? action.text : action.value)
    .trim()
    .split(/\s+/)
  if (command === '/client') {
    await saveDialogState(client, context, {
      ...state,
      started: true,
      draftOpen: false,
      visitForm: undefined,
    })
    const master = await readActiveMaster(client, userId)
    return {
      text: welcomeDialogMessage,
      buttons: [...clientMenuButtons(context), ...(master ? [masterButton] : [])],
    }
  }

  const visit = await handleMasterVisits(client, context, command, args)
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

  if (
    ![
      '/master',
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

  const master = await readActiveMaster(client, userId)
  if (!master) {
    return { text: masterUnavailable, buttons: [clientButton] }
  }

  if (command === '/master') {
    if (state.draftOpen === true || state.visitForm) {
      await saveDialogState(client, context, { ...state, draftOpen: false, visitForm: undefined })
    }
    return { text: masterMenuTitle, buttons: masterButtons }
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
    await saveMasterContact(client, userId, master.id, field, value)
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
    userId,
    master.id,
    weekday ? 'weekly' : 'exceptions',
    key,
    intervals,
  )
  return { text: masterSaved, buttons: masterButtons }
}
