import Fastify from 'fastify'
import type { Pool } from 'pg'
import { registerAdminRoutes } from './admin/index.ts'
import type { MaxConfig, TelegramConfig } from './config.ts'
import { invalidRequestMessage, serviceUnavailableMessage } from './constants.ts'
import { registerMaxWebhook } from './messaging/max.ts'
import { registerTelegramWebhook } from './messaging/telegram.ts'

export interface AppOptions {
  pool: Pool
  telegram?: TelegramConfig
  max?: MaxConfig
  logger?: boolean
}

export function createApp({ pool, telegram, max, logger = false }: AppOptions) {
  const app = Fastify({
    logger,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  })

  app.setErrorHandler((error, request, reply) => {
    if (
      typeof error === 'object' &&
      error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return reply.code(error.statusCode).send({ error: invalidRequestMessage })
    }

    request.log.error({ reason: 'request_failed' })
    return reply.code(503).send({ error: serviceUnavailableMessage })
  })

  app.get('/health', async () => ({ status: 'ok' }))
  app.register(registerAdminRoutes, { pool, prefix: '/api/v1/admin' })

  if (telegram) {
    app.register(registerTelegramWebhook, { pool, config: telegram })
  }

  if (max) {
    app.register(registerMaxWebhook, { pool, config: max })
  }

  return app
}
