import { requestText as copy } from '../requests/constants.ts'
import type { ConversationContext } from './index.ts'

export const myRequestsButton = { label: copy.myRequests, value: '/mine' }
export const requestIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function clientMenuButtons(context: ConversationContext) {
  return [
    ...(context.state.clientDraft
      ? [
          { label: copy.continueDraft, value: '/draft resume' },
          { label: copy.deleteDraft, value: '/draft delete' },
        ]
      : [{ label: copy.newRequest, value: '/draft new' }]),
    myRequestsButton,
  ]
}
