import { maxPrice } from '../price/types.ts'
import { passwordMaxLength, passwordMinLength, usernamePattern } from './staff.ts'

export function objectSchema(
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) {
  return { type: 'object', additionalProperties: false, properties, required }
}

export function stringSchema(maxLength: number, minLength = 1) {
  return { type: 'string', minLength, maxLength }
}

export function integerSchema(minimum: number, maximum: number) {
  return { type: 'integer', minimum, maximum }
}

const code = { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,63}$' }
const version = integerSchema(1, 2_147_483_647)
const flag = { type: 'boolean' }
const codes = { type: 'array', uniqueItems: true, maxItems: 200, items: code }
const catalog = {
  type: 'array',
  maxItems: 200,
  items: objectSchema({ code, name: { ...stringSchema(120), pattern: '\\S' } }),
}

export const idParams = objectSchema({
  id: { type: 'string', pattern: '^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' },
})
export const loginBody = objectSchema({
  username: { type: 'string', pattern: usernamePattern },
  password: stringSchema(passwordMaxLength),
})
export const staffBody = objectSchema({
  username: { type: 'string', pattern: usernamePattern },
  password: stringSchema(passwordMaxLength, passwordMinLength),
})
export const masterFields = {
  name: { ...stringSchema(120), pattern: '\\S' },
  contact: stringSchema(120, 0),
  contactMethod: { type: 'string', enum: ['telegram', 'phone'] },
  categories: codes,
  specializations: codes,
  zones: codes,
  diagnostic: flag,
  verified: flag,
  status: { type: 'string', enum: ['pending', 'active', 'paused'] },
}
export const masterBody = objectSchema(masterFields)
export const masterUpdateBody = objectSchema({ ...masterFields, version })
export const invitationBody = objectSchema({ minutes: integerSchema(1, 43_200) })
export const settingsBody = objectSchema({
  version,
  categories: catalog,
  specializations: catalog,
  zones: catalog,
  sources: catalog,
  workingHours: {
    type: 'object',
    maxProperties: 7,
    propertyNames: { pattern: '^[1-7]$' },
    additionalProperties: {
      type: 'array',
      maxItems: 24,
      items: objectSchema({ start: stringSchema(5, 5), end: stringSchema(5, 5) }),
    },
  },
  bookingDays: integerSchema(1, 365),
  slotMinutes: integerSchema(1, 1440),
  diagnosticMinutes: integerSchema(1, 1440),
  diagnosticTerms: stringSchema(2000, 0),
})

const priceAmount = { ...integerSchema(0, maxPrice), nullable: true }
const pricePositionBody = objectSchema({
  name: stringSchema(120, 0),
  category: { ...code, pattern: '^([a-z0-9][a-z0-9_-]{0,63})?$' },
  specialization: { ...code, pattern: '^([a-z0-9][a-z0-9_-]{0,63})?$' },
  unit: stringSchema(80, 0),
  calculation: { type: 'string', enum: ['fixed', 'quantity'] },
  min: priceAmount,
  max: priceAmount,
  trip: { type: 'string', enum: ['included', 'separate', 'unknown'] },
  tripMin: priceAmount,
  tripMax: priceAmount,
  materials: { type: 'string', enum: ['included', 'separate'] },
  minutes: { ...integerSchema(1, 1440), nullable: true },
  description: stringSchema(1000, 0),
  active: flag,
})
const revision = version
export const priceDraftBody = objectSchema(
  { revision, position: pricePositionBody, id: idParams.properties.id },
  ['revision', 'position'],
)
export const publishPriceBody = objectSchema({ revision, settingsVersion: version })
export const priceVersionParams = objectSchema({ version })
