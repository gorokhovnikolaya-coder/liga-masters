import type { PoolClient } from 'pg'
import { changedFields, recordOperation } from '../audit.ts'
import type { ChannelAdapter } from '../messaging/types.ts'
import type { Schedule, TimeInterval } from '../schedule/index.ts'
import { hashToken, newToken } from '../secrets.ts'

export interface MasterFields {
  name: string
  contact: string
  contactMethod: 'telegram' | 'phone'
  categories: string[]
  specializations: string[]
  zones: string[]
  diagnostic: boolean
  verified: boolean
  status: 'pending' | 'active' | 'paused'
}

export interface MasterProfile extends MasterFields {
  id: string
  linked: boolean
  weekly: Schedule
  exceptions: Schedule
  version: number
  invitationExpiresAt: Date | null
}

export const masterInvitationPrefix = 'invite_'
export const masterMaxLinkPrefix = 'maxlink_'
export const invitationTokenPattern = /^[A-Za-z0-9_-]{43}$/

const profileColumns = `id, user_id IS NOT NULL AS linked, name, contact, contact_method AS "contactMethod",
                        categories, specializations, zones, diagnostic, verified, status, weekly, exceptions, version`
const profileWithInvitation = `${profileColumns},
  (SELECT expires_at FROM master_invitations
   WHERE master_id = master_profiles.id AND redeemed_at IS NULL AND revoked_at IS NULL
     AND expires_at > clock_timestamp()) AS "invitationExpiresAt"`

export async function listMasters(client: PoolClient) {
  return (
    await client.query<MasterProfile>(
      `SELECT ${profileWithInvitation} FROM master_profiles ORDER BY name, id`,
    )
  ).rows
}

export async function readMaster(client: PoolClient, id: string) {
  return (
    await client.query<MasterProfile>(
      `SELECT ${profileWithInvitation} FROM master_profiles WHERE id = $1`,
      [id],
    )
  ).rows[0]
}

function fieldValues(fields: MasterFields) {
  return [
    fields.name,
    fields.contact,
    fields.contactMethod,
    fields.categories,
    fields.specializations,
    fields.zones,
    fields.diagnostic,
    fields.verified,
    fields.status,
  ]
}

export async function createMaster(client: PoolClient, staffId: string, fields: MasterFields) {
  if (fields.status !== 'pending') {
    return
  }

  const { rows } = await client.query<MasterProfile>(
    `INSERT INTO master_profiles (name, contact, contact_method, categories, specializations, zones,
      diagnostic, verified, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${profileColumns}, NULL AS "invitationExpiresAt"`,
    fieldValues(fields),
  )
  const { contact, ...changes } = fields
  await recordOperation(client, { staffId }, 'master.created', rows[0].id, {
    ...changes,
    contactChanged: Boolean(contact),
  })
  return rows[0]
}

export async function updateMaster(
  client: PoolClient,
  staffId: string,
  id: string,
  version: number,
  fields: MasterFields,
) {
  const { rows } = await client.query<MasterProfile>(
    `SELECT ${profileWithInvitation} FROM master_profiles WHERE id = $1 FOR UPDATE`,
    [id],
  )
  const current = rows[0]
  if (!current) {
    return { status: 'missing' } as const
  }
  if (
    current.version !== version ||
    (fields.status === 'active' && (!current.linked || !fields.verified))
  ) {
    return { status: 'conflict' } as const
  }

  const { rows: updated } = await client.query<MasterProfile>(
    `UPDATE master_profiles SET name = $1, contact = $2, contact_method = $3, categories = $4,
      specializations = $5, zones = $6, diagnostic = $7, verified = $8, status = $9, version = version + 1
     WHERE id = $10 RETURNING ${profileWithInvitation}`,
    [...fieldValues(fields), id],
  )
  const { contact, ...changes } = changedFields(current, fields)
  await recordOperation(client, { staffId }, 'master.updated', id, {
    ...changes,
    ...(contact === undefined ? {} : { contactChanged: true }),
  })
  return { status: 'updated', master: updated[0] } as const
}

async function lockMaster(client: PoolClient, id: string) {
  const { rows } = await client.query<{ linked: boolean }>(
    'SELECT user_id IS NOT NULL AS linked FROM master_profiles WHERE id = $1 FOR UPDATE',
    [id],
  )
  return rows[0]
}

async function revokeOpenInvitations(client: PoolClient, id: string) {
  const { rowCount } = await client.query(
    `UPDATE master_invitations SET revoked_at = clock_timestamp()
     WHERE master_id = $1 AND redeemed_at IS NULL AND revoked_at IS NULL`,
    [id],
  )
  return Boolean(rowCount)
}

