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
