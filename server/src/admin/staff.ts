import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { recordOperation } from '../audit.ts'
import { inTransaction } from '../db.ts'
import { hashToken, newToken } from '../secrets.ts'

export interface StaffCredentials {
  username: string
  password: string
}

export interface StaffAccount {
  id: string
  username: string
  enabled: boolean
}

export const usernamePattern = '^[a-z0-9][a-z0-9_.-]{2,63}$'
export const passwordMinLength = 12
export const passwordMaxLength = 128
export const sessionLifetimeSeconds = 12 * 60 * 60

function derivePassword(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) {
          reject(error)
        } else {
          resolve(key)
        }
      },
    )
  })
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derivePassword(password, salt)).toString('hex')
}

export async function addStaff(client: PoolClient, username: string, passwordHash: string) {
  const { rows } = await client.query<StaffAccount>(
    `INSERT INTO staff (username, password_hash) VALUES ($1, $2)
     ON CONFLICT (username) DO NOTHING RETURNING id, username, enabled`,
    [username, passwordHash],
  )
  return rows[0]
}

export async function createFirstStaff(pool: Pool, credentials: StaffCredentials) {
  const { username, password } = credentials
  if (
    !new RegExp(usernamePattern).test(username) ||
    [...password].length < passwordMinLength ||
    [...password].length > passwordMaxLength
  ) {
    return
  }

  const passwordHash = await hashPassword(password)
  return inTransaction(pool, async (client) => {
    await client.query('LOCK TABLE staff IN SHARE ROW EXCLUSIVE MODE')
    if ((await client.query('SELECT 1 FROM staff LIMIT 1')).rowCount) {
      return
    }

    const account = await addStaff(client, username, passwordHash)
    await recordOperation(client, { staffId: account.id }, 'staff.created', account.id, {
      username,
    })
    return account
  })
}

export async function signInStaff(pool: Pool, { username, password }: StaffCredentials) {
  const result = await pool.query<StaffAccount & { password_hash: string }>(
    'SELECT id, username, enabled, password_hash FROM staff WHERE username = $1',
    [username],
  )
  const account = result.rows[0]
  const [salt, expected] = account?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
  const actual = await derivePassword(password, salt)
  if (!timingSafeEqual(actual, Buffer.from(expected, 'hex')) || !account?.enabled) {
    return
  }

  return inTransaction(pool, async (client) => {
    const current = await client.query<StaffAccount>(
      'SELECT id, username, enabled FROM staff WHERE id = $1 AND enabled FOR SHARE',
      [account.id],
    )
    if (!current.rowCount) {
      return
    }

    const token = newToken()
    await client.query('DELETE FROM staff_sessions WHERE staff_id = $1 AND expires_at <= now()', [
      account.id,
    ])
    await client.query(
      `INSERT INTO staff_sessions (token_hash, staff_id, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))`,
      [hashToken(token), account.id, sessionLifetimeSeconds],
    )
    return { token, account: current.rows[0] }
  })
}

export async function readStaffSession(client: PoolClient, token: string) {
  const { rows } = await client.query<StaffAccount>(
    `SELECT staff.id, staff.username, staff.enabled
     FROM staff_sessions JOIN staff ON staff.id = staff_sessions.staff_id
     WHERE token_hash = $1 AND expires_at > clock_timestamp() AND enabled FOR SHARE OF staff`,
    [hashToken(token)],
  )
  return rows[0]
}

export async function endStaffSession(client: PoolClient, token: string) {
  await client.query('DELETE FROM staff_sessions WHERE token_hash = $1', [hashToken(token)])
}

export async function disableStaff(client: PoolClient, id: string) {
  const { rowCount } = await client.query(
    'UPDATE staff SET enabled = false WHERE id = $1 AND enabled',
    [id],
  )
  if (rowCount) {
    await client.query('DELETE FROM staff_sessions WHERE staff_id = $1', [id])
  }
  return Boolean(rowCount)
}
