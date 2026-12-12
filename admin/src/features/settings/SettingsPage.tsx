import type { FormEvent } from 'react'
import type { CatalogEntry } from '../../../../server/src/admin/settings'
import {
  formatIntervals,
  parseIntervals,
  type Schedule,
} from '../../../../server/src/schedule/index'
import { AdminRequestError } from '../../shared/api/admin-api'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { readSettings, type SettingsDocument } from '../../shared/api/reference-data'
import {
  catalogLabels,
  diagnosticMinutesLabel,
  saveLabel,
  savingLabel,
  weekdayNames,
} from '../../shared/constants'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { saveSettings } from './api'
import {
  bookingDaysLabel,
  bookingTitle,
  catalogHint,
  catalogsTitle,
  diagnosticPublishHint,
  diagnosticTermsLabel,
  settingsTitle,
  slotMinutesLabel,
  workingHoursHint,
  workingHoursTitle,
  wrongCatalogFormat,
  wrongHoursFormat,
} from './constants'

const catalogs = Object.entries(catalogLabels) as [keyof typeof catalogLabels, string][]

function readCatalog(value: string): CatalogEntry[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [code, name, extra] = line.split('|').map((part) => part.trim())
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(code) || !name || extra !== undefined) {
        throw new AdminRequestError(400, wrongCatalogFormat)
      }
      return { code, name }
    })
}

function readWorkingHours(form: FormData) {
  const hours: Schedule = {}
  for (const [index] of weekdayNames.entries()) {
    const day = String(index + 1)
    const value = (form.get('day-' + day) as string).trim()
    if (!value) {
      continue
    }
    const intervals = parseIntervals(value)
    if (!intervals) {
      throw new AdminRequestError(400, wrongHoursFormat)
    }
    hours[day] = intervals
  }
  return hours
}

function SettingsForm({
  data,
  reload,
  operation,
}: {
  data: SettingsDocument
  reload: () => void
  operation: ReturnType<typeof useAdminAction>
}) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void operation.run(async () => {
      const fields = Object.fromEntries(
        catalogs.map(([field]) => [field, readCatalog(values.get(field) as string)]),
      ) as Record<keyof typeof catalogLabels, CatalogEntry[]>
      await saveSettings({
        ...fields,
        version: data.version,
        workingHours: readWorkingHours(values),
        bookingDays: Number(values.get('bookingDays')),
        slotMinutes: Number(values.get('slotMinutes')),
        diagnosticMinutes: Number(values.get('diagnosticMinutes')),
        diagnosticTerms: values.get('diagnosticTerms') as string,
      })
      reload()
    })
  }
  return (
    <form className="form-stack" onSubmit={save}>
      <section className="panel form-stack">
        <h2>{bookingTitle}</h2>
        <div className="form-grid">
          <label>
            {bookingDaysLabel}
            <input
              name="bookingDays"
              type="number"
              defaultValue={data.bookingDays}
              min={1}
              max={365}
              required
            />
          </label>
          <label>
            {slotMinutesLabel}
            <input
              name="slotMinutes"
              type="number"
              defaultValue={data.slotMinutes}
              min={1}
              max={1440}
              required
            />
          </label>
          <label>
            {diagnosticMinutesLabel}
            <input
              name="diagnosticMinutes"
              type="number"
              defaultValue={data.diagnosticMinutes}
              min={1}
              max={1440}
              required
            />
          </label>
          <label>
            {diagnosticTermsLabel}
            <textarea
              name="diagnosticTerms"
              defaultValue={data.diagnosticTerms}
              maxLength={2000}
              aria-describedby="diagnostic-publication"
            />
            <small id="diagnostic-publication">{diagnosticPublishHint}</small>
          </label>
        </div>
      </section>
      <section className="panel form-stack">
        <h2>{workingHoursTitle}</h2>
        <p className="muted" id="hours-hint">
          {workingHoursHint}
        </p>
        <div className="form-grid">
          {weekdayNames.map((day, index) => {
            const key = String(index + 1)
            return (
              <label key={day}>
                {day}
                <input
                  name={'day-' + key}
                  aria-describedby="hours-hint"
                  defaultValue={formatIntervals(data.workingHours[key] ?? [])}
                />
              </label>
            )
          })}
        </div>
      </section>
      <section className="panel form-stack">
        <h2>{catalogsTitle}</h2>
        <p className="muted" id="catalog-hint">
          {catalogHint}
        </p>
        <div className="form-grid">
          {catalogs.map(([field, label]) => (
            <label key={field}>
              {label}
              <textarea
                name={field}
                rows={4}
                aria-describedby="catalog-hint"
                defaultValue={data[field].map(({ code, name }) => code + ' | ' + name).join('\n')}
              />
            </label>
          ))}
        </div>
      </section>
      <RequestFeedback error={operation.error} reload={reload} />
      <div>
        <button className="primary" type="submit" disabled={operation.pending}>
          {operation.pending ? savingLabel : saveLabel}
        </button>
      </div>
    </form>
  )
}

export function SettingsPage() {
  const settings = useAdminData(readSettings)
  const operation = useAdminAction()
  return (
    <>
      <h1>{settingsTitle}</h1>
      <RequestFeedback error={settings.error} reload={settings.reload} />
      {settings.data ? (
        <SettingsForm
          key={settings.data.version}
          data={settings.data}
          reload={settings.reload}
          operation={operation}
        />
      ) : (
        !settings.error && <Loading />
      )}
    </>
  )
}
