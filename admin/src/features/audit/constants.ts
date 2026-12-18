import { catalogLabels, diagnosticMinutesLabel, statusLabel } from '../../shared/constants'
import {
  contactLabel,
  contactMethodLabel,
  diagnosticAccessLabel,
  exceptionsTitle,
  invitationExpiresLabel,
  masterNameLabel,
  replaceInvitationLabel,
  verifiedLabel,
  weeklyTitle,
} from '../masters/constants'
import { requestActionLabels, registryText } from '../requests/constants'
import { loginLabel } from '../session/constants'
import {
  bookingDaysLabel,
  diagnosticTermsLabel,
  slotMinutesLabel,
  workingHoursTitle,
} from '../settings/constants'

export const auditTitle = 'Журнал операций'
export const newerAuditLabel = 'Новые записи'
export const olderAuditLabel = 'Старые записи'
export const noAuditEntries = 'Операций пока нет.'
export const auditActorLabel = 'Инициатор'
export const auditTimeLabel = 'Время по Москве'
export const auditActionLabel = 'Действие'
export const auditChangesLabel = 'Изменения'
export const auditTargetLabel = 'Идентификатор записи'

export const auditChannelLabels = { telegram: 'Telegram', max: 'MAX' }

export const auditActionLabels: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(requestActionLabels).map(([key, label]) => ['request.' + key, label]),
  ),
  'analytics.expense_created': 'Внесён расход привлечения',
  'analytics.expense_updated': 'Исправлен расход привлечения',
  'subscription.recorded': 'Записана оплата подписки',
  'subscription.corrected': 'Исправлена оплата подписки',
  'subscription.refunded': 'Записан возврат оплаты',
  'subscription.voided': 'Аннулирована оплата подписки',
  'staff.created': 'Добавлена учётная запись',
  'staff.disabled': 'Учётная запись отключена',
  'master.created': 'Создан профиль мастера',
  'master.updated': 'Обновлён профиль мастера',
  'master.availability': 'Изменено расписание мастера',
  'master.max_link_issued': 'Выдана ссылка для подключения MAX',
  'master.max_linked': 'Подключён MAX',
  'master.offer_channel': 'Изменён канал предложений',
  'invitation.issued': 'Выдано приглашение',
  'invitation.revoked': 'Приглашение отозвано',
  'invitation.redeemed': 'Мастер привязал приглашение',
  'price.position-saved': 'Позиция прайса сохранена',
  'price.published': 'Публикация прайса',
  'settings.updated': 'Обновлены настройки',
  'max_menu.saved': 'Сохранён черновик меню MAX',
  'max_menu.published': 'Опубликовано меню MAX',
  'max_menu.rolled_back': 'Восстановлено меню MAX',
}

export const auditFieldLabels: Record<string, string> = {
  attemptId: 'Попытка поиска',
  masterId: registryText.master,
  offerId: 'Предложение',
  consent: registryText.consent,
  fields: 'Изменённые поля',
  result: registryText.result,
  previousResult: 'Предыдущий результат',
  correctedResult: 'Исправленный результат',
  price: registryText.price,
  paid: registryText.paid,
  termsChanged: registryText.termsChanged,
  method: registryText.method,
  channel: 'Канал предложений',
  day: 'Дата расхода',
  source: 'Источник',
  paymentId: 'Номер записи об оплате',
  startAt: 'Начало периода',
  endAt: 'Окончание периода',
  paidAt: 'Дата и время оплаты',
  at: 'Дата и время',
  amount: 'Сумма',
  basis: 'Основание',
  reason: 'Причина',
  active: 'Активность позиции',
  version: 'Версия',
  revision: 'Редакция черновика',
  previousVersion: 'Предыдущая версия',
  sourceVersion: 'Восстановлена версия',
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
