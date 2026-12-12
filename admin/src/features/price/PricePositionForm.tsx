import { useState, type FormEvent } from 'react'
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
  emptyLabel = priceUnspecified,
  onChange,
}: {
  name: string
  label: string
  entries: PriceAdminData['categories']
  value?: string
  emptyLabel?: string
  onChange?: (value: string) => void
}) {
  return (
    <label>
      {label}
      <select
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
    </label>
  )
}

function AmountInput({
  field,
  amount,
}: {
  field: 'min' | 'max' | 'tripMin' | 'tripMax'
  amount?: number | null
}) {
  return (
    <label>
      {priceFieldLabels[field]}
      <input
        name={field}
        type="number"
        min={0}
        max={maxPrice / 100}
        step="0.01"
        defaultValue={amount === null || amount === undefined ? '' : amount / 100}
      />
    </label>
  )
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
  const [trip, setTrip] = useState<PriceFields['trip']>(position?.trip ?? 'included')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const field = (name: keyof PriceFields) => ((form.get(name) as string | null) ?? '').trim()
    const amount = (name: 'min' | 'max' | 'tripMin' | 'tripMax') =>
      field(name) === '' ? null : Math.round(Number(field(name)) * 100)

    onSave({
      name: field('name'),
      category: field('category'),
      specialization: field('specialization'),
      unit: field('unit'),
      calculation: field('calculation') as PriceFields['calculation'],
      min: amount('min'),
      max: amount('max'),
      trip,
      tripMin: amount('tripMin'),
      tripMax: amount('tripMax'),
      materials: field('materials') as PriceFields['materials'],
      minutes: field('minutes') === '' ? null : Number(field('minutes')),
      description: field('description'),
      active: !form.has('archive'),
    })
  }

  return (
    <form className="panel form-stack" onSubmit={submit}>
      <fieldset className="form-grid" disabled={pending}>
        <label>
          {priceFieldLabels.name}
          <input
            autoFocus
            name="name"
            defaultValue={position?.name}
            maxLength={priceTextLimits.name}
          />
        </label>
        <CatalogSelect
          name="category"
          label={priceFieldLabels.category}
          entries={data.categories}
          value={position?.category}
        />
        <CatalogSelect
          name="specialization"
          label={priceFieldLabels.specialization}
          entries={data.specializations}
          value={position?.specialization}
        />
        <label>
          {priceFieldLabels.unit}
          <input name="unit" defaultValue={position?.unit} maxLength={priceTextLimits.unit} />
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
            name="minutes"
            type="number"
            min={1}
            max={1440}
            defaultValue={position?.minutes ?? ''}
          />
        </label>
        <AmountInput field="min" amount={position?.min} />
        <AmountInput field="max" amount={position?.max} />
        <label>
          {priceFieldLabels.trip}
          <select
            name="trip"
            value={trip}
            onChange={(event) => setTrip(event.target.value as PriceFields['trip'])}
          >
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
            <AmountInput field="tripMin" amount={position?.tripMin} />
            <AmountInput field="tripMax" amount={position?.tripMax} />
          </>
        )}
        <label>
          {priceFieldLabels.description}
          <textarea
            name="description"
            rows={2}
            defaultValue={position?.description}
            maxLength={priceTextLimits.description}
          />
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
