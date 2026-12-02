import type { PoolClient } from 'pg'

export interface ChannelIdentity {
  accountId: string
  userId: string
}

export async function resolveChannelAccount(client: PoolClient, channel: string, externalUserId: string) {
  // У новой внешней записи ещё нет строки для блокировки.
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array($1::text, $2::text)::text, 0))',
    [channel, externalUserId],
  )

  const existing = await client.query<ChannelIdentity>(
    `SELECT id AS "accountId", user_id AS "userId" FROM channel_accounts
     WHERE channel = $1 AND external_user_id = $2 FOR UPDATE`,
    [channel, externalUserId],
  )
  if (existing.rows[0]) return existing.rows[0]

  const user = await client.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')
  const account = await client.query<ChannelIdentity>(
    `INSERT INTO channel_accounts (user_id, channel, external_user_id)
     VALUES ($1, $2, $3) RETURNING id AS "accountId", user_id AS "userId"`,
    [user.rows[0].id, channel, externalUserId],
  )
  return account.rows[0]
}
