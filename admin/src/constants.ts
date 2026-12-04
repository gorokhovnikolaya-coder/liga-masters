export const appName = 'Лига мастеров'
export const pageNotFoundTitle = 'Страница не найдена'
export const backToAdminLabel = 'В администрирование'

export const adminTitle = 'Администрирование'
export const serverStatusTitle = 'Состояние сервера'
export const retryServerStatusLabel = 'Проверить снова'

export const serverStatusCaptions = {
  checking: 'Проверяем подключение к базе данных…',
  ready: 'Подключение к базе данных установлено',
  unavailable: 'Не удалось проверить подключение к базе данных',
}

export const requestFailed = 'Не удалось выполнить запрос. Попробуйте ещё раз.'
export const loadingLabel = 'Загрузка…'
export const savingLabel = 'Сохраняем…'
export const saveLabel = 'Сохранить'
export const savedLabel = 'Сохранено'
export const retryLabel = 'Обновить данные'
export const loginLabel = 'Логин'
export const passwordLabel = 'Пароль'
export const signInTitle = 'Вход в админку'
export const signInLabel = 'Войти'
export const signOutLabel = 'Выйти'
export const mastersTitle = 'Мастера'
export const staffTitle = 'Сотрудники'
export const settingsTitle = 'Настройки'
export const auditTitle = 'Журнал'
export const serverTitle = 'Сервер'
export const adminNavigationLabel = 'Разделы админки'

export const createStaffLabel = 'Добавить сотрудника'
export const disableStaffLabel = 'Отключить'
export const staffEnabledLabel = 'Доступ открыт'
export const staffDisabledLabel = 'Доступ закрыт'
export const passwordHint = 'От 12 до 128 символов'
export const loginHint =
  'От 3 до 64 символов. Строчные латинские буквы, цифры, точка, дефис или подчёркивание.'

export const addMasterLabel = 'Добавить мастера'
export const masterProfileTitle = 'Профиль мастера'
export const noMastersLabel = 'Мастеров ещё нет.'
export const masterNameLabel = 'Имя'
export const contactLabel = 'Рабочий контакт'
export const contactMethodLabel = 'Способ связи'
export const contactMethods = { telegram: 'Telegram', phone: 'Телефон' }
export const diagnosticAccessLabel = 'Допуск к диагностике'
export const verifiedLabel = 'Профиль проверен'
export const statusLabel = 'Статус'
export const masterStatuses = {
  pending: 'Ожидает активации',
  active: 'Активен',
  paused: 'Приостановлен',
}
export const linkedLabel = 'Бот привязан'
export const unlinkedLabel = 'Бот не привязан'
export const invitationTitle = 'Приглашение'
export const invitationMinutesLabel = 'Срок действия, мин'
export const issueInvitationLabel = 'Выдать приглашение'
export const replaceInvitationLabel = 'Выдать новое'
export const revokeInvitationLabel = 'Отозвать'
export const invitationExpiresLabel = 'Действует до'
export const invitationHelp = 'Передайте мастеру команду для отправки в боте. Код показан один раз.'
export const availabilityTitle = 'Расписание мастера'
export const weeklyTitle = 'Недельные интервалы'
export const exceptionsTitle = 'Исключения по датам'
export const noAvailabilityLabel = 'Интервалы не заданы.'
export const dayOffLabel = 'Выходной'
export const activationHint = 'Для активации проверьте профиль и дождитесь привязки бота.'
export const weekdayNames = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
]

export const catalogLabels = {
  categories: 'Категории',
  specializations: 'Специализации',
  zones: 'Зоны выезда',
  sources: 'Источники привлечения',
}
export const catalogHint =
  'Одна запись на строку в формате «код | название». Используйте постоянные коды из латинских букв, цифр, дефиса и подчёркивания.'
export const emptyCatalog = 'Добавьте значения в настройках.'
export const wrongCatalogFormat =
  'Проверьте строки справочника. Для каждой строки нужны код и название.'
export const wrongHoursFormat = 'Проверьте рабочие интервалы.'
export const bookingTitle = 'Запись и диагностика'
export const workingHoursTitle = 'Рабочие часы по Москве'
export const bookingDaysLabel = 'Горизонт записи, дней'
export const slotMinutesLabel = 'Шаг записи, мин'
export const diagnosticMinutesLabel = 'Длительность диагностики, мин'
export const diagnosticTermsLabel = 'Условия диагностики'
export const workingHoursHint =
  'Укажите интервалы через запятую, например 09:00-13:00, 14:00-18:00. Пустое поле оставляет день без записи.'