export async function issueInvitation(
  client: PoolClient,
  staffId: string,
  id: string,
  minutes: number,
) {
  const master = await lockMaster(client, id)
  if (!master) {
    return { status: 'missing' } as const
  }
  if (master.linked) {
    return { status: 'conflict' } as const
  }

  const replaced = await revokeOpenInvitations(client, id)
  const token = masterInvitationPrefix + newToken()
  const { rows } = await client.query<{ expiresAt: Date }>(
    `INSERT INTO master_invitations (token_hash, master_id, expires_at)
     VALUES ($1, $2, clock_timestamp() + make_interval(mins => $3)) RETURNING expires_at AS "expiresAt"`,
    [hashToken(token), id, minutes],
  )
  const { expiresAt } = rows[0]
  await recordOperation(client, { staffId }, 'invitation.issued', id, { replaced, expiresAt })
  return { status: 'issued', token, expiresAt } as const
}

export async function revokeInvitation(client: PoolClient, staffId: string, id: string) {
  if (!(await lockMaster(client, id))) {
    return false
  }
  if (await revokeOpenInvitations(client, id)) {
    await recordOperation(client, { staffId }, 'invitation.revoked', id, {})
  }
  return true
}

async function hasMasterProfile(client: PoolClient, userId: string) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM master_profiles WHERE user_id = $1 OR max_user_id = $1',
    [userId],
  )
  return Boolean(rowCount)
}

export async function redeemInvitation(
  client: PoolClient,
  userId: string,
  token: string,
  channel: string,
) {
  const tokenHash = hashToken(token)
  const invitation = await client.query<{ master_id: string }>(
    'SELECT master_id FROM master_invitations WHERE token_hash = $1',
    [tokenHash],
  )
  const id = invitation.rows[0]?.master_id
  if (!id) {
    return false
  }

  // Сериализуем привязки одного пользователя, даже если у него появятся аккаунты в нескольких каналах.
  await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId])
  const master = await lockMaster(client, id)
  if (!master || master.linked || (await hasMasterProfile(client, userId))) {
    return false
  }

  const redemption = await client.query(
    `UPDATE master_invitations SET redeemed_at = clock_timestamp()
     WHERE token_hash = $1 AND telegram_bot_id IS NULL
       AND expires_at > clock_timestamp() AND redeemed_at IS NULL AND revoked_at IS NULL`,
    [tokenHash],
  )
  if (!redemption.rowCount) {
    return false
  }

  await client.query('UPDATE master_profiles SET user_id = $1, offer_channel = $3 WHERE id = $2', [
    userId,
    id,
    channel,
  ])
  await recordOperation(client, { userId }, 'invitation.redeemed', id, {})
  return true
}

