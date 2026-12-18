import { maxMessageLength, maxFirstNameLength } from '../messaging/max-limits.ts'

export interface MaxMenu {
  welcome: string
  newRequest: string
  continueDraft: string
  deleteDraft: string
  myRequests: string
}

export function renderWelcome(template: string, name: string) {
  return template.replaceAll('{name}', () => name)
}

export function fitsMaxWelcome(template: string) {
  return renderWelcome(template, 'x'.repeat(maxFirstNameLength)).length <= maxMessageLength
}
