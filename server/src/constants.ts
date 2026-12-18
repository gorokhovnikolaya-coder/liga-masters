export const databaseUrlRequiredMessage = 'Задайте DATABASE_URL'
export const databasePortInvalidMessage = 'Недопустимый LIGA_DB_PORT'
export const apiPortInvalidMessage = 'Недопустимый LIGA_API_PORT'
export const telegramBotTokenInvalidMessage = 'Укажите действительный TELEGRAM_BOT_TOKEN'
export const telegramWebhookSecretInvalidMessage = 'Укажите действительный TELEGRAM_WEBHOOK_SECRET'

export const invalidRequestMessage = 'Некорректный запрос'
export const serviceUnavailableMessage = 'Сервис временно недоступен'
export const webhookAccessDeniedMessage = 'Доступ запрещён'

export const welcomeDialogMessage = 'Лига мастеров — услуги электриков в Смоленске.'
export const startDialogPrompt = 'Чтобы начать диалог, отправьте /start.'

export const staffCredentialsRequired = 'Укажите логин и пароль первого администратора'
export const firstStaffCreated = 'Учётная запись первого администратора создана'
export const firstStaffNotCreated =
  'Администратор уже создан или учётные данные не соответствуют требованиям'

export const staffSignInRequired = 'Войдите в админку'
export const staffSignInRejected = 'Неверный логин или пароль'
export const adminRecordMissing = 'Запись не найдена'
export const adminConflict = 'Действие недоступно для текущего состояния. Обновите данные.'
export const adminCannotDisableSelf = 'Текущую учётную запись может отключить другой сотрудник'

export const priceDraftInvalid =
  'Заполните обязательные поля и проверьте диапазоны цен активных позиций.'

export const subscriptionPeriodConflict =
  'Проверьте границы периода, сумму возврата и актуальность записи об оплате.'
export const subscriptionRenewalStart = 'Начало продления по московскому времени — '
export const maxBotConfigInvalidMessage = 'Укажите ID и токен бота MAX.'
export const maxWebhookSecretInvalidMessage = 'Укажите допустимый секрет вебхука MAX.'

export const priceCsv = {
  header: [
    'Название работы',
    'Единица расчёта',
    'Цена от',
    'Цена до',
    'Минуты',
    'Описание работы',
    'Активна',
  ],
  active: 'да',
  archived: 'нет',
  format: 'Нужен CSV в UTF-8 с разделителем «;» и заголовками шаблона.',
  empty: 'В файле нет позиций.',
  row: 'Строка ',
  duplicate: 'название и единица повторяются в файле или неоднозначны в черновике.',
  fields: 'проверьте название, единицу и описание работы.',
  amount:
    'укажите цены от 0 до 10 000 000 ₽ с точностью до копеек. Цена «до» должна быть не ниже цены «от».',
  minutes: 'укажите целое число минут от 1 до 1440.',
  status: 'в столбце «Активна» укажите «да» или «нет».',
}
