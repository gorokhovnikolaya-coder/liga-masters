import { readDatabaseUrl, readTelegramConfig } from './config.ts'
import { createPool } from './db.ts'
import { createWorker } from './jobs/worker.ts'
import { createTelegramAdapter } from './messaging/telegram.ts'

function logError(details: { jobId?: string; requestId?: string; reason: string }) {
  console.error(JSON.stringify({ level: 'error', service: 'worker', ...details }))
}

async function main() {
  const telegram = readTelegramConfig()
  const pool = createPool(readDatabaseUrl())
  pool.on('error', () => logError({ reason: 'database_connection_lost' }))

  const worker = createWorker({
    pool,
    adapters: telegram ? [createTelegramAdapter(telegram)] : [],
    logError,
  })

  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  try {
    await worker.run(controller.signal)
  } finally {
    await pool.end()
  }
}

main().catch(() => {
  logError({ reason: 'startup_failed' })
  process.exitCode = 1
})
