import type { PoolClient } from 'pg'
import { changedFields, recordOperation } from '../audit.ts'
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

export async function redeemInvitation(client: PoolClient, userId: string, token: string) {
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
  const existing = await client.query('SELECT 1 FROM master_profiles WHERE user_id = $1', [userId])
  if (!master || master.linked || existing.rowCount) {
    return false
  }

  const redemption = await client.query(
    `UPDATE master_invitations SET redeemed_at = clock_timestamp()
     WHERE token_hash = $1 AND expires_at > clock_timestamp() AND redeemed_at IS NULL AND revoked_at IS NULL`,
    [tokenHash],
  )
  if (!redemption.rowCount) {
    return false
  }

  await client.query('UPDATE master_profiles SET user_id = $1 WHERE id = $2', [userId, id])
  await recordOperation(client, { userId }, 'invitation.redeemed', id, {})
  return true
}

export async function readActiveMaster(client: PoolClient, userId: string) {
  const { rows } = await client.query<Omit<MasterProfile, 'invitationExpiresAt'>>(
    `SELECT ${profileColumns} FROM master_profiles WHERE user_id = $1 AND status = 'active' FOR UPDATE`,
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
