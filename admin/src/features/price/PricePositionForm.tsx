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
  priceDescriptionHint,
  saveIncompleteDraft,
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
  required,
  emptyLabel = priceUnspecified,
  onChange,
}: {
  name: string
  label: string
  entries: PriceAdminData['categories']
  value?: string
  required?: boolean
  error?: string
  emptyLabel?: string
  onChange?: (value: string) => void
}) {
  return (
    <label>
      <span>{label}</span>
      <select
        required={required}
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
  required,
}: {
  field: 'min' | 'max' | 'tripMin' | 'tripMax'
  required?: boolean
  error?: string
  amount?: number | null
}) {
  return (
    <label>
      <span>{priceFieldLabels[field]}</span>
      <input
        required={required}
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
  const required = fields?.active ?? true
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
        const submitter = event.nativeEvent.submitter
        if (Object.keys(errors).length && !submitter?.hasAttribute('formnovalidate')) {
          return
        }

        // В неполном черновике допускаются пропуски, но не ошибки ввода чисел.
        for (const input of event.currentTarget.querySelectorAll<HTMLInputElement>(
          'input[type=number]:invalid',
        )) {
          if ((input.value || input.validity.badInput) && !input.reportValidity()) {
            return
          }
        }
        onSave(readFields(event.currentTarget))
      }}
    >
      <fieldset className="form-grid price-fields" disabled={pending}>
        <label>
          <span>{priceFieldLabels.name}</span>
          <input
            required={required}
            autoFocus
            aria-invalid={!!errors.name}
            name="name"
            defaultValue={position?.name}
            maxLength={priceTextLimits.name}
          />
          {errors.name && <small className="danger">{error('name')}</small>}
        </label>
        <CatalogSelect
          required={required}
          name="category"
          error={error('category')}
          label={priceFieldLabels.category}
          entries={data.categories}
          value={position?.category}
        />
        <CatalogSelect
          required={required}
          name="specialization"
          error={error('specialization')}
          label={priceFieldLabels.specialization}
          entries={data.specializations}
          value={position?.specialization}
        />
        <label>
          <span>{priceFieldLabels.unit}</span>
          <input
            required={required}
            aria-invalid={!!errors.unit}
            name="unit"
            defaultValue={position?.unit}
            maxLength={priceTextLimits.unit}
          />
          {errors.unit && <small className="danger">{error('unit')}</small>}
        </label>
        <label>
          <span>{priceFieldLabels.calculation}</span>
          <select
            required={required}
            name="calculation"
            defaultValue={position?.calculation ?? 'quantity'}
          >
            {Object.entries(priceCalculationLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{priceFieldLabels.minutes}</span>
          <input
            required={required}
            aria-invalid={!!errors.minutes}
            name="minutes"
            type="number"
            min={1}
            max={1440}
            defaultValue={position?.minutes ?? ''}
          />
          {errors.minutes && <small className="danger">{error('minutes')}</small>}
        </label>
        <AmountInput required={required} field="min" error={error('min')} amount={position?.min} />
        <AmountInput required={required} field="max" error={error('max')} amount={position?.max} />
        <label>
          <span>{priceFieldLabels.trip}</span>
          <select required={required} name="trip" defaultValue={position?.trip ?? 'included'}>
            {Object.entries(priceTripLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{priceFieldLabels.materials}</span>
          <select
            required={required}
            name="materials"
            defaultValue={position?.materials ?? 'separate'}
          >
            {Object.entries(priceMaterialsLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {trip === 'separate' && (
          <>
            <AmountInput
              required={required}
              field="tripMin"
              error={error('tripMin')}
              amount={fields?.tripMin}
            />
            <AmountInput
              required={required}
              field="tripMax"
              error={error('tripMax')}
              amount={fields?.tripMax}
            />
          </>
        )}
        <label>
          <span>{priceFieldLabels.description}</span>
          <textarea
            required={required}
            aria-describedby="price-description-hint"
            aria-invalid={!!errors.description}
            name="description"
            rows={2}
            defaultValue={position?.description}
            maxLength={priceTextLimits.description}
          />
          <small id="price-description-hint">{priceDescriptionHint}</small>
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
        {Object.keys(errors).length > 0 && (
          <button type="submit" formNoValidate disabled={pending}>
            {saveIncompleteDraft}
          </button>
        )}
        <button type="button" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </button>
      </div>
    </form>
  )
}
