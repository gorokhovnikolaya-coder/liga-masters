import { timingSafeEqual } from 'node:crypto'

export function asObject(input: unknown): Record<string, unknown> | undefined {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    return input as Record<string, unknown>
  }
}

export function matchesSecret(header: string | string[] | undefined, secret: string) {
  if (typeof header !== 'string') {
    return false
  }

  const receivedSecret = Buffer.from(header)
  const expectedSecret = Buffer.from(secret)
  return (
    receivedSecret.length === expectedSecret.length &&
    timingSafeEqual(receivedSecret, expectedSecret)
  )
}
