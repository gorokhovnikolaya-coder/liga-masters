import type { PoolClient } from 'pg'
import { readPilotSettings } from '../admin/settings.ts'
import { enqueueJob, type DeliveryPayload, type JobPayloads } from '../jobs/store.ts'
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelRoute,
  DeliveryResult,
} from '../messaging/types.ts'
import { authorizeAssignment, readMasterAccess } from '../subscriptions/index.ts'
import {
  lockAssignmentRequest,
  notifyRequest,
  readOffer,
  startSearch,
  type AssignmentRequest,
  type Offer,
} from './assignment-store.ts'
import { readAvailableStarts } from './availability.ts'
import { assignmentText as copy, requestStatusLabels, requestText } from './constants.ts'
import { formatRequestEstimate, formatVisitTime } from './messages.ts'
import { renderVisit, visitButton, visitsButton } from './visits.ts'

const answerMinutes = 5

function isSearching(request: AssignmentRequest, attemptId: string) {
  return (
    request.status === 'waiting_assignment' && request.attemptId === attemptId && !request.paused
  )
}

function isOpen(offer: Offer) {
  return offer.status === 'sending' || offer.status === 'active'
}

async function lockOfferRequest(client: PoolClient, offerId: string, userId?: string) {
  const identity = await readOffer(client, offerId)
  if (!identity || (userId && identity.userId !== userId)) {
    return
  }
  const request = await lockAssignmentRequest(client, identity.requestId)
  const offer = await readOffer(client, offerId)
  if (request && offer) {
    return { request, offer }
  }
}

