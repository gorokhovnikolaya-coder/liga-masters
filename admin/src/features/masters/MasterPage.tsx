import { SectionTabs } from '../../shared/ui/Tabs'
import { Badge } from '../../shared/ui/Badge'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import type { CatalogEntry, PilotSettings } from '../../../../server/src/admin/settings'
import type { MasterFields } from '../../../../server/src/masters/index'
import { formatIntervals, type Schedule } from '../../../../server/src/schedule/index'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import {
  readSettings,
  type MasterCard,
  type SettingsDocument,
} from '../../shared/api/reference-data'
import {
  catalogLabels,
  emptyCatalog,
  retryLabel,
  saveLabel,
  savingLabel,
  statusLabel,
  weekdayNames,
} from '../../shared/constants'
import { formatMoscowTime } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { MasterRequestHistory, useMasterHistory } from '../requests/MasterRequestHistory'
import { createMaster, issueInvitation, readMaster, revokeInvitation, updateMaster } from './api'
import {
  activationHint,
  masterTabs,
  inactiveHint,
  addMasterLabel,
  availabilityTitle,
  contactLabel,
  contactMethodLabel,
  contactMethods,
  dayOffLabel,
  diagnosticAccessLabel,
  exceptionsTitle,
  invitationExpiresLabel,
  invitationHelp,
  invitationMinutesLabel,
  invitationTitle,
  issueInvitationLabel,
  linkedLabel,
  masterNameLabel,
  masterProfileTitle,
  masterStatuses,
  mastersTitle,
  noAvailabilityLabel,
  replaceInvitationLabel,
  revokeInvitationLabel,
  unlinkedLabel,
  verifiedLabel,
  weeklyTitle,
} from './constants'
import { SubscriptionPanel } from './SubscriptionPanel'

function CatalogSelector({
  field,
  entries,
  selected,
}: {
  field: 'categories' | 'specializations' | 'zones'
  entries: CatalogEntry[]
  selected: string[]
}) {
  const entriesWithSelected = [
    ...entries,
    ...selected
      .filter((code) => !entries.some((entry) => entry.code === code))
      .map((code) => ({ code, name: code })),
  ]
  return (
    <fieldset className="catalog">
      <legend>{catalogLabels[field]}</legend>
      {entriesWithSelected.length === 0 && <small>{emptyCatalog}</small>}
      {entriesWithSelected.map(({ code, name }) => (
        <label className="checkbox" key={code}>
          <input
            type="checkbox"
            name={field}
            value={code}
            defaultChecked={selected.includes(code)}
          />
          {name}
        </label>
      ))}
    </fieldset>
  )
}

function MasterForm({
  card,
  settings,
  reload,
  operation,
}: {
  card?: MasterCard
  settings: PilotSettings
  reload?: () => void
  operation: ReturnType<typeof useAdminAction>
}) {
  const navigate = useNavigate()
  const [verified, setVerified] = useState(card?.verified ?? false)
  const [status, setStatus] = useState<MasterFields['status']>(card?.status ?? 'pending')
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const fields: MasterFields = {
      name: (values.get('name') as string).trim(),
      contact: (values.get('contact') as string).trim(),
      contactMethod: values.get('contactMethod') as MasterFields['contactMethod'],
      verified,
      diagnostic: values.has('diagnostic'),
      categories: values.getAll('categories') as string[],
      specializations: values.getAll('specializations') as string[],
      zones: values.getAll('zones') as string[],
      status,
    }
    void operation.run(async () => {
      if (card) {
        await updateMaster(card.id, { ...fields, version: card.version })
        reload?.()
      } else {
        const created = await createMaster(fields)
        void navigate('/masters/' + created.id, { replace: true })
      }
    })
  }

  return (
    <form className="panel form-stack" onSubmit={save}>
      {card && <h2>{masterProfileTitle}</h2>}
      <fieldset className="form-grid master-fields" disabled={operation.pending}>
        <label>
          {masterNameLabel}
          <input name="name" required maxLength={120} defaultValue={card?.name} />
        </label>
        <label>
          {contactLabel}
          <input name="contact" autoComplete="off" maxLength={120} defaultValue={card?.contact} />
        </label>
        <label>
          <span id="master-contact-method-label">{contactMethodLabel}</span>
          <select
            aria-labelledby="master-contact-method-label"
            name="contactMethod"
            defaultValue={card?.contactMethod ?? 'telegram'}
          >
            {Object.entries(contactMethods).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {card && (
          <label>
            <span id="master-status-label">{statusLabel}</span>
            <select
              aria-labelledby="master-status-label"
              value={status}
              onChange={(event) => setStatus(event.target.value as MasterFields['status'])}
            >
              {Object.entries(masterStatuses).map(([key, label]) => (
                <option
                  key={key}
                  value={key}
                  disabled={key === 'active' && (!card.linked || !verified)}
                >
                  {label}
                </option>
              ))}
            </select>
            {!card.linked && <small>{activationHint}</small>}
          </label>
        )}
        <label className="checkbox">
          <input type="checkbox" name="diagnostic" defaultChecked={card?.diagnostic} />
          {diagnosticAccessLabel}
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={verified}
            onChange={(event) => {
              setVerified(event.target.checked)
              if (!event.target.checked && status === 'active') {
                setStatus('paused')
              }
            }}
          />
          {verifiedLabel}
        </label>
        {(['categories', 'specializations', 'zones'] as const).map((field) => (
          <CatalogSelector
            key={field}
            field={field}
            entries={settings[field]}
            selected={card?.[field] ?? []}
          />
        ))}
      </fieldset>
      <RequestFeedback error={operation.error} reload={reload} />
      <div>
        <button type="submit" className="primary" disabled={operation.pending}>
          {operation.pending ? savingLabel : saveLabel}
        </button>
      </div>
    </form>
  )
}

