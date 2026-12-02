import { readDatabaseUrl } from '../server/src/config.ts'
import { migrateDatabase } from '../server/src/migrations.ts'

try {
  await migrateDatabase(readDatabaseUrl())
} catch {
  console.error('Не удалось применить миграции PostgreSQL.')
  process.exitCode = 1
}