async function checkAvailability(
  client: PoolClient,
  request: AssignmentRequest,
  masterId: string,
  route: ChannelRoute,
) {
  const { rows } = await client.query<{ deliverable: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM channel_accounts a JOIN dialogs d ON d.account_id = a.id
       WHERE a.user_id = m.user_id AND a.channel = $2 AND d.bot_id = $3 AND d.destination_id = $4
     ) AS deliverable FROM master_profiles m WHERE id = $1 AND status = 'active'`,
    [masterId, route.channel, route.botId, route.destinationId],
  )
  if (!rows[0]?.deliverable) {
    return 'master_unavailable'
  }
  if (
    request.startsAt &&
    (
      await readAvailableStarts(
        client,
        await readPilotSettings(client),
        request.estimate,
        request.zone,
        { at: request.startsAt.getTime(), masterId },
      )
    ).length
  ) {
    return
  }
  const access = await readMasterAccess(client, masterId)
  if (access.status !== 'trial_available' && access.status !== 'subscription_active') {
    return 'access_unavailable'
  }
  return 'slot_unavailable'
}

async function finishOffer(
  client: PoolClient,
  request: AssignmentRequest,
  offer: Offer,
  status: 'accepted' | 'declined' | 'expired' | 'revoked' | 'delivery_failed',
  reason: string,
  actor?: string,
) {
  await client.query(
    `UPDATE request_offers SET status = $2, closed_at = clock_timestamp(),
       close_reason = $3, closed_by = $4 WHERE id = $1`,
    [offer.id, status, reason, actor ?? null],
  )
  if (status !== 'accepted' && isSearching(request, offer.attemptId)) {
    await startSearch(client, request.id, offer.attemptId)
  }
}

async function askForNewTime(client: PoolClient, request: AssignmentRequest) {
  await client.query(
    `UPDATE service_requests SET status = 'waiting_time', search_id = NULL, starts_at = NULL,
       version = version + 1 WHERE id = $1`,
    [request.id],
  )
  await notifyRequest(client, request, {
    text: requestText.request + request.number + ' — ' + copy.pickTime,
    buttons: [
      {
        label: requestText.chooseTime,
        value: ['/r', 't', request.id, request.version + 1].join(' '),
      },
    ],
  })
}

function expired(request: AssignmentRequest, offer: Offer) {
  const now = Date.now()
  return (
    !request.startsAt ||
    request.startsAt.getTime() <= now ||
    (offer.expiresAt !== null && offer.expiresAt.getTime() <= now)
  )
}

export async function answerOffer(
  client: PoolClient,
  offerId: string,
  userId: string,
  accept: boolean,
  replyRoute: ChannelRoute,
): Promise<ChannelMessage | undefined> {
  const current = await lockOfferRequest(client, offerId, userId)
  if (!current || current.offer.userId !== userId) {
    return { text: copy.offerUnavailable }
  }
  const { request, offer } = current
  if (request.status === 'confirmed' && request.assignmentId === offer.id) {
    return { text: copy.visitConfirmed, buttons: [visitButton(copy.openVisit, 'o', offer.id)] }
  }
  if (offer.status === 'expired') {
    return { text: copy.offerExpired }
  }
  if (offer.status === 'declined') {
    return { text: copy.offerDeclined }
  }
  if (
    !isOpen(offer) ||
    request.attemptId !== offer.attemptId ||
    request.status !== 'waiting_assignment' ||
    (request.paused && offer.source === 'automatic')
  ) {
    return {
      text: requestText.request + request.number + ' — ' + requestStatusLabels[request.status],
      buttons: [visitsButton],
    }
  }
  if (expired(request, offer)) {
    await finishOffer(client, request, offer, 'expired', 'deadline', userId)
    return { text: copy.offerExpired }
  }
  if (offer.status === 'sending') {
    return { text: copy.offerPending }
  }
  if (!accept) {
    await finishOffer(client, request, offer, 'declined', 'master_declined', userId)
    return { text: copy.offerDeclined }
  }

  // Все операции с бронью и пробным правом берут блокировку мастера после заявки.
  await client.query('SELECT id FROM master_profiles WHERE id = $1 FOR UPDATE', [offer.masterId])
  const cause = await checkAvailability(client, request, offer.masterId, offer.route)
  if (expired(request, offer)) {
    await finishOffer(client, request, offer, 'expired', 'deadline', userId)
    return { text: copy.offerExpired }
  }
  const access = cause ? 'denied' : await authorizeAssignment(client, offer.masterId, offer.id)
  if (access === 'denied') {
    await finishOffer(client, request, offer, 'revoked', cause ?? 'access_unavailable', userId)
    const text =
      cause === 'master_unavailable'
        ? copy.masterUnavailable
        : cause === 'slot_unavailable'
          ? copy.slotUnavailable
          : copy.accessUnavailable
    return { text }
  }
  if (!request.startsAt) {
    throw new Error('Offer has no visit time')
  }

  await finishOffer(client, request, offer, 'accepted', 'master_accepted', userId)
  await client.query(
    `UPDATE service_requests SET status = 'confirmed', master_id = $2, assignment_id = $3,
       booked_until = $4, version = version + 1 WHERE id = $1`,
    [request.id, offer.masterId, offer.id, offer.endsAt],
  )
  const master = await client.query<{ name: string }>(
    'SELECT name FROM master_profiles WHERE id = $1',
    [offer.masterId],
  )
  await notifyRequest(client, request, {
    text: [
      requestText.request + request.number + ' — ' + copy.visitConfirmed,
      master.rows[0].name,
      formatVisitTime(request.startsAt),
    ].join('\n'),
    buttons: [
      { label: copy.openRequest, value: ['/r', 'o', request.id, request.version + 1].join(' ') },
    ],
  })
  const message = {
    text: copy.visitConfirmed,
    buttons: [visitButton(copy.openVisit, 'o', offer.id)],
  }
  await notifyRequest(client, request, message, replyRoute)
}

export function createDispatchHandlers(adapters: ChannelAdapter[]) {
  function hasAdapter(route: ChannelRoute) {
    return adapters.some(({ channel, botId }) => channel === route.channel && botId === route.botId)
  }

  async function search(client: PoolClient, { requestId, attemptId }: JobPayloads['search']) {
    const request = await lockAssignmentRequest(client, requestId)
    if (!request || !isSearching(request, attemptId) || !request.startsAt) {
      return
    }
    const open = await client.query(
      "SELECT id FROM request_offers WHERE request_id = $1 AND status IN ('sending', 'active')",
      [request.id],
    )
    if (open.rowCount) {
      return
    }

    const settings = await readPilotSettings(client)
    if (request.startsAt.getTime() > Date.now()) {
      const { rows } = await client.query<{ masterId: string; route: ChannelRoute }>(
        `SELECT m.id AS "masterId", jsonb_build_object(
           'channel', a.channel, 'botId', d.bot_id, 'destinationId', d.destination_id
         ) AS route
         FROM master_profiles m JOIN channel_accounts a ON a.user_id = m.user_id
         JOIN dialogs d ON d.account_id = a.id
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE sent_at > statement_timestamp() - interval '168 hours') AS recent,
                  max(sent_at) AS latest FROM request_offers WHERE master_id = m.id AND sent_at IS NOT NULL
         ) history ON true
         WHERE m.status = 'active' AND d.destination_id <> '' AND NOT EXISTS (
           SELECT 1 FROM request_offers WHERE request_id = $1 AND attempt_id = $2 AND master_id = m.id
         )
         ORDER BY history.recent, history.latest NULLS FIRST, m.id, d.updated_at DESC, a.channel, d.bot_id`,
        [request.id, attemptId],
      )
      const checked = new Set<string>()
      for (const { masterId, route } of rows) {
        if (!hasAdapter(route) || checked.has(masterId)) {
          continue
        }
        checked.add(masterId)
        const slots = await readAvailableStarts(client, settings, request.estimate, request.zone, {
          at: request.startsAt.getTime(),
          masterId,
        })
        if (!slots.length) {
          continue
        }
        const endsAt = new Date(request.startsAt.getTime() + request.estimate.minutes * 60_000)
        const { rows: offers } = await client.query<{ id: string }>(
          `INSERT INTO request_offers (request_id, attempt_id, master_id, route, starts_at, ends_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [request.id, attemptId, masterId, route, request.startsAt, endsAt],
        )
        const offerId = offers[0].id
        const zone = settings.zones.find(({ code }) => code === request.zone)?.name ?? request.zone
        await enqueueJob(client, {
          kind: 'deliver_message',
          payload: {
            requestId: request.id,
            offerId,
            route,
            message: {
              text: [
                requestText.request + request.number,
                zone + ' · ' + formatVisitTime(request.startsAt),
                formatRequestEstimate(request.estimate),
                copy.responseTime,
              ].join('\n'),
              buttons: [
                { label: copy.accept, value: '/offer a ' + offerId },
                { label: copy.decline, value: '/offer d ' + offerId },
              ],
            },
          },
        })
        await enqueueJob(client, {
          kind: 'expire_offer',
          payload: { offerId },
          availableAt: request.startsAt,
        })
        return
      }
    }

    await askForNewTime(client, request)
  }

  async function expireOffer(client: PoolClient, { offerId }: JobPayloads['expire_offer']) {
    const current = await lockOfferRequest(client, offerId)
    if (current && isOpen(current.offer) && expired(current.request, current.offer)) {
      await finishOffer(client, current.request, current.offer, 'expired', 'deadline')
    }
  }

  async function prepareDelivery(client: PoolClient, payload: DeliveryPayload) {
    if (payload.offerId) {
      const current = await lockOfferRequest(client, payload.offerId)
      if (
        !current ||
        current.offer.status !== 'sending' ||
        current.request.status !== 'waiting_assignment' ||
        current.request.attemptId !== current.offer.attemptId ||
        (current.request.paused && current.offer.source === 'automatic')
      ) {
        return
      }
      const { request, offer } = current
      if (expired(request, offer)) {
        await finishOffer(client, request, offer, 'expired', 'deadline')
        return
      }
      const cause = await checkAvailability(client, request, offer.masterId, offer.route)
      if (cause) {
        await finishOffer(client, request, offer, 'revoked', cause)
        return
      }
    }
    if (payload.visit && payload.requestId) {
      return renderVisit(client, payload.visit.assignmentId, payload.visit.userId)
    }
    if (payload.requestVersion !== undefined && payload.requestId) {
      const { rowCount } = await client.query(
        'SELECT id FROM service_requests WHERE id = $1 AND version = $2',
        [payload.requestId, payload.requestVersion],
      )
      if (!rowCount) {
        return
      }
    }
    return payload.message
  }

  async function onDeliverySettled(
    client: PoolClient,
    payload: DeliveryPayload,
    result: DeliveryResult,
    at: Date,
  ) {
    if (!payload.offerId) {
      return
    }
    const current = await lockOfferRequest(client, payload.offerId)
    if (!current) {
      return
    }
    const { request, offer } = current
    if (result.status !== 'sent') {
      await client.query('UPDATE request_offers SET delivery_error = $2 WHERE id = $1', [
        offer.id,
        result.reason,
      ])
      if (offer.status === 'sending') {
        await finishOffer(client, request, offer, 'delivery_failed', result.reason)
      }
      return
    }

    const expiresAt = new Date(at.getTime() + answerMinutes * 60_000)
    await client.query(
      `UPDATE request_offers SET sent_at = $2, expires_at = $3,
         status = CASE WHEN status = 'sending' THEN 'active' ELSE status END WHERE id = $1`,
      [offer.id, at, expiresAt],
    )
    if (offer.status === 'sending' && request.startsAt && expiresAt < request.startsAt) {
      await enqueueJob(client, {
        kind: 'expire_offer',
        payload: { offerId: offer.id },
        availableAt: expiresAt,
      })
    }
  }

  return { search, expireOffer, prepareDelivery, onDeliverySettled }
}
