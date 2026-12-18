import { requestText as copy } from '../requests/constants.ts'
import type { ConversationContext } from './index.ts'

export const myRequestsButton = { label: copy.myRequests, value: '/mine' }
export const requestIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function newRequestsPaused(context: ConversationContext) {
  return context.event.route.channel === 'max' && process.env.MAX_NEW_REQUESTS_PAUSED === 'true'
}

export function clientMenuButtons(context: ConversationContext) {
  const labels = context.state.maxMenu ?? copy
  const buttons = []
  if (!newRequestsPaused(context)) {
    buttons.push(
      context.state.clientDraft
        ? { label: labels.continueDraft, value: '/draft resume' }
        : { label: labels.newRequest, value: '/draft new' },
    )
  }
  if (context.state.clientDraft) {
    buttons.push({ label: labels.deleteDraft, value: '/draft delete' })
  }
  return [...buttons, { ...myRequestsButton, label: labels.myRequests }]
}
