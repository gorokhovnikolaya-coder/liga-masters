import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'pg'

export const registerAdminRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/status', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')

    try {
      await pool.query('SELECT 1')
      return { status: 'ready' }
    } catch {
      return reply.code(503).send({ status: 'unavailable' })
    }
  })
}
