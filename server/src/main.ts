import { createApp } from './app.ts'
import { readApiConfig, readDatabaseUrl, readMaxConfig, readTelegramConfig } from './config.ts'
import { createPool } from './db.ts'

async function main() {
  const api = readApiConfig()
  const telegram = readTelegramConfig()
  const max = readMaxConfig()
  const pool = createPool(readDatabaseUrl())
  const app = createApp({ pool, telegram, max, logger: true })

  pool.on('error', () => app.log.error({ reason: 'database_connection_lost' }))

  app.addHook('onClose', async () => pool.end())

  const stop = () => {
    void app.close().catch(() => {
      app.log.error({ reason: 'shutdown_failed' })
      process.exitCode = 1
    })
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  try {
    await app.listen(api)
  } catch (error) {
    await app.close()
    throw error
  }
}

main().catch(() => {
  console.error(
    JSON.stringify({
      level: 'error',
      service: 'api',
      reason: 'startup_failed',
    }),
  )
  process.exitCode = 1
})
