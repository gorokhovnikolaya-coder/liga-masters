import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { PilotSettings } from '../../server/src/admin/settings'
import type { Expense } from '../../server/src/analytics/expenses'
import { unknownSourceFilter } from '../../server/src/analytics/constants'
import type { readAnalytics } from '../../server/src/analytics/index'
import { requestStatusLabels } from '../../server/src/requests/constants'
import { adminRequest } from './admin-api'
import { useAdminAction, useAdminData } from './admin-data'
import { analyticsText as copy, registryText, saveLabel, subscriptionAmount } from './constants'
import { formatMoscowTime, formatRubles } from './format'
import { Loading, RequestFeedback } from './RequestFeedback'

type Report = NonNullable<Awaited<ReturnType<typeof readAnalytics>>>
type Metric = [string, ReactNode]

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

function fraction(value: number, total: number) {
  return total ? `${percent.format(value / total)} (${value} / ${total})` : copy.noData
}

function money(amount: number | null) {
  return amount === null ? copy.noData : formatRubles(amount)
}

function channelName(channel: string) {
  return channel === 'telegram' ? 'Telegram' : channel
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
      day: values.get('day'),
      source: typeof source === 'string' ? source.trim() || null : null,
      amount: Math.round(Number(values.get('amount')) * 100),
    }
    void operation.run(async () => {
      const path = '/analytics/expenses'
      if (expense) {
        await adminRequest(path + '/' + expense.id, 'PUT', { ...fields, version: expense.version })
      } else {
        await adminRequest(path, 'POST', fields)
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
          {subscriptionAmount}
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
      <RequestFeedback saved={operation.saved} error={operation.error} reload={reload} />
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
                    {channelName(channel)} · {count}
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
                <th scope="row">{channelName(row.channel)}</th>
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
  const analytics = useAdminData<Report>('/analytics?' + params.toString())
  const settings = useAdminData<PilotSettings>('/settings')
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
      <h1>{copy.title}</h1>
      <form
        className="panel form-stack"
        key={`${params}:${report?.filters.from}:${report?.filters.to}`}
        onSubmit={filter}
      >
        <p className="muted">{copy.periodRule}</p>
        <div className="form-grid">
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
          <option value="telegram" label="Telegram" />
          <option value="test" label={copy.testChannel} />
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
        <div className="form-actions">
          <button type="submit" className="primary">
            {copy.apply}
          </button>
          <Link to="/analytics">{copy.reset}</Link>
          <button type="button" onClick={analytics.reload} disabled={analytics.loading}>
            {copy.refresh}
          </button>
        </div>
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
          <div className="form-grid">
            <section className="panel form-stack">
              <h2>{copy.requests}</h2>
              <p className="muted">{copy.requestsRule}</p>
              <Metrics
                rows={[
                  [copy.requestTotal, report.requests.total],
                  [
                    copy.completionRate,
                    fraction(report.requests.statuses.completed, report.requests.total),
                  ],
                  ...Object.entries(requestStatusLabels).map(([status, name]): Metric => [
                    name,
                    report.requests.statuses[status as keyof Report['requests']['statuses']],
                  ]),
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