export async function issueMaxLink(client: PoolClient, userId: string, telegramBotId: string) {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM master_profiles
     WHERE user_id = $1 AND status = 'active' AND max_user_id IS NULL FOR UPDATE`,
    [userId],
  )
  const masterId = rows[0]?.id
  if (!masterId) {
    return
  }

  await revokeOpenInvitations(client, masterId)
  const token = masterMaxLinkPrefix + newToken()
  await client.query(
    `INSERT INTO master_invitations (token_hash, master_id, expires_at, telegram_bot_id)
     VALUES ($1, $2, clock_timestamp() + interval '15 minutes', $3)`,
    [hashToken(token), masterId, telegramBotId],
  )
  await recordOperation(client, { userId }, 'master.max_link_issued', masterId, {})
  return token
}

export async function openMaxLink(client: PoolClient, userId: string, token: string) {
  if (await hasMasterProfile(client, userId)) {
    return
  }

  const confirmation = newToken()
  const { rowCount } = await client.query(
    `UPDATE master_invitations SET max_candidate_id = $2, confirmation_hash = $3
     WHERE token_hash = $1 AND telegram_bot_id IS NOT NULL AND max_candidate_id IS NULL
       AND expires_at > clock_timestamp() AND redeemed_at IS NULL AND revoked_at IS NULL`,
    [hashToken(token), userId, hashToken(confirmation)],
  )
  if (rowCount) {
    return confirmation
  }
}

export async function confirmMaxLink(
  client: PoolClient,
  userId: string,
  telegramBotId: string,
  confirmation: string,
) {
  const confirmationHash = hashToken(confirmation)
  const {
    rows: [invitation],
  } = await client.query<{ master_id: string; max_candidate_id: string }>(
    `SELECT i.master_id, i.max_candidate_id FROM master_invitations i
     JOIN master_profiles m ON m.id = i.master_id
     WHERE i.confirmation_hash = $1 AND m.user_id = $2 AND i.telegram_bot_id = $3`,
    [confirmationHash, userId, telegramBotId],
  )
  if (!invitation) {
    return false
  }

  const { master_id: masterId, max_candidate_id: maxUserId } = invitation
  await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [maxUserId])
  const { rowCount } = await client.query(
    `SELECT 1 FROM master_profiles WHERE id = $1 AND user_id = $2 AND status = 'active'
     AND max_user_id IS NULL FOR UPDATE`,
    [masterId, userId],
  )
  if (!rowCount || (await hasMasterProfile(client, maxUserId))) {
    return false
  }

  const redemption = await client.query(
    `UPDATE master_invitations SET redeemed_at = clock_timestamp()
     WHERE confirmation_hash = $1 AND expires_at > clock_timestamp()
       AND redeemed_at IS NULL AND revoked_at IS NULL`,
    [confirmationHash],
  )
  if (!redemption.rowCount) {
    return false
  }

  await client.query(
    `UPDATE master_profiles SET max_user_id = $2, offer_channel = 'telegram', version = version + 1
     WHERE id = $1`,
    [masterId, maxUserId],
  )
  await recordOperation(client, { userId }, 'master.max_linked', masterId, {})
  return true
}

export async function resolveMasterUserId(client: PoolClient, userId: string, channel: string) {
  if (channel !== 'max') {
    return userId
  }

  const { rows } = await client.query<{ user_id: string }>(
    'SELECT user_id FROM master_profiles WHERE max_user_id = $1',
    [userId],
  )
  return rows[0]?.user_id ?? userId
}

export async function readOfferChannels(
  client: PoolClient,
  masterId: string,
  adapters: readonly Pick<ChannelAdapter, 'channel' | 'botId'>[],
) {
  const { rows } = await client.query<{ channel: 'telegram' | 'max'; preferred: boolean }>(
    `SELECT DISTINCT channel, preferred FROM master_channel_routes
     JOIN unnest($2::text[], $3::text[]) AS configured(channel, bot_id) USING (channel, bot_id)
     WHERE master_id = $1 AND channel IN ('telegram', 'max') ORDER BY channel DESC`,
    [masterId, adapters.map(({ channel }) => channel), adapters.map(({ botId }) => botId)],
  )
  return rows
}

export async function saveOfferChannel(
  client: PoolClient,
  userId: string,
  masterId: string,
  channel: 'telegram' | 'max',
) {
  await client.query(
    'UPDATE master_profiles SET offer_channel = $2, version = version + 1 WHERE id = $1',
    [masterId, channel],
  )
  await recordOperation(client, { userId }, 'master.offer_channel', masterId, { channel })
}

export async function readActiveMaster(client: PoolClient, userId: string) {
  const { rows } = await client.query<
    Omit<MasterProfile, 'invitationExpiresAt'> & { maxLinked: boolean }
  >(
    `SELECT ${profileColumns}, max_user_id IS NOT NULL AS "maxLinked"
     FROM master_profiles WHERE user_id = $1 AND status = 'active' FOR UPDATE`,
    [userId],
  )
  return rows[0]
}

export async function saveMasterAvailability(
  client: PoolClient,
  userId: string,
  masterId: string,
  field: 'weekly' | 'exceptions',
  key: string,
  intervals: TimeInterval[] | null,
) {
  if (intervals === null) {
    await client.query(
      `UPDATE master_profiles SET ${field} = ${field} - $2::text, version = version + 1 WHERE id = $1`,
      [masterId, key],
    )
  } else {
    await client.query(
      `UPDATE master_profiles SET ${field} = jsonb_set(${field}, ARRAY[$2::text], $3),
          version = version + 1 WHERE id = $1`,
      [masterId, key, JSON.stringify(intervals)],
    )
  }
  await recordOperation(client, { userId }, 'master.availability', masterId, {
    [field]: { [key]: intervals },
  })
}

export async function saveMasterContact(
  client: PoolClient,
  userId: string,
  masterId: string,
  field: 'name' | 'contact',
  value: string,
) {
  await client.query(
    `UPDATE master_profiles SET ${field} = $2, version = version + 1 WHERE id = $1`,
    [masterId, value],
  )
  const changes = field === 'name' ? { name: value } : { contactChanged: true }
  await recordOperation(client, { userId }, 'master.updated', masterId, changes)
}
