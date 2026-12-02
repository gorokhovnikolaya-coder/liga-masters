export const localDatabaseUrl = 'postgresql://liga:liga-local@127.0.0.1:55432/liga'

export interface TelegramConfig {
  botId: string
  token: string
  webhookSecret: string
}

export function readDatabaseUrl(env = process.env) {
  if (env.DATABASE_URL) return env.DATABASE_URL
  if (env.NODE_ENV === 'production') throw new Error('Задайте DATABASE_URL')
  if (env.LIGA_DB_PORT) {
    const url = new URL(localDatabaseUrl)
    const port = Number(env.LIGA_DB_PORT)
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Недопустимый LIGA_DB_PORT')
    url.port = String(port)
    return url.toString()
  }
  return localDatabaseUrl
}

export function readTelegramConfig(env = process.env): TelegramConfig | undefined {
  const token = env.TELEGRAM_BOT_TOKEN
  const secret = env.TELEGRAM_WEBHOOK_SECRET
  if (!token && !secret) return undefined

  const botId = token?.split(':', 1)[0]
  if (!token || !botId || !/^[0-9]+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('Укажите действительный TELEGRAM_BOT_TOKEN')
  }
  if (!secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    throw new Error('Укажите действительный TELEGRAM_WEBHOOK_SECRET')
  }

  return { botId, token, webhookSecret: secret }
}

export function readApiConfig(env = process.env) {
  const port = Number(env.LIGA_API_PORT || 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Недопустимый LIGA_API_PORT')
  return { host: env.LIGA_API_HOST || '127.0.0.1', port }
}
