import { changeMaxMenu, readMaxMenu } from './max-menu.ts'
import { fitsMaxWelcome, type MaxMenu } from '../dialogs/max-menu.ts'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { saveExpense, type Expense, type ExpenseFields } from '../analytics/expenses.ts'
import { readAnalytics, type AnalyticsFilters } from '../analytics/index.ts'
import { recordOperation } from '../audit.ts'
import {
  adminCannotDisableSelf,
  adminConflict,
  adminRecordMissing,
  invalidRequestMessage,
  priceDraftInvalid,
  subscriptionPeriodConflict,
  subscriptionRenewalStart,
  staffSignInRejected,
  staffSignInRequired,
  webhookAccessDeniedMessage,
} from '../constants.ts'
import { inTransaction } from '../db.ts'
import {
  createMaster,
  issueInvitation,
  listMasters,
  readMaster,
  revokeInvitation,
  updateMaster,
  type MasterFields,
} from '../masters/index.ts'
import {
  importPrice,
  publishPrice,
  readPriceAdminData,
  readPublishedPrice,
  savePricePosition,
} from '../price/index.ts'
import type { PriceFields, PriceImport } from '../price/types.ts'
import {
  applyIntervention,
  interventionActions,
  type Intervention,
} from '../requests/interventions.ts'
import {
  listRegistry,
  readMasterRequestHistory,
  readRegistryRequest,
  type RequestFilters,
} from '../requests/registry.ts'
import {
  changePayment,
  formatSubscriptionTime,
  readSubscription,
  type PaymentFields,
  type RefundFields,
} from '../subscriptions/index.ts'
import {
  analyticsQuery,
  expenseBody,
  expenseUpdateBody,
  idParams,
  invitationBody,
  interventionBody,
  loginBody,
  masterBody,
  masterUpdateBody,
  objectSchema,
  priceDraftBody,
  priceImportBody,
  priceVersionParams,
  registryQuery,
  publishPriceBody,
  paymentParams,
  paymentBody,
  paymentCorrectionBody,
  paymentRefundBody,
  paymentVoidBody,
  settingsBody,
  maxMenuBody,
  maxPublishBody,
  maxRollbackBody,
  staffBody,
} from './schemas.ts'
import {
  normalizePilotSettings,
  readPilotSettings,
  updatePilotSettings,
  type PilotSettings,
} from './settings.ts'
import {
  addStaff,
  disableStaff,
  endStaffSession,
  hashPassword,
  readStaffSession,
  sessionLifetimeSeconds,
  signInStaff,
  type StaffAccount,
  type StaffCredentials,
} from './staff.ts'

const sessionCookie = 'liga_session'
const cookieAttributes = 'Path=/api/v1/admin; HttpOnly; SameSite=Strict'
const cookieSecurity = process.env.NODE_ENV === 'production' ? '; Secure' : ''
interface AuditEntry {
  id: string
  actor: string
  action: string
  targetId: string | null
  changes: Record<string, unknown>
  at: Date
}

type IdParam = { id: string }

