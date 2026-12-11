import { Link, NavLink } from 'react-router'
import { analyticsText } from '../features/analytics/constants'
import { auditTitle } from '../features/audit/constants'
import { mastersTitle } from '../features/masters/constants'
import { priceTitle } from '../features/price/constants'
import { registryText } from '../features/requests/constants'
import { serverTitle } from '../features/server-status/constants'
import { signOutLabel } from '../features/session/constants'
import { SignIn } from '../features/session/SignIn'
import { useAdminSession } from '../features/session/useAdminSession'
import { settingsTitle } from '../features/settings/constants'
import { staffTitle } from '../features/staff/constants'
import { Loading, RequestFeedback } from '../shared/ui/RequestFeedback'
import { AdminRoutes } from './AdminRoutes'
import { adminNavigationLabel, appName } from './constants'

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

export function AdminApp() {
  const { account, ready, error, logout, endSession, retry, startSession } = useAdminSession()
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
              <button type="button" disabled={logout.pending} onClick={endSession}>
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
        {ready && error && <RequestFeedback error={error} reload={retry} />}
        {ready && !error && !account && <SignIn onSignIn={startSession} />}
        {account && (
          <>
            <RequestFeedback error={logout.error} />
            <AdminRoutes account={account} />
          </>
        )}
      </main>
    </>
  )
}
