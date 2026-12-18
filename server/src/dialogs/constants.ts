export const masterMenuTitle = 'Меню мастера'
export const masterMenuLabel = 'Мастер'
export const maxGuestName = 'гость'
export const clientMenuLabel = 'Клиент'
export const masterUnavailable =
  'Меню мастера недоступно. После подключения дождитесь активации профиля.'
export const invitationAccepted = 'Приглашение привязано к вашему аккаунту.'
export const invitationRejected = 'Приглашение недействительно.'
export const scheduleLabel = 'Расписание'
export const profileHelpLabel = 'Как изменить профиль'
export const masterProfileHelp =
  'Изменить имя — /name Имя. Изменить рабочий контакт — /contact Контакт.'
export const masterScheduleHelp =
  'Рабочее время по Москве. Чтобы изменить понедельник, отправьте /week 1 09:00-13:00,14:00-18:00. Дни недели от 1 до 7.\n' +
  'Для исключения на дату отправьте /date 2026-12-07 10:00-15:00. Укажите off вместо интервалов для выходного, reset для удаления исключения. ' +
  'Укажите дату без интервалов, чтобы посмотреть исключение.'
export const masterScheduleFormat = 'Формат расписания неверен.\n' + masterScheduleHelp
export const masterProfileFormat = 'Формат поля неверен.\n' + masterProfileHelp
export const masterSaved = 'Сохранено.'
export const dayOff = 'Выходной'
export const weekdayScheduleApplies = 'Действует недельное расписание.'
export const weekdayLabels = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
]

export const subscriptionLabel = 'Пробная заявка и подписка'
export const subscriptionRenewalHelp =
  'Для оплаты или продления обратитесь к администратору сервиса. Базовый тариф — 1 000 ₽ в месяц.'
export const subscriptionPaidUntil = 'Оплачено до'

export const maxLinkButton = { label: 'Подключить MAX', value: '/max-link' }
export const offerChannelButton = { label: 'Канал предложений', value: '/offer-channel' }
export const maxLinkInstructions =
  'Откройте ссылку в своём MAX в течение 15 минут. Команду подтверждения из MAX отправьте сюда.'
export const maxLinkConfirmation =
  'Для привязки отправьте эту команду в тот диалог Telegram, где получили ссылку.'
export const maxLinkAccepted =
  'MAX подключён к карточке мастера. Новые предложения пока приходят в Telegram. В MAX нажмите «Клиент», затем «Мастер».'
export const maxLinkUnavailable =
  'Подключение MAX недоступно. Запросите новую ссылку в меню мастера Telegram.'
export const offerChannelPrompt = 'Канал новых предложений —'
export const offerChannelUnavailable =
  'Канал новых предложений недоступен. Выберите доступный канал.'
export const offerChannelLabels = { telegram: 'Telegram', max: 'MAX' }
