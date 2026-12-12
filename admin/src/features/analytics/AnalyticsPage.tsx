import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { unknownSourceFilter } from '../../../../server/src/analytics/constants'
import type { Expense } from '../../../../server/src/analytics/expenses'
import { requestStatusLabels } from '../../../../server/src/requests/constants'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { readSettings } from '../../shared/api/reference-data'
import {
  amountRublesLabel,
  channelLabels,
  filterLabel,
  requestFilterLabels as registryText,
  saveLabel,
} from '../../shared/constants'
import { formatChannel, formatMoscowTime, formatRubles } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { correctExpense, readReport, recordExpense, type Report } from './api'
import { analyticsText as copy } from './constants'

type Metric = [string, ReactNode]

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

function fraction(value: number, total: number) {
  return total ? `${percent.format(value / total)} (${value} / ${total})` : copy.noData
}

function money(amount: number | null) {
  return amount === null ? copy.noData : formatRubles(amount)
}

function Metrics({ rows }: { rows: Metric[] }) {
  return (
    <dl className="analytics-metrics">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function AnalyticsTable({
  title,
  columns,
  children,
}: {
  title: string
  columns: string[]
  children: ReactNode
}) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
      <table aria-label={title}>
        <thead>
          <tr>
            {columns.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function ExpenseForm({
  expense,
  day,
  reload,
}: {
  expense?: Expense
  day: string
  reload: () => void
}) {
  const operation = useAdminAction()

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const source = values.get('source')
    const fields = {
      day: values.get('day') as string,
      source: typeof source === 'string' ? source.trim() || null : null,
      amount: Math.round(Number(values.get('amount')) * 100),
    }
    void operation.run(async () => {
      if (expense) {
        await correctExpense(expense.id, { ...fields, version: expense.version })
      } else {
        await recordExpense(fields)
        form.reset()
      }
      reload()
    })
  }

  return (
    <form className="form-stack" onSubmit={save}>
      <div className="form-grid">
        <label>
          {copy.expenseDay}
          <input required name="day" type="date" defaultValue={expense?.day ?? day} />
        </label>
        <label>
          {copy.sourceCode}
          <input
            name="source"
            list="analytics-source-codes"
            pattern="[a-z0-9][a-z0-9_\x2d]{0,63}"
            defaultValue={expense?.source ?? ''}
            placeholder={copy.unknownSource}
          />
        </label>
        <label>
          {amountRublesLabel}
          <input
            required
            name="amount"
            type="number"
            min="0"
            max="21474836.47"
            step="0.01"
            defaultValue={expense ? expense.amount / 100 : undefined}
          />
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="primary" disabled={operation.pending}>
          {saveLabel}
        </button>
      </div>
      <RequestFeedback error={operation.error} reload={reload} />
    </form>
  )
}

function Acquisition({
  report,
  sources,
  reload,
}: {
  report: Report
  sources: Map<string, string>
  reload: () => void
}) {
  const sourceName = (code: string | null) =>
    code ? (sources.get(code) ?? code) : copy.unknownSource
  return (
    <section className="panel form-stack">
      <h2>{copy.acquisition}</h2>
      <p className="muted">{copy.acquisitionRule}</p>
      {report.acquisition.length ? (
        <AnalyticsTable
          title={copy.acquisition}
          columns={[
            registryText.source,
            copy.costPerRequest,
            copy.requestTotal,
            copy.expenses,
            registryText.channel,
          ]}
        >
          {report.acquisition.map((row) => (
            <tr key={row.source ?? unknownSourceFilter}>
              <th scope="row">{sourceName(row.source)}</th>
              <td>{money(row.costPerRequest)}</td>
              <td>{row.requests}</td>
              <td>{money(row.expenses)}</td>
              <td>
                {Object.entries(row.channels).map(([channel, count]) => (
                  <div key={channel}>
                    {formatChannel(channel)} · {count}
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </AnalyticsTable>
      ) : (
        <p>{copy.noData}</p>
      )}
      {report.acquisitionByChannel.length > 0 && (
        <>
          <h3>{copy.acquisitionChannels}</h3>
          <p className="muted">{copy.channelCostRule}</p>
          <AnalyticsTable
            title={copy.acquisitionChannels}
            columns={[registryText.channel, copy.costPerRequest, copy.requestTotal]}
          >
            {report.acquisitionByChannel.map((row) => (
              <tr key={row.channel}>
                <th scope="row">{formatChannel(row.channel)}</th>
                <td>{money(row.costPerRequest)}</td>
                <td>{row.requests}</td>
              </tr>
            ))}
          </AnalyticsTable>
        </>
      )}
      <datalist id="analytics-source-codes">
        {Array.from(sources, ([code, name]) => (
          <option key={code} value={code} label={name} />
        ))}
      </datalist>
      <details>
        <summary>{copy.addExpense}</summary>
        <ExpenseForm day={report.filters.to} reload={reload} />
      </details>
      {report.expenses.length > 0 && (
        <details>
          <summary>{copy.editExpenses}</summary>
          <div className="form-stack">
            {report.expenses.map((expense) => (
              <details key={expense.id}>
                <summary>
                  {expense.day} · {sourceName(expense.source)} · {money(expense.amount)}
                </summary>
                <ExpenseForm
                  key={expense.version}
                  expense={expense}
                  day={report.filters.to}
                  reload={reload}
                />
              </details>
            ))}
          </div>
        </details>
      )}
    </section>
  )
}

function Subscriptions({ subscriptions }: { subscriptions: Report['subscriptions'] }) {
  const [masterId, setMasterId] = useState('')
  const metrics = subscriptions.masters.find(({ id }) => id === masterId) ?? subscriptions.total
  return (
    <section className="panel form-stack">
      <h2>{copy.subscriptions}</h2>
      <p className="muted">{copy.subscriptionRule}</p>
      <label>
        {registryText.master}
        <select value={masterId} onChange={(event) => setMasterId(event.target.value)}>
          <option value="">{copy.allMasters}</option>
          {subscriptions.masters.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <Metrics
        rows={[
          [copy.firstPayment, fraction(metrics.firstPayments, metrics.trials)],
          [copy.renewal, fraction(metrics.renewed, metrics.expired)],
          [copy.active, metrics.active],
          [copy.net, money(metrics.net)],
          [copy.payments, money(metrics.payments)],
          [copy.refunds, money(metrics.refunds)],
          [copy.lateRefunds, `${metrics.lateCount} · ${money(metrics.lateAmount)}`],
        ]}
      />
    </section>
  )
}

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams()
  const analytics = useAdminData(readReport, params.toString())
  const settings = useAdminData(readSettings)
  const report = analytics.data
  const sources = new Map(settings.data?.sources.map(({ code, name }) => [code, name]))
  for (const { source } of report?.acquisition ?? []) {
    if (source && !sources.has(source)) {
      sources.set(source, source)
    }
  }
  const selectedSource = params.get('source')
  if (selectedSource && selectedSource !== unknownSourceFilter && !sources.has(selectedSource)) {
    sources.set(selectedSource, selectedSource)
  }

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value) {
        next.set(name, value)
      }
    }
    setParams(next)
  }

  return (
    <div className="form-stack analytics-page">
      <div className="page-heading">
        <h1>{copy.title}</h1>
        <button type="button" onClick={analytics.reload} disabled={analytics.loading}>
          {copy.refresh}
        </button>
      </div>
      <RequestFeedback error={settings.error} reload={settings.reload} />
      <form
        className="panel form-stack filters"
        key={`${params}:${report?.filters.from}:${report?.filters.to}`}
        onSubmit={filter}
      >
        <div className="form-actions">
          <label>
            {registryText.from}
            <input
              name="from"
              type="date"
              defaultValue={params.get('from') ?? report?.filters.from}
            />
          </label>
          <label>
            {registryText.to}
            <input name="to" type="date" defaultValue={params.get('to') ?? report?.filters.to} />
          </label>
          <button type="submit" className="primary">
            {copy.apply}
          </button>
          <Link to="/analytics">{copy.reset}</Link>
        </div>
        <details open={['source', 'channel', 'zone', 'category'].some((key) => params.has(key))}>
          <summary>{filterLabel}</summary>
          <div className="form-grid">
            <label>
              {registryText.channel}
              <input
                name="channel"
                list="analytics-channels"
                pattern="[a-z0-9][a-z0-9_\x2d]{0,63}"
                defaultValue={params.get('channel') ?? ''}
              />
            </label>
            <label>
              {registryText.source}
              <select name="source" defaultValue={selectedSource ?? ''}>
                <option value="">{registryText.all}</option>
                <option value={unknownSourceFilter}>{copy.unknownSource}</option>
                {Array.from(sources, ([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {registryText.zone}
              <input
                name="zone"
                list="analytics-zones"
                pattern="[a-z0-9][a-z0-9_\x2d]{0,63}"
                defaultValue={params.get('zone') ?? ''}
              />
            </label>
            <label>
              {registryText.category}
              <input
                name="category"
                list="analytics-categories"
                pattern="[a-z0-9][a-z0-9_\x2d]{0,63}"
                defaultValue={params.get('category') ?? ''}
              />
            </label>
          </div>
          <datalist id="analytics-channels">
            {Object.entries(channelLabels).map(([code, label]) => (
              <option key={code} value={code} label={label} />
            ))}
          </datalist>
          <datalist id="analytics-zones">
            {settings.data?.zones.map(({ code, name }) => (
              <option key={code} value={code} label={name} />
            ))}
          </datalist>
          <datalist id="analytics-categories">
            {settings.data?.categories.map(({ code, name }) => (
              <option key={code} value={code} label={name} />
            ))}
          </datalist>
        </details>
        <small>{copy.periodRule}</small>
      </form>
      {analytics.loading ? (
        <Loading />
      ) : (
        <RequestFeedback error={analytics.error} reload={analytics.reload} />
      )}
      {!analytics.loading && report && (
        <>
          <p className="muted">
            {report.filters.from} — {report.filters.to} · {copy.updated}{' '}
            {formatMoscowTime(report.updatedAt)}
          </p>
          <div className="panel highlights">
            <Metrics
              rows={[
                [copy.requestTotal, report.requests.total],
                [copy.completedCount, report.requests.statuses.completed],
                [
                  copy.completionRate,
                  fraction(report.requests.statuses.completed, report.requests.total),
                ],
                [copy.sentOffers, report.workload.reduce((sum, row) => sum + row.sent, 0)],
                [copy.activeSubscriptions, report.subscriptions.total.active],
                [
                  copy.expenses,
                  report.expenses.length
                    ? money(report.expenses.reduce((sum, row) => sum + row.amount, 0))
                    : copy.noData,
                ],
              ]}
            />
          </div>
          <div className="form-grid report-grid">
            <section className="panel form-stack">
              <h2>{copy.requests}</h2>
              <p className="muted">{copy.requestsRule}</p>
              <div className="distribution">
                {Object.entries(requestStatusLabels).map(([status, name]) => {
                  const count =
                    report.requests.statuses[status as keyof Report['requests']['statuses']]
                  return (
                    <div key={status}>
                      <span>{name}</span>
                      <progress aria-label={name} max={report.requests.total || 1} value={count} />
                      <strong>{count}</strong>
                    </div>
                  )
                })}
              </div>
              <Metrics
                rows={[
                  [copy.paid, report.requests.paid],
                  [copy.unknownPayment, report.requests.unknownPayment],
                ]}
              />
            </section>
            <section className="panel form-stack">
              <h2>{copy.assignmentAndEstimate}</h2>
              <Metrics
                rows={[
                  [
                    copy.median,
                    report.requests.medianMinutes === null
                      ? copy.noData
                      : number.format(report.requests.medianMinutes),
                  ],
                  [copy.withoutAssignment, report.requests.withoutAssignment],
                  [copy.redirected, fraction(report.timeout.redirected, report.timeout.closed)],
                  [
                    copy.accuracy,
                    fraction(report.requests.withinEstimate, report.requests.comparable),
                  ],
                  [copy.withoutEstimate, report.requests.withoutEstimate],
                  [copy.unknownPrice, report.requests.unknownPrice],
                ]}
              />
              <p className="muted">{copy.assignmentRule}</p>
              <p className="muted">{copy.estimateRule}</p>
            </section>
          </div>
          <Acquisition report={report} sources={sources} reload={analytics.reload} />
          <section className="panel form-stack">
            <h2>{copy.workload}</h2>
            <p className="muted">{copy.workloadRule}</p>
            {report.workload.length ? (
              <AnalyticsTable
                title={copy.workload}
                columns={[
                  registryText.master,
                  copy.sent,
                  copy.accepted,
                  copy.confirmed,
                  copy.completed,
                  copy.declined,
                ]}
              >
                {report.workload.map((master) => (
                  <tr key={master.id}>
                    <th scope="row">
                      <Link to={`/masters/${master.id}`}>{master.name}</Link>
                    </th>
                    <td>{master.sent}</td>
                    <td>{master.accepted}</td>
                    <td>{master.confirmed}</td>
                    <td>{master.completed}</td>
                    <td>{master.declined}</td>
                  </tr>
                ))}
              </AnalyticsTable>
            ) : (
              <p>{copy.noData}</p>
            )}
          </section>
          <Subscriptions subscriptions={report.subscriptions} />
        </>
      )}
    </div>
  )
}
