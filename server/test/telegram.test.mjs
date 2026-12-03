import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTelegramAdapter, readTelegramUpdate } from '../src/messaging/telegram.ts'

const config = { botId: '321', token: '321:test', webhookSecret: 'test-secret' }
const privateChat = { type: 'private', id: 901 }
const from = { id: 901 }

test('Telegram преобразует старт с приглашением, текст и кнопку в общие события', () => {
  const cases = [
    [
      { message: { chat: privateChat, from, text: '/start@liga_bot Invite_123' } },
      { kind: 'start', payload: 'Invite_123' },
    ],
    [
      { message: { chat: privateChat, from, text: 'Текст клиента' } },
      { kind: 'text', text: 'Текст клиента' },
    ],
    [
      {
        callback_query: {
          message: { chat: privateChat },
          from,
          id: 'query-1',
          data: 'offer:accept',
        },
      },
      { kind: 'button', value: 'offer:accept' },
      'query-1',
    ],
  ]

  for (const [body, action, callbackId] of cases) {
    assert.deepEqual(readTelegramUpdate({ ...body, update_id: 143 }, config.botId), {
      event: {
        eventId: '143',
        externalUserId: '901',
        route: { channel: 'telegram', botId: '321', destinationId: '901' },
        action,
      },
      callbackId,
    })
  }
})

test('Telegram игнорирует групповые и неподдерживаемые события', () => {
  assert.equal(
    readTelegramUpdate(
      { update_id: 1, message: { chat: { type: 'group', id: -901 }, from, text: '/start' } },
      config.botId,
    ),
    undefined,
  )
  assert.equal(
    readTelegramUpdate(
      { update_id: 2, message: { chat: privateChat, from, photo: [] } },
      config.botId,
    ),
    undefined,
  )
  assert.equal(
    readTelegramUpdate({ update_id: 3, callback_query: { from, data: 'test' } }, config.botId),
    undefined,
  )
})

test('Адаптер передаёт кнопки и использует устойчивый маршрут получателя', async () => {
  const adapter = createTelegramAdapter(config, async (url, init) => {
    assert.equal(url, 'https://api.telegram.org/bot321:test/sendMessage')

    assert.deepEqual(JSON.parse(init.body), {
      chat_id: '901',
      text: 'Предложение',
      reply_markup: { inline_keyboard: [[{ text: 'Принять', callback_data: 'offer:accept' }]] },
    })

    return Response.json({ ok: true })
  })

  assert.deepEqual(
    await adapter.send('901', {
      text: 'Предложение',
      buttons: [{ label: 'Принять', value: 'offer:accept' }],
    }),
    { status: 'sent' },
  )
  assert.deepEqual(
    await adapter.send('901', {
      text: 'Предложение',
      buttons: [{ label: 'Нет', value: 'я'.repeat(33) }],
    }),
    {
      status: 'permanent_failure',
      reason: 'invalid_message',
    },
  )
})

test('Адаптер различает ограничение частоты, сетевой сбой и отклонение', async () => {
  const responses = [
    [
      async () =>
        Response.json({ error_code: 429, parameters: { retry_after: 7 } }, { status: 429 }),
      { status: 'temporary_failure', reason: 'rate_limit', retryAfterSeconds: 7 },
    ],
    [
      async () => Response.json({ error_code: 500 }, { status: 500 }),
      { status: 'temporary_failure', reason: 'provider_unavailable' },
    ],
    [
      async () => Response.json({ error_code: 403 }, { status: 403 }),
      { status: 'permanent_failure', reason: 'provider_rejected' },
    ],
    [
      async () => {
        throw new Error('Внешняя сеть недоступна')
      },
      { status: 'temporary_failure', reason: 'transport' },
    ],
  ]
  for (const [fetchResponse, expected] of responses) {
    const adapter = createTelegramAdapter(config, fetchResponse)
    assert.deepEqual(await adapter.send('901', { text: 'Тест' }), expected)
  }
})
