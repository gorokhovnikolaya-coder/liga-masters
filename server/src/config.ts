import {
  apiPortInvalidMessage,
  databasePortInvalidMessage,
  databaseUrlRequiredMessage,
  maxBotConfigInvalidMessage,
  maxWebhookSecretInvalidMessage,
  telegramBotTokenInvalidMessage,
  telegramWebhookSecretInvalidMessage,
} from './constants.ts'

export const localDatabaseUrl = 'postgresql://liga:liga-local@127.0.0.1:55432/liga'

export interface TelegramConfig {
  botId: string
  token: string
  webhookSecret: string
}

export interface MaxConfig {
  botId: string
  token: string
  webhookSecret: string
}

export function readDatabaseUrl(env = process.env) {
  if (env.DATABASE_URL) {
    return env.DATABASE_URL
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(databaseUrlRequiredMessage)
  }

  if (env.LIGA_DB_PORT) {
    const localUrl = new URL(localDatabaseUrl)
    const databasePort = Number(env.LIGA_DB_PORT)

    if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
      throw new Error(databasePortInvalidMessage)
    }

    localUrl.port = String(databasePort)
    return localUrl.toString()
  }

  return localDatabaseUrl
}

export function readTelegramConfig(env = process.env): TelegramConfig | undefined {
  const botToken = env.TELEGRAM_BOT_TOKEN
  const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET

  if (!botToken && !webhookSecret) {
    return undefined
  }

  const botId = botToken?.split(':', 1)[0]

  if (!botToken || !botId || !/^[0-9]+:[A-Za-z0-9_-]+$/.test(botToken)) {
    throw new Error(telegramBotTokenInvalidMessage)
  }

  if (!webhookSecret || !/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
    throw new Error(telegramWebhookSecretInvalidMessage)
  }

  return { botId, token: botToken, webhookSecret }
}

export function readMaxConfig(env = process.env): MaxConfig | undefined {
  const { MAX_BOT_ID: botId, MAX_BOT_TOKEN: token, MAX_WEBHOOK_SECRET: webhookSecret } = env

  if (!botId && !token && !webhookSecret) {
    return undefined
  }

  if (!botId || !/^[1-9][0-9]*$/.test(botId) || !token || !/^[!-~]+$/.test(token)) {
    throw new Error(maxBotConfigInvalidMessage)
  }

  if (!webhookSecret || !/^[a-zA-Z0-9_-]{5,256}$/.test(webhookSecret)) {
    throw new Error(maxWebhookSecretInvalidMessage)
  }

  return { botId, token, webhookSecret }
}

export function readApiConfig(env = process.env) {
  const apiPort = Number(env.LIGA_API_PORT || 3000)

  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    throw new Error(apiPortInvalidMessage)
  }

  return { host: env.LIGA_API_HOST || '127.0.0.1', port: apiPort }
}
