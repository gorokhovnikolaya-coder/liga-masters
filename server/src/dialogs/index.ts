import type { PoolClient } from 'pg'
import { resolveChannelAccount, type ChannelIdentity } from '../accounts/index.ts'
import { startDialogPrompt, welcomeDialogMessage } from '../constants.ts'
import { enqueueJob } from '../jobs/store.ts'
import { completeEvent, readEvent } from '../messaging/inbox.ts'
import type { ChannelEvent, ChannelMessage } from '../messaging/types.ts'

type DialogState = Record<string, unknown>

export interface ConversationContext extends ChannelIdentity {
  event: ChannelEvent
  state: DialogState
}

export type ConversationHandler = (
  client: PoolClient,
  context: ConversationContext,
) => Promise<ChannelMessage | void>

export async function saveDialogState(
  client: PoolClient,
  context: ConversationContext,
  state: DialogState,
) {
  await client.query(
    'UPDATE dialogs SET state = $1, updated_at = now() WHERE account_id = $2 AND bot_id = $3',
    [state, context.accountId, context.event.route.botId],
  )
}

export const welcomeConversation: ConversationHandler = async (client, context) => {
  if (context.event.action.kind === 'start') {
    await saveDialogState(client, context, { ...context.state, started: true })
    return { text: welcomeDialogMessage }
  }

  return { text: startDialogPrompt }
}

export async function processEvent(
  client: PoolClient,
  inboxId: string,
  handleConversation: ConversationHandler,
) {
  const event = await readEvent(client, inboxId)

  if (!event) {
    return
  }

  const identity = await resolveChannelAccount(client, event.route.channel, event.externalUserId)

  const { rows } = await client.query<{ state: DialogState }>(
    `INSERT INTO dialogs (account_id, bot_id, destination_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (account_id, bot_id) DO UPDATE
     SET destination_id = EXCLUDED.destination_id, updated_at = now()
     RETURNING state`,
    [identity.accountId, event.route.botId, event.route.destinationId],
  )

  const message = await handleConversation(client, { ...identity, state: rows[0].state, event })

  if (message) {
    await enqueueJob(client, { kind: 'deliver_message', payload: { route: event.route, message } })
  }

  await completeEvent(client, inboxId)
}
