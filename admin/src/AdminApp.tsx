import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useParams } from 'react-router'
import type { StaffAccount } from '../../server/src/admin/staff'
import { AdminRequestError, adminRequest, messageForError, sessionEnded } from './admin-api'
import { useAdminAction } from './admin-data'
import { AnalyticsPage } from './AnalyticsPage'
import { AuditPage } from './AuditPage'
import {
  adminNavigationLabel,
  analyticsText,
  appName,
  auditTitle,
  backToAdminLabel,
  loginLabel,
  mastersTitle,
  pageNotFoundTitle,
  passwordLabel,
  priceTitle,
  serverTitle,
  registryText,
  settingsTitle,
  signInLabel,
  signInTitle,
  signOutLabel,
  staffTitle,
} from './constants'
import { MasterPage } from './MasterPage'
import { MastersPage } from './MastersPage'
import { PricePage, PriceVersionPage } from './PricePage'
import { Loading, RequestFeedback } from './RequestFeedback'
import { RequestPage } from './RequestPage'
import { RequestRegistry } from './RequestRegistry'
import { ServerStatus } from './ServerStatus'
import { SettingsPage } from './SettingsPage'
import { StaffPage } from './StaffPage'

const links = [
  ['/requests', registryText.title],
  ['/masters', mastersTitle],
  ['/price', priceTitle],
  ['/analytics', analyticsText.title],
  ['/staff', staffTitle],
  ['/settings', settingsTitle],
  ['/audit', auditTitle],
  ['/server', serverTitle],
]

function SignIn({ onSignIn }: { onSignIn: (account: StaffAccount) => void }) {
  const operation = useAdminAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void operation.run(async () => {
      onSignIn(
        await adminRequest<StaffAccount>('/login', 'POST', {
          username: values.get('username'),
          password: values.get('password'),
        }),
      )
    })
  }

  return (
    <section className="sign-in">
      <h1>{signInTitle}</h1>
      <form className="panel form-stack" onSubmit={submit}>
        <label>
          {loginLabel}
          <input name="username" required autoComplete="username" autoCapitalize="off" />
        </label>
        <label>
          {passwordLabel}
          <input name="password" type="password" required autoComplete="current-password" />
        </label>
        <RequestFeedback error={operation.error} />
        <button className="primary" type="submit" disabled={operation.pending}>
          {signInLabel}
        </button>
      </form>
    </section>
  )
}

function MasterRoute() {
  return <MasterPage id={useParams().id} />
}

export function AdminApp() {
  const [session, setSession] = useState<{
    account?: StaffAccount
    error?: string
    ready: boolean
  }>({ ready: false })
  const [revision, setRevision] = useState(0)
  const logout = useAdminAction()

  useEffect(() => {
    const controller = new AbortController()
    const clearSession = () => setSession({ ready: true })
    window.addEventListener(sessionEnded, clearSession)
    void adminRequest<StaffAccount>('/session', 'GET', undefined, controller.signal).then(
      (account) => {
        if (!controller.signal.aborted) {
          setSession({ account, ready: true })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const message =
            error instanceof AdminRequestError && error.status === 401
              ? undefined
              : messageForError(error)
          setSession({ ready: true, error: message })
        }
      },
    )
    return () => {
      controller.abort()
      window.removeEventListener(sessionEnded, clearSession)
    }
  }, [revision])

  const { account, ready, error } = session
  const signOut = () => {
    void logout.run(async () => {
      await adminRequest('/logout', 'POST')
      setSession({ ready: true })
    })
  }
  return (
    <>
      <header className="top-bar">
        <div className="container top-bar-inner">
          <Link className="brand" to="/">
            {appName}
          </Link>
          {account && (
            <div className="session">
              <span>{account.username}</span>
              <button type="button" disabled={logout.pending} onClick={signOut}>
                {signOutLabel}
              </button>
            </div>
          )}
        </div>
      </header>
      {account && (
        <nav className="container nav" aria-label={adminNavigationLabel}>
          {links.map(([path, label]) => (
            <NavLink key={path} to={path}>
              {label}
            </NavLink>
          ))}
        </nav>
      )}
      <main className="container content">
        {!ready && <Loading />}
        {ready && error && (
          <RequestFeedback error={error} reload={() => setRevision((value) => value + 1)} />
        )}
        {ready && !error && !account && (
          <SignIn onSignIn={(account) => setSession({ account, ready: true })} />
        )}
        {account && (
          <>
            <RequestFeedback error={logout.error} />
            <Routes>
              <Route index element={<Navigate to="/requests" replace />} />
              <Route path="requests" element={<RequestRegistry />} />
              <Route path="requests/:id" element={<RequestPage />} />
              <Route path="masters" element={<MastersPage />} />
              <Route path="masters/new" element={<MasterPage />} />
              <Route path="masters/:id" element={<MasterRoute />} />
              <Route path="price" element={<PricePage />} />
              <Route path="price/versions/:version" element={<PriceVersionPage />} />
              <Route path="analytics" element={<AnalyticsPage />} />
              <Route path="staff" element={<StaffPage current={account} />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="server" element={<ServerStatus />} />
              <Route
                path="*"
                element={
                  <>
                    <h1>{pageNotFoundTitle}</h1>
                    <Link to="/">{backToAdminLabel}</Link>
                  </>
                }
              />
            </Routes>
          </>
        )}
      </main>
    </>
  )
}