function sessionToken(request: FastifyRequest) {
  return new RegExp(`(?:^|; *)${sessionCookie}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(
    request.headers.cookie ?? '',
  )?.[1]
}

export const registerAdminRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  async function withStaff<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (client: PoolClient, account: StaffAccount) => Promise<T>,
    serializeDisables = false,
  ) {
    const token = sessionToken(request)
    if (!token) {
      return reply.code(401).send({ error: staffSignInRequired })
    }

    const transaction = await inTransaction(pool, async (client) => {
      if (serializeDisables) {
        // Два сотрудника могут одновременно попытаться отключить друг друга.
        await client.query("SELECT pg_advisory_xact_lock(hashtext('liga.staff.disable')::bigint)")
      }
      const account = await readStaffSession(client, token)
      if (account) {
        return { result: await action(client, account) }
      }
    })

    if (!transaction) {
      return reply.code(401).send({ error: staffSignInRequired })
    }
    return transaction.result
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const site = request.headers['sec-fetch-site']
    if (request.method !== 'GET' && site && site !== 'same-origin' && site !== 'none') {
      await reply.code(403).send({ error: webhookAccessDeniedMessage })
    }
  })

  app.get('/status', async (_request, reply) => {
    try {
      await pool.query('SELECT 1')
      return { status: 'ready' }
    } catch {
      return reply.code(503).send({ status: 'unavailable' })
    }
  })

  app.post<{ Body: StaffCredentials }>(
    '/login',
    { schema: { body: loginBody } },
    async (request, reply) => {
      const session = await signInStaff(pool, request.body)
      if (!session) {
        return reply.code(401).send({ error: staffSignInRejected })
      }

      return reply
        .header(
          'Set-Cookie',
          `${sessionCookie}=${session.token}; ${cookieAttributes}; Max-Age=${sessionLifetimeSeconds}${cookieSecurity}`,
        )
        .send(session.account)
    },
  )

  app.post('/logout', async (request, reply) => {
    const token = sessionToken(request)
    if (token) {
      await inTransaction(pool, (client) => endStaffSession(client, token))
    }
    return reply
      .header('Set-Cookie', `${sessionCookie}=; ${cookieAttributes}; Max-Age=0${cookieSecurity}`)
      .code(204)
      .send()
  })

  app.get('/session', (request, reply) =>
    withStaff(request, reply, async (_client, account) => account),
  )
  app.get('/staff', (request, reply) =>
    withStaff(
      request,
      reply,
      async (client) =>
        (
          await client.query<StaffAccount>(
            'SELECT id, username, enabled FROM staff ORDER BY username',
          )
        ).rows,
    ),
  )

  app.post<{ Body: StaffCredentials }>(
    '/staff',
    { schema: { body: staffBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { username, password } = request.body
        const created = await addStaff(client, username, await hashPassword(password))
        if (!created) {
          reply.code(409)
          return { error: adminConflict }
        }
        await recordOperation(client, { staffId: account.id }, 'staff.created', created.id, {
          username,
        })
        reply.code(201)
        return created
      }),
  )

  app.delete<{ Params: IdParam }>(
    '/staff/:id',
    { schema: { params: idParams } },
    (request, reply) =>
      withStaff(
        request,
        reply,
        async (client, account) => {
          const { id } = request.params
          if (id.toLowerCase() === account.id) {
            reply.code(409)
            return { error: adminCannotDisableSelf }
          }
          if (await disableStaff(client, id)) {
            await recordOperation(client, { staffId: account.id }, 'staff.disabled', id, {
              enabled: false,
            })
          }
          reply.code(204)
        },
        true,
      ),
  )

  app.get<{ Querystring: RequestFilters }>(
    '/requests',
    { schema: { querystring: registryQuery } },
    (request, reply) => withStaff(request, reply, (client) => listRegistry(client, request.query)),
  )

  app.get<{ Params: IdParam }>(
    '/requests/:id',
    { schema: { params: idParams } },
    (request, reply) =>
      withStaff(request, reply, async (client) => {
        const detail = await readRegistryRequest(client, request.params.id)
        if (!detail) {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        return detail
      }),
  )

  app.post<{ Params: IdParam; Body: Intervention }>(
    '/requests/:id/actions',
    { schema: { params: idParams, body: interventionBody(interventionActions) } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const result = await applyIntervention(client, account.id, request.params.id, request.body)
        if (result === 'saved') {
          return { id: request.params.id }
        }
        if (result === 'missing') {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        if (result === 'invalid') {
          reply.code(400)
          return { error: invalidRequestMessage }
        }
        reply.code(409)
        return { error: adminConflict }
      }),
  )

  app.get<{ Params: IdParam }>(
    '/masters/:id/requests',
    { schema: { params: idParams } },
    (request, reply) =>
      withStaff(request, reply, (client) => readMasterRequestHistory(client, request.params.id)),
  )

  app.get('/masters', (request, reply) => withStaff(request, reply, listMasters))
  app.get<{ Params: IdParam }>('/masters/:id', { schema: { params: idParams } }, (request, reply) =>
    withStaff(request, reply, async (client) => {
      const master = await readMaster(client, request.params.id)
      if (!master) {
        reply.code(404)
        return { error: adminRecordMissing }
      }
      return master
    }),
  )

  app.post<{ Body: MasterFields }>('/masters', { schema: { body: masterBody } }, (request, reply) =>
    withStaff(request, reply, async (client, account) => {
      const master = await createMaster(client, account.id, request.body)
      reply.code(master ? 201 : 409)
      return master ?? { error: adminConflict }
    }),
  )

  app.put<{ Params: IdParam; Body: MasterFields & { version: number } }>(
    '/masters/:id',
    { schema: { params: idParams, body: masterUpdateBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { version, ...fields } = request.body
        const result = await updateMaster(client, account.id, request.params.id, version, fields)
        if (result.status === 'missing') {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        if (result.status === 'conflict') {
          reply.code(409)
          return { error: adminConflict }
        }
        return result.master
      }),
  )

  app.post<{ Params: IdParam; Body: { minutes: number } }>(
    '/masters/:id/invitation',
    { schema: { params: idParams, body: invitationBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const result = await issueInvitation(
          client,
          account.id,
          request.params.id,
          request.body.minutes,
        )
        if (result.status === 'issued') {
          reply.code(201)
          return { token: result.token, expiresAt: result.expiresAt }
        }
        if (result.status === 'missing') {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        reply.code(409)
        return { error: adminConflict }
      }),
  )

  app.delete<{ Params: IdParam }>(
    '/masters/:id/invitation',
    { schema: { params: idParams } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        if (!(await revokeInvitation(client, account.id, request.params.id))) {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        reply.code(204)
      }),
  )

  const subscriptionPath = '/masters/:id/subscription'
  const paymentPath = subscriptionPath + '/:paymentId'
  type PaymentParams = IdParam & { paymentId: string }

  function paymentResponse(
    reply: FastifyReply,
    result: Awaited<ReturnType<typeof changePayment>>,
    code: number,
  ) {
    if (result.status === 'saved') {
      reply.code(code)
      return { id: result.id }
    }
    if (result.status === 'missing') {
      reply.code(404)
      return { error: adminRecordMissing }
    }
    if (result.status === 'invalid') {
      reply.code(400)
      return { error: invalidRequestMessage }
    }
    reply.code(409)
    if (result.status === 'renewal') {
      return { error: subscriptionRenewalStart + formatSubscriptionTime(result.startAt) }
    }
    return { error: subscriptionPeriodConflict }
  }

  app.get<{ Params: IdParam }>(
    subscriptionPath,
    { schema: { params: idParams } },
    (request, reply) =>
      withStaff(request, reply, async (client) => {
        const ledger = await readSubscription(client, request.params.id)
        if (!ledger) {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        return ledger
      }),
  )

  app.post<{ Params: IdParam; Body: PaymentFields }>(
    subscriptionPath,
    { schema: { params: idParams, body: paymentBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) =>
        paymentResponse(
          reply,
          await changePayment(client, account.id, request.params.id, {
            kind: 'record',
            fields: request.body,
          }),
          201,
        ),
      ),
  )

  app.put<{ Params: PaymentParams; Body: PaymentFields & { reason: string; version: number } }>(
    paymentPath,
    { schema: { params: paymentParams, body: paymentCorrectionBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { reason, version, ...fields } = request.body
        return paymentResponse(
          reply,
          await changePayment(client, account.id, request.params.id, {
            kind: 'correct',
            id: request.params.paymentId.toLowerCase(),
            fields,
            reason,
            version,
          }),
          200,
        )
      }),
  )

  app.post<{ Params: PaymentParams; Body: RefundFields }>(
    paymentPath + '/refunds',
    { schema: { params: paymentParams, body: paymentRefundBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) =>
        paymentResponse(
          reply,
          await changePayment(client, account.id, request.params.id, {
            kind: 'refund',
            id: request.params.paymentId.toLowerCase(),
            refund: request.body,
          }),
          201,
        ),
      ),
  )

  app.post<{ Params: PaymentParams; Body: { reason: string; version: number } }>(
    paymentPath + '/void',
    { schema: { params: paymentParams, body: paymentVoidBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) =>
        paymentResponse(
          reply,
          await changePayment(client, account.id, request.params.id, {
            kind: 'void',
            id: request.params.paymentId.toLowerCase(),
            ...request.body,
          }),
          200,
        ),
      ),
  )

  app.get('/max-menu', (request, reply) => withStaff(request, reply, readMaxMenu))

  function updateMenu(
    request: FastifyRequest,
    reply: FastifyReply,
    revision: number,
    change?: { draft: MaxMenu } | { version: number },
  ) {
    return withStaff(request, reply, async (client, account) => {
      if (change && 'draft' in change && !fitsMaxWelcome(change.draft.welcome)) {
        reply.code(400)
        return { error: invalidRequestMessage }
      }

      const result = await changeMaxMenu(client, account.id, revision, change)
      if (!result) {
        reply.code(409)
        return { error: adminConflict }
      }
      return result
    })
  }
  app.put<{ Body: { revision: number; draft: MaxMenu } }>(
    '/max-menu',
    { schema: { body: maxMenuBody } },
    (request, reply) =>
      updateMenu(request, reply, request.body.revision, { draft: request.body.draft }),
  )
  app.post<{ Body: { revision: number } }>(
    '/max-menu/publish',
    { schema: { body: maxPublishBody } },
    (request, reply) => updateMenu(request, reply, request.body.revision),
  )
  app.post<{ Body: { revision: number; version: number } }>(
    '/max-menu/rollback',
    { schema: { body: maxRollbackBody } },
    (request, reply) =>
      updateMenu(request, reply, request.body.revision, { version: request.body.version }),
  )

  app.get('/settings', (request, reply) =>
    withStaff(request, reply, (client) => readPilotSettings(client)),
  )
  app.put<{ Body: PilotSettings & { version: number } }>(
    '/settings',
    { schema: { body: settingsBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { version, ...fields } = request.body
        const settings = normalizePilotSettings(fields)
        if (!settings) {
          reply.code(400)
          return { error: invalidRequestMessage }
        }

        const saved = await updatePilotSettings(client, account.id, version, settings)
        if (!saved) {
          reply.code(409)
          return { error: adminConflict }
        }
        return saved
      }),
  )

  app.get('/price', (request, reply) => withStaff(request, reply, readPriceAdminData))

  app.post<{ Body: PriceImport }>(
    '/price/import',
    { schema: { body: priceImportBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const result = await importPrice(client, account.id, request.body)
        if (!result) {
          reply.code(409)
          return { error: adminConflict }
        }
        if ('error' in result) {
          reply.code(400)
        }
        return result
      }),
  )

  app.put<{ Body: { revision: number; position: PriceFields; id?: string } }>(
    '/price/draft',
    { schema: { body: priceDraftBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { revision, position, id } = request.body
        const result = await savePricePosition(
          client,
          account.id,
          revision,
          position,
          id?.toLowerCase(),
        )
        if (result.status === 'conflict') {
          reply.code(409)
          return { error: adminConflict }
        }
        if (result.status === 'missing') {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        return { id: result.id }
      }),
  )

  app.post<{ Body: { revision: number; settingsVersion: number } }>(
    '/price/publish',
    { schema: { body: publishPriceBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, account) => {
        const { revision, settingsVersion } = request.body
        const result = await publishPrice(client, account.id, revision, settingsVersion)
        if (result.status === 'conflict') {
          reply.code(409)
          return { error: adminConflict }
        }
        if (result.status === 'invalid') {
          reply.code(400)
          return { error: priceDraftInvalid }
        }
        reply.code(201)
        return { version: result.version }
      }),
  )

  app.get<{ Params: { version: number } }>(
    '/price/versions/:version',
    { schema: { params: priceVersionParams } },
    (request, reply) =>
      withStaff(request, reply, async (client) => {
        const version = await readPublishedPrice(client, request.params.version)
        if (!version) {
          reply.code(404)
          return { error: adminRecordMissing }
        }
        return version
      }),
  )

  app.get<{ Querystring: AnalyticsFilters }>(
    '/analytics',
    { schema: { querystring: analyticsQuery } },
    (request, reply) =>
      withStaff(request, reply, async (client) => {
        const report = await readAnalytics(client, request.query)
        if (!report) {
          reply.code(400)
          return { error: invalidRequestMessage }
        }
        return report
      }),
  )

  app.post<{ Body: ExpenseFields }>(
    '/analytics/expenses',
    { schema: { body: expenseBody } },
    (request, reply) =>
      withStaff(request, reply, async (client, staff) => {
        const expense = await saveExpense(client, staff.id, request.body)
        if (!expense) {
          reply.code(409)
          return { error: adminConflict }
        }
        reply.code(201)
        return expense
      }),
  )

  app.put<{ Params: IdParam; Body: Omit<Expense, 'id'> }>(
    '/analytics/expenses/:id',
    { schema: { params: idParams, body: expenseUpdateBody } },
    async (request, reply) => {
      try {
        return await withStaff(request, reply, async (client, staff) => {
          const { version, ...fields } = request.body
          const expense = await saveExpense(client, staff.id, fields, {
            id: request.params.id,
            version,
          })
          if (!expense) {
            reply.code(409)
            return { error: adminConflict }
          }
          return expense
        })
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'constraint' in error &&
          error.constraint === 'acquisition_expenses_day_source'
        ) {
          return reply.code(409).send({ error: adminConflict })
        }
        throw error
      }
    },
  )

  app.get<{ Querystring: { before?: string } }>(
    '/audit',
    {
      schema: {
        querystring: objectSchema(
          { before: { type: 'string', pattern: '^[1-9][0-9]{0,18}$' } },
          [],
        ),
      },
    },
    (request, reply) =>
      withStaff(request, reply, async (client) => {
        const pageSize = 100
        const { rows } = await client.query<AuditEntry>(
          `SELECT entries.id, coalesce(staff.username, entries.user_id::text) AS actor, entries.action,
                entries.target_id AS "targetId", entries.changes, entries.at
         FROM audit_entries AS entries LEFT JOIN staff ON staff.id = entries.staff_id
         WHERE $1::numeric IS NULL OR entries.id < $1::numeric
         ORDER BY entries.id DESC LIMIT $2`,
          [request.query.before ?? null, pageSize + 1],
        )
        return {
          entries: rows.slice(0, pageSize),
          next: rows.length > pageSize ? rows[pageSize - 1].id : null,
        }
      }),
  )
}
