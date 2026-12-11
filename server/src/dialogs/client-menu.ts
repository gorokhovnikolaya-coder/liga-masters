import { requestText as copy } from '../requests/constants.ts'
import type { ConversationContext } from './index.ts'

export const myRequestsButton = { label: copy.myRequests, value: '/mine' }
export const requestIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function newRequestsPaused(context: ConversationContext) {
  return context.event.route.channel === 'max' && process.env.MAX_NEW_REQUESTS_PAUSED === 'true'
}

export function clientMenuButtons(context: ConversationContext) {
  const buttons = []
  if (!newRequestsPaused(context)) {
    buttons.push(
      context.state.clientDraft
        ? { label: copy.continueDraft, value: '/draft resume' }
        : { label: copy.newRequest, value: '/draft new' },
    )
  }
  if (context.state.clientDraft) {
    buttons.push({ label: copy.deleteDraft, value: '/draft delete' })
  }
  return [...buttons, myRequestsButton]
}