function InvitationPanel({ card, reload }: { card: MasterCard; reload: () => void }) {
  const operation = useAdminAction()
  const [issued, setIssued] = useState<{ token: string; expiresAt: string }>()
  const expiresAt = card.invitationExpiresAt

  function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const minutes = Number(new FormData(event.currentTarget).get('minutes'))
    void operation.run(async () => {
      const result = await issueInvitation(card.id, minutes)
      setIssued(result)
      reload()
    })
  }

  function revoke() {
    if (!window.confirm(revokeInvitationLabel + '?')) {
      return
    }
    void operation.run(async () => {
      await revokeInvitation(card.id)
      setIssued(undefined)
      reload()
    })
  }

  return (
    <section className="panel form-stack">
      <h2>{invitationTitle}</h2>
      <p className="muted">{card.linked ? linkedLabel : unlinkedLabel}</p>
      {!card.linked && (
        <>
          {expiresAt && (
            <p>
              {invitationExpiresLabel}{' '}
              <time dateTime={expiresAt}>{formatMoscowTime(expiresAt)}</time>
            </p>
          )}
          {issued && issued.expiresAt === expiresAt && (
            <label>
              {invitationHelp}
              <input
                className="invite-code"
                readOnly
                value={'/start ' + issued.token}
                onFocus={(event) => event.target.select()}
              />
            </label>
          )}
          <form className="form-actions" onSubmit={issue}>
            <label>
              {invitationMinutesLabel}
              <input
                name="minutes"
                type="number"
                min={1}
                max={43200}
                required
                defaultValue={1440}
              />
            </label>
            <button type="submit" disabled={operation.pending}>
              {expiresAt ? replaceInvitationLabel : issueInvitationLabel}
            </button>
            {expiresAt && (
              <button type="button" onClick={revoke} disabled={operation.pending}>
                {revokeInvitationLabel}
              </button>
            )}
            <button type="button" onClick={reload}>
              {retryLabel}
            </button>
          </form>
        </>
      )}
      <RequestFeedback error={operation.error} reload={reload} />
    </section>
  )
}

function Availability({
  title,
  schedule,
  weekly,
}: {
  title: string
  schedule: Schedule
  weekly?: boolean
}) {
  const entries = Object.entries(schedule).sort(([first], [second]) => first.localeCompare(second))
  return (
    <div>
      <h3>{title}</h3>
      {entries.length === 0 ? (
        <p className="muted">{noAvailabilityLabel}</p>
      ) : (
        <dl className="schedule">
          {entries.map(([key, intervals]) => (
            <div key={key}>
              <dt>{weekly ? weekdayNames[Number(key) - 1] : key}</dt>
              <dd>{formatIntervals(intervals) || dayOffLabel}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function MasterPage({ id }: { id?: string }) {
  const settings = useAdminData(readSettings)
  const operation = useAdminAction()
  if (!id) {
    return (
      <>
        <Link className="back-link" to="/masters">
          {mastersTitle}
        </Link>
        <h1>{addMasterLabel}</h1>
        <RequestFeedback error={settings.error} reload={settings.reload} />
        {settings.data ? (
          <MasterForm settings={settings.data} operation={operation} />
        ) : (
          !settings.error && <Loading />
        )}
      </>
    )
  }
  return <ExistingMaster key={id} id={id} settings={settings} />
}

function ExistingMaster({
  id,
  settings,
}: {
  id: string
  settings: ReturnType<typeof useAdminData<SettingsDocument>>
}) {
  const operation = useAdminAction()
  const history = useMasterHistory(id)
  const { data: card, error, reload } = useAdminData(readMaster, id)
  return (
    <>
      <Link className="back-link" to="/masters">
        {mastersTitle}
      </Link>
      <div className="title-line">
        <h1>{card?.name ?? masterProfileTitle}</h1>
        {card && (
          <Badge tone={card.status === 'active' ? 'success' : 'warning'}>
            {masterStatuses[card.status]}
          </Badge>
        )}
      </div>
      {card && card.status !== 'active' && <p className="warning">{inactiveHint}</p>}
      <RequestFeedback error={error} reload={reload} />
      <RequestFeedback error={settings.error} reload={settings.reload} />
      {card ? (
        <SectionTabs
          label={masterProfileTitle}
          items={{
            [masterTabs.overview]: (
              <div className="form-stack">
                {settings.data && (
                  <MasterForm
                    key={card.version}
                    card={card}
                    settings={settings.data}
                    reload={reload}
                    operation={operation}
                  />
                )}
                <InvitationPanel card={card} reload={reload} />
              </div>
            ),
            [masterTabs.schedule]: (
              <section className="panel">
                <h2>{availabilityTitle}</h2>
                <div className="form-grid">
                  <Availability title={weeklyTitle} schedule={card.weekly} weekly />
                  <Availability title={exceptionsTitle} schedule={card.exceptions} />
                </div>
              </section>
            ),
            [masterTabs.requests]: <MasterRequestHistory history={history} />,
            [masterTabs.payments]: <SubscriptionPanel masterId={card.id} />,
            [masterTabs.offers]: <MasterRequestHistory history={history} offers />,
          }}
        />
      ) : (
        !error && <Loading />
      )}
    </>
  )
}
