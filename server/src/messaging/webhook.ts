import { timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'

export function logWebhookFailure(channel: 'telegram' | 'max') {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (reply.statusCode >= 400) {
      request.log.warn({ reason: 'webhook_failed', channel, statusCode: reply.statusCode })
    }
  }
}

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
