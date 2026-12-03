import { runner } from 'node-pg-migrate'

export async function migrateDatabase(
  databaseUrl: string,
  schema = 'public',
  direction: 'up' | 'down' = 'up',
) {
  return runner({
    databaseUrl,
    dir: 'server/migrations',
    direction,
    schema,
    createSchema: schema !== 'public',
    advisoryLockMode: schema === 'public' ? 'fail' : 'wait',
    migrationsTable: 'pgmigrations',
    checkOrder: true,
  })
}