export const newerAuditLabel = 'Новые записи'
export const olderAuditLabel = 'Старые записи'
export const noAuditEntries = 'Операций пока нет.'
export const auditActorLabel = 'Инициатор'
export const auditTimeLabel = 'Время по Москве'
export const auditActionLabel = 'Действие'
export const auditChangesLabel = 'Изменения'
export const auditTargetLabel = 'Идентификатор записи'
export const auditActionLabels: Record<string, string> = {
  'subscription.recorded': 'Записана оплата подписки',
  'subscription.corrected': 'Исправлена оплата подписки',
  'subscription.refunded': 'Записан возврат оплаты',
  'subscription.voided': 'Аннулирована оплата подписки',
  'staff.created': 'Добавлена учётная запись',
  'staff.disabled': 'Учётная запись отключена',
  'master.created': 'Создан профиль мастера',
  'master.updated': 'Обновлён профиль мастера',
  'master.availability': 'Изменено расписание мастера',
  'invitation.issued': 'Выдано приглашение',
  'invitation.revoked': 'Приглашение отозвано',
  'invitation.redeemed': 'Мастер привязал приглашение',
  'price.position-saved': 'Позиция прайса сохранена',
  'price.published': 'Публикация прайса',
  'settings.updated': 'Обновлены настройки',
}
export const auditFieldLabels: Record<string, string> = {
  paymentId: 'Номер записи об оплате',
  startAt: 'Начало периода',
  endAt: 'Окончание периода',
  paidAt: 'Дата и время оплаты',
  at: 'Дата и время возврата',
  amount: 'Сумма',
  basis: 'Основание',
  reason: 'Причина',
  active: 'Активность позиции',
  version: 'Версия прайса',
  username: loginLabel,
  enabled: statusLabel,
  name: masterNameLabel,
  contactChanged: contactLabel,
  contactMethod: contactMethodLabel,
  diagnostic: diagnosticAccessLabel,
  verified: verifiedLabel,
  status: statusLabel,
  weekly: weeklyTitle,
  exceptions: exceptionsTitle,
  replaced: replaceInvitationLabel,
  expiresAt: invitationExpiresLabel,
  workingHours: workingHoursTitle,
  bookingDays: bookingDaysLabel,
  slotMinutes: slotMinutesLabel,
  diagnosticMinutes: diagnosticMinutesLabel,
  diagnosticTerms: diagnosticTermsLabel,
  ...catalogLabels,
}
export const yesLabel = 'Да'
export const noLabel = 'Нет'

export const cancelLabel = 'Отмена'
export const priceTitle = 'Прайс'
export const priceDraftTitle = 'Черновик'
export const pricePublishedTitle = 'Опубликовано'
export const priceNewPosition = 'Добавить позицию'
export const priceEditPosition = 'Редактировать'
export const pricePublishLabel = 'Опубликовать прайс'
export const pricePublishingLabel = 'Публикация…'
export const priceHistoryTitle = 'История публикаций'
export const priceVersionLabel = 'Версия'
export const priceNoVersion = 'Публикаций пока нет'
export const priceUnspecified = 'Не указано'
export const priceNoPositions = 'Позиций нет'
export const priceNoSearchResults = 'По заданным фильтрам позиций нет'
export const priceSearchLabel = 'Поиск по названию и применимости'
export const priceAllCategories = 'Все категории'
export const priceAllSpecializations = 'Все специализации'
export const priceUnnamedPosition = 'Позиция без названия'
export const priceArchived = 'В архиве'
export const priceArchiveStatus = 'Статус позиции'
export const diagnosticPublishHint =
  'Изменения условий диагностики вступят в силу после публикации прайса.'
export const priceActive = 'Активна'
export const priceDraftInvalid =
  'Заполните обязательные поля и проверьте диапазоны цен активных позиций.'
export const pricePositionInvalid = 'Проверьте поля и диапазоны цен'
export const priceCompare = 'Сравнить с публикацией'
export const priceViewPosition = 'Условия позиции'
export const priceBackLabel = 'К черновику прайса'
export const priceDiagnosticTitle = 'Диагностический выезд'
export const priceDiagnosticMissing = 'Условия диагностики не заданы'
export const pricePositionMissing = 'Позиции нет в публикации'
export const pricePositionChanged = 'Есть изменения'
export const priceTextLimits = { name: 120, unit: 80, description: 1000 }
export const priceFieldLabels = {
  name: 'Название работы',
  category: 'Категория',
  specialization: 'Специализация',
  unit: 'Единица расчёта',
  calculation: 'Параметр расчёта',
  min: 'Цена за единицу от, ₽',
  max: 'Цена за единицу до, ₽',
  trip: 'Условия выезда',
  tripMin: 'Стоимость выезда от, ₽',
  tripMax: 'Стоимость выезда до, ₽',
  materials: 'Материалы',
  minutes: 'Длительность за единицу, мин',
  description: 'Применимость',
  active: 'Архивировать позицию',
}
export const priceCalculationLabels = { fixed: 'Одна единица', quantity: 'Требуется количество' }
export const priceTripLabels = {
  included: 'Включён',
  separate: 'Отдельная плата',
  unknown: 'Уточняется',
}
export const priceMaterialsLabels = { included: 'Включены', separate: 'Оплачиваются отдельно' }
export const priceUpdatedAt = 'Обновлено по Москве'

export const subscriptionTitle = 'Пробная заявка и подписка'
export const subscriptionThrough = 'Оплачено до'
export const subscriptionMoscowTime = 'Даты и время указываются по Москве.'
export const subscriptionAddPayment = 'Записать оплату'
export const subscriptionEditPayment = 'Исправить оплату'
export const subscriptionRefundPayment = 'Записать возврат'
export const subscriptionVoidPayment = 'Аннулировать оплату'
export const subscriptionVoidWarning = 'Аннулированный период исключается из расчёта допуска.'
export const subscriptionVoided = 'Аннулирована'
export const subscriptionPaymentHistory = 'Оплаты'
export const subscriptionNoPayments = 'Оплат пока нет.'
export const subscriptionAmount = 'Сумма, ₽'
export const subscriptionPaidAt = 'Дата и время оплаты'
export const subscriptionRefundAt = 'Дата и время возврата'
export const subscriptionStart = 'Начало периода'
export const subscriptionEnd = 'Окончание периода'
export const subscriptionBasis = 'Основание записи'
export const subscriptionReason = 'Причина'
export const subscriptionTrialHistory = 'История пробного права'
export const subscriptionTrialOutcomes = {
  reserved: 'Зарезервировано',
  released: 'Освобождено',
  completed: 'Списано',
}
export const subscriptionAuditLink = 'Журнал операций'
