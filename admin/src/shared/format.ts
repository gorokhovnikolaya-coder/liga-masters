import { channelLabels } from './constants'

export function formatChannel(channel: string) {
  return Object.hasOwn(channelLabels, channel) ? channelLabels[channel] : channel
}

const moscowDateTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Moscow',
})

export function formatMoscowTime(value: string) {
  return moscowDateTime.format(new Date(value))
}

const preciseMoscowTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Europe/Moscow',
})

export function formatMoscowTimestamp(value: string) {
  const date = new Date(value)
  const milliseconds = date.getUTCMilliseconds()
  const formatted = preciseMoscowTime.format(date)
  return milliseconds ? formatted + ',' + String(milliseconds).padStart(3, '0') : formatted
}

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })

export function formatRubles(kopecks: number) {
  return rubles.format(kopecks / 100)
}
