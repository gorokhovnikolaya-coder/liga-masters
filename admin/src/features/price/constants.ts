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
export const priceSearchLabel = 'Поиск по названию и описанию работы'
export const priceAllCategories = 'Все категории'
export const priceAllSpecializations = 'Все специализации'
export const priceUnnamedPosition = 'Позиция без названия'
export const priceArchived = 'В архиве'
export const priceArchiveStatus = 'Статус позиции'
export const priceActive = 'Активна'

export const priceDraftInvalid =
  'Заполните обязательные поля и проверьте диапазоны цен активных позиций.'

export const pricePositionInvalid = 'Проверьте поля'
export const priceErrorMessages = {
  required: 'Заполните для публикации',
  catalog: 'Выберите значение из списка',
  range: 'Цена «до» должна быть не ниже цены «от»',
}
export const priceCompare = 'Сравнить с публикацией'
export const priceViewPosition = 'Условия позиции'
export const priceBackLabel = 'К черновику прайса'
export const priceDiagnosticTitle = 'Диагностический выезд'
export const priceDiagnosticMissing = 'Условия диагностики не заданы'
export const pricePositionMissing = 'Позиции нет в публикации'
export const pricePositionChanged = 'Есть изменения'

export const priceTextLimits = { name: 120, unit: 80, description: 1000 }

export const priceDescriptionHint =
  'Укажите, что входит в стоимость и при каких условиях выполняется работа.'
export const saveIncompleteDraft = 'Сохранить неполный черновик'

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
  description: 'Описание работы',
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
export const priceTable = {
  range: 'Цена, ₽',
  minutes: 'мин',
  duration: 'Время, мин',
  confirm: 'Опубликовать новую версию прайса?',
  changes: 'Изменено позиций',
  diagnostic: 'Изменены условия диагностики',
  unchanged: 'Условия диагностики без изменений',
}

export const priceImportLabels = {
  upload: 'Загрузить CSV',
  pending: 'Загрузка…',
  added: 'Новых позиций',
  updated: 'Изменятся цены',
  unchanged: 'Без изменений',
  confirm:
    'Обновить черновик? Совпадения по названию и единице изменят только цены. Остальные позиции и публикация сохранятся.',
  saved: 'Черновик прайса обновлён',
  identical: 'Все цены совпадают с черновиком',
  size: 'Выберите непустой CSV в UTF-8 размером до 500 КБ.',
}
