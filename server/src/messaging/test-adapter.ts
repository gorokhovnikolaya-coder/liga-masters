import type { Pool } from 'pg'
import { receiveEvent } from './inbox.ts'
import type { ChannelAdapter, ChannelEvent, ChannelMessage } from './types.ts'

export function createTestAdapter(pool: Pool, botId = 'test-bot') {
  const channel = 'test'
  const sent: { destinationId: string; message: ChannelMessage }[] = []

  const adapter: ChannelAdapter = {
    channel,
    botId,
    async send(destinationId, message) {
      sent.push({ destinationId, message })
      return { status: 'sent' }
    },
  }

  function receive(event: Omit<ChannelEvent, 'route'> & { destinationId: string }) {
    const { destinationId, ...incoming } = event
    return receiveEvent(pool, { ...incoming, route: { channel, botId, destinationId } })
  }

  return { adapter, receive, sent }
}
