const moscowDateTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Moscow',
})

export function formatMoscowTime(value: string) {
  return moscowDateTime.format(new Date(value))
}
