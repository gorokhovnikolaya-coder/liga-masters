import { priceErrors, type PriceErrors } from '../../../../server/src/price/validation'
import { useState } from 'react'
import {
  maxPrice,
  type PriceAdminData,
  type PriceFields,
  type PricePosition,
} from '../../../../server/src/price/types'
import { saveLabel, savingLabel } from '../../shared/constants'
import {
  cancelLabel,
  priceCalculationLabels,
  priceFieldLabels,
  priceErrorMessages,
  priceMaterialsLabels,
  priceTextLimits,
  priceTripLabels,
  priceUnspecified,
} from './constants'

export function CatalogSelect({
  name,
  label,
  entries,
  value,
  error,
  emptyLabel = priceUnspecified,
  onChange,
}: {
  name: string
  label: string
  entries: PriceAdminData['categories']
  value?: string
  error?: string
  emptyLabel?: string
  onChange?: (value: string) => void
}) {
  return (
    <label>
      {label}
      <select
        aria-invalid={!!error}
        name={name}
        defaultValue={value ?? ''}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      >
        <option value="">{emptyLabel}</option>
        {value && !entries.some(({ code }) => code === value) && (
          <option value={value}>{value}</option>
        )}
        {entries.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      {error && <small className="danger">{error}</small>}
    </label>
  )
}

function AmountInput({
  field,
  amount,
  error,
}: {
  field: 'min' | 'max' | 'tripMin' | 'tripMax'
  error?: string
  amount?: number | null
}) {
  return (
    <label>
      {priceFieldLabels[field]}
      <input
        aria-invalid={!!error}
        name={field}
        type="number"
        min={0}
        max={maxPrice / 100}
        step="0.01"
        defaultValue={amount === null || amount === undefined ? '' : amount / 100}
      />
      {error && <small className="danger">{error}</small>}
    </label>
  )
}

function readFields(element: HTMLFormElement): PriceFields {
  const form = new FormData(element)
  const field = (name: keyof PriceFields) => ((form.get(name) as string | null) ?? '').trim()
  const amount = (name: 'min' | 'max' | 'tripMin' | 'tripMax') =>
    field(name) === '' ? null : Math.round(Number(field(name)) * 100)

  return {
    name: field('name'),
    category: field('category'),
    specialization: field('specialization'),
    unit: field('unit'),
    calculation: field('calculation') as PriceFields['calculation'],
    min: amount('min'),
    max: amount('max'),
    trip: field('trip') as PriceFields['trip'],
    tripMin: amount('tripMin'),
    tripMax: amount('tripMax'),
    materials: field('materials') as PriceFields['materials'],
    minutes: field('minutes') === '' ? null : Number(field('minutes')),
    description: field('description'),
    active: !form.has('archive'),
  }
}

export function PricePositionForm({
  data,
  position,
  pending,
  onSave,
  onCancel,
}: {
  data: PriceAdminData
  position?: PricePosition
  pending: boolean
  onSave: (fields: PriceFields) => void
  onCancel: () => void
}) {
  const [fields, setFields] = useState<PriceFields | undefined>(position)
  const trip = fields?.trip ?? 'included'
  const errors: PriceErrors = fields ? priceErrors(fields, data) : {}
  function error(key: keyof PriceFields) {
    const code = errors[key]
    return code && priceErrorMessages[code]
  }

  return (
    <form
      className="panel form-stack"
      onChange={(event) => setFields(readFields(event.currentTarget))}
      onSubmit={(event) => {
        event.preventDefault()
        onSave(readFields(event.currentTarget))
      }}
    >
      <fieldset className="form-grid" disabled={pending}>
        <label>
          {priceFieldLabels.name}
          <input
            autoFocus
            aria-invalid={!!errors.name}
            name="name"
            defaultValue={position?.name}
            maxLength={priceTextLimits.name}
          />
          {errors.name && <small className="danger">{error('name')}</small>}
        </label>
        <CatalogSelect
          name="category"
          error={error('category')}
          label={priceFieldLabels.category}
          entries={data.categories}
          value={position?.category}
        />
        <CatalogSelect
          name="specialization"
          error={error('specialization')}
          label={priceFieldLabels.specialization}
          entries={data.specializations}
          value={position?.specialization}
        />
        <label>
          {priceFieldLabels.unit}
          <input
            aria-invalid={!!errors.unit}
            name="unit"
            defaultValue={position?.unit}
            maxLength={priceTextLimits.unit}
          />
          {errors.unit && <small className="danger">{error('unit')}</small>}
        </label>
        <label>
          {priceFieldLabels.calculation}
          <select name="calculation" defaultValue={position?.calculation ?? 'quantity'}>
            {Object.entries(priceCalculationLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {priceFieldLabels.minutes}
          <input
            aria-invalid={!!errors.minutes}
            name="minutes"
            type="number"
            min={1}
            max={1440}
            defaultValue={position?.minutes ?? ''}
          />
          {errors.minutes && <small className="danger">{error('minutes')}</small>}
        </label>
        <AmountInput field="min" error={error('min')} amount={position?.min} />
        <AmountInput field="max" error={error('max')} amount={position?.max} />
        <label>
          {priceFieldLabels.trip}
          <select name="trip" defaultValue={position?.trip ?? 'included'}>
            {Object.entries(priceTripLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {priceFieldLabels.materials}
          <select name="materials" defaultValue={position?.materials ?? 'separate'}>
            {Object.entries(priceMaterialsLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {trip === 'separate' && (
          <>
            <AmountInput field="tripMin" error={error('tripMin')} amount={fields?.tripMin} />
            <AmountInput field="tripMax" error={error('tripMax')} amount={fields?.tripMax} />
          </>
        )}
        <label>
          {priceFieldLabels.description}
          <textarea
            aria-invalid={!!errors.description}
            name="description"
            rows={2}
            defaultValue={position?.description}
            maxLength={priceTextLimits.description}
          />
          {errors.description && <small className="danger">{error('description')}</small>}
        </label>
        <label className="checkbox">
          <input type="checkbox" name="archive" defaultChecked={position?.active === false} />
          {priceFieldLabels.active}
        </label>
      </fieldset>
      <div className="form-actions">
        <button type="submit" className="primary" disabled={pending}>
          {pending ? savingLabel : saveLabel}
        </button>
        <button type="button" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </button>
      </div>
    </form>
  )
}
