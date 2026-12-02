import { readDatabaseUrl } from '../server/src/config.ts'
import { migrateDatabase } from '../server/src/migrations.ts'
import { migrationsFailedMessage } from './constants.ts'

try {
  await migrateDatabase(readDatabaseUrl())
} catch {
  console.error(migrationsFailedMessage)
  process.exitCode = 1
}
