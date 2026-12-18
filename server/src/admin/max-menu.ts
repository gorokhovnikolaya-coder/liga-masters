import type { PoolClient } from 'pg'
import { recordOperation } from '../audit.ts'
import type { MaxMenu } from '../dialogs/max-menu.ts'

export async function readMaxMenu(client: PoolClient) {
  const { rows } = await client.query<{
    revision: number
    draft: MaxMenu
    history: { version: number; content: MaxMenu; author: string | null; at: string }[]
  }>(`
 SELECT revision, content AS draft, (
 SELECT json_agg(json_build_object('version',v.version,'content',v.content,'author',s.username,'at',v.created_at) ORDER BY v.version DESC)
 FROM max_menu_versions v LEFT JOIN staff s ON s.id=v.staff_id
 ) AS history FROM max_menu_draft`)
  return rows[0]
}

export async function changeMaxMenu(
  client: PoolClient,
  staffId: string,
  revision: number,
  change: { draft: MaxMenu } | { version: number } | undefined,
) {
  const locked = await client.query<{ content: MaxMenu }>(
    'SELECT content FROM max_menu_draft WHERE revision=$1 FOR UPDATE',
    [revision],
  )
  if (!locked.rowCount) {
    return
  }
  const { rows } = await client.query<{ version: number }>(
    'SELECT max(version) AS version FROM max_menu_versions',
  )
  const previousVersion = rows[0].version
  let content = locked.rows[0].content
  let version = previousVersion
  let action = 'max_menu.saved'
  if (change && 'draft' in change) {
    content = change.draft
  } else {
    if (change) {
      const source = await client.query<{ content: MaxMenu }>(
        'SELECT content FROM max_menu_versions WHERE version=$1',
        [change.version],
      )
      if (!source.rowCount) {
        return
      }
      content = source.rows[0].content
    }
    action = change ? 'max_menu.rolled_back' : 'max_menu.published'
    version++
    await client.query(
      'INSERT INTO max_menu_versions (version,content,staff_id) VALUES ($1,$2,$3)',
      [version, content, staffId],
    )
  }
  await client.query('UPDATE max_menu_draft SET revision=revision+1,content=$1', [content])
  await recordOperation(client, { staffId }, action, null, {
    revision: revision + 1,
    previousVersion,
    version,
    sourceVersion: change && 'version' in change ? change.version : undefined,
  })
  return { version }
}
