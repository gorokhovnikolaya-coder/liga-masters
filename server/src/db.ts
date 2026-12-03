import pg, { type Pool, type PoolClient } from 'pg'

export function createPool(connectionString: string) {
  return new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 })
}

export async function inTransaction<T>(
  pool: Pool,
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  let discardConnection = false

  try {
    await client.query('BEGIN')
    const result = await action(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discardConnection = true
    }

    throw error
  } finally {
    client.release(discardConnection)
  }
}
