import { isDeepStrictEqual } from 'node:util'
import type { PoolClient } from 'pg'

export type AuditActor = { staffId: string } | { userId: string }

export async function recordOperation(
  client: PoolClient,
  actor: AuditActor,
  action: string,
  targetId: string | null,
  changes: Record<string, unknown>,
) {
  await client.query(
    `INSERT INTO audit_entries (staff_id, user_id, action, target_id, changes)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      'staffId' in actor ? actor.staffId : null,
      'userId' in actor ? actor.userId : null,
      action,
      targetId,
      changes,
    ],
  )
}

export function changedFields<T extends object>(before: T, after: T) {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => !isDeepStrictEqual(before[key as keyof T], value),
    ),
  )
}
