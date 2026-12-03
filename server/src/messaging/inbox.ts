import type { Pool, PoolClient } from 'pg'
import { inTransaction } from '../db.ts'
import { enqueueJob } from '../jobs/store.ts'
import type { ChannelEvent } from './types.ts'

export async function receiveEvent(pool: Pool, event: ChannelEvent) {
  return inTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO incoming_events (channel, bot_id, external_event_id, event)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (channel, bot_id, external_event_id) DO NOTHING
       RETURNING id`,
      [event.route.channel, event.route.botId, event.eventId, event],
    )
    if (!rows[0]) {
      return false
    }

    await enqueueJob(client, { kind: 'process_event', payload: { inboxId: rows[0].id } })
    return true
  })
}

export async function readEvent(client: PoolClient, inboxId: string) {
  const { rows } = await client.query<{ event: ChannelEvent | null }>(
    'SELECT event FROM incoming_events WHERE id = $1 FOR UPDATE',
    [inboxId],
  )

  return rows[0]?.event
}

export async function completeEvent(client: PoolClient, inboxId: string) {
  await client.query(
    'UPDATE incoming_events SET event = NULL, processed_at = now() WHERE id = $1',
    [inboxId],
  )
}
