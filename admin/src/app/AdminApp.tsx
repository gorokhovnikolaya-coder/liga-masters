import {
  BarChart3,
  ChevronRight,
  ClipboardList,
  History,
  LogOut,
  Menu,
  MessageCircle,
  PanelLeft,
  Server,
  Settings,
  Tags,
  Users,
  UserRoundCog,
  Zap,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { Toaster } from 'sonner'
import { analyticsText } from '../features/analytics/constants'
import { auditTitle } from '../features/audit/constants'
import { mastersTitle } from '../features/masters/constants'
import { menuText } from '../features/max-menu/constants'
import { priceTitle } from '../features/price/constants'
import { registryText } from '../features/requests/constants'
import { serverTitle } from '../features/server-status/constants'
import { SignIn } from '../features/session/SignIn'
import { expiredLabel, signOutLabel } from '../features/session/constants'
import { useAdminSession } from '../features/session/useAdminSession'
import { settingsTitle } from '../features/settings/constants'
import { staffTitle } from '../features/staff/constants'
import { Drawer } from '../shared/ui/Drawer'
import { Loading, RequestFeedback } from '../shared/ui/RequestFeedback'
import { AdminRoutes } from './AdminRoutes'
import { adminNavigationLabel, appName, shellText as copy, pageNotFoundTitle } from './constants'

const groups = [
  [
    copy.work,
    [
      ['/requests', registryText.title, ClipboardList, copy.card],
      ['/masters', mastersTitle, Users, copy.profile],
      ['/price', priceTitle, Tags, copy.version],
    ],
  ],
  [copy.metrics, [['/analytics', analyticsText.title, BarChart3]]],
  [
    copy.administration,
    [
      ['/staff', staffTitle, UserRoundCog],
      ['/settings', settingsTitle, Settings],
      ['/max-menu', menuText.title, MessageCircle],
      ['/audit', auditTitle, History],
      ['/server', serverTitle, Server],
    ],
  ],
] as const

function Brand() {
  return (
    <div className="brand">
      <span>
        <Zap fill="currentColor" />
      </span>
      <strong>{appName}</strong>
    </div>
  )
}

export function AdminApp() {
  const { account, ready, error, logout, endSession, retry, startSession, expired } =
    useAdminSession()
  const [compact, setCompact] = useState(false)
  const menu = useRef<HTMLDialogElement>(null)
  const { pathname } = useLocation()
  const current = groups
    .flatMap(([, items]) => [...items])
    .find(([path]) => pathname === path || pathname.startsWith(path + '/'))
  if (!account) {
    return (
      <main className="login">
        <div className="panel form-stack">
          <Brand />
          {!ready ? (
            <Loading />
          ) : error ? (
            <RequestFeedback error={error} reload={retry} />
          ) : (
            <>
              {expired && <p role="alert">{expiredLabel}</p>}
              <SignIn onSignIn={startSession} />
            </>
          )}
        </div>
      </main>
    )
  }
  const navigation = (
    <>
      <nav aria-label={adminNavigationLabel}>
        {groups.map(([group, items]) => (
          <div key={group}>
            <h2>{group}</h2>
            {items.map(([path, label, Icon]) => (
              <NavLink
                key={path}
                to={path}
                title={label}
                aria-label={label}
                onClick={() => menu.current?.close()}
              >
                <Icon />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="session">
        <span className="avatar">{account.username[0].toUpperCase()}</span>
        <div>
          {account.username}
          <small>{copy.role}</small>
        </div>
        <button
          className="icon"
          title={signOutLabel}
          aria-label={signOutLabel}
          disabled={logout.pending}
          onClick={() => {
            menu.current?.close()
            endSession()
          }}
        >
          <LogOut />
        </button>
      </div>
    </>
  )
  return (
    <div className={compact ? 'shell compact' : 'shell'}>
      <aside className="sidebar">
        <Brand />
        {navigation}
      </aside>
      <Drawer ref={menu} title={appName}>
        {navigation}
      </Drawer>
      <header className="topbar">
        <button
          className="icon toggle"
          title={compact ? copy.expand : copy.collapse}
          onClick={() => setCompact(!compact)}
        >
          <PanelLeft />
        </button>
        <button
          className="icon mobile-menu"
          aria-label={copy.menu}
          onClick={() => menu.current?.showModal()}
        >
          <Menu />
        </button>
        {current && pathname !== current[0] && current[3] ? (
          <>
            <Link to={current[0]}>{current[1]}</Link>
            <ChevronRight />
            {current[3]}
          </>
        ) : (
          (current?.[1] ?? pageNotFoundTitle)
        )}
      </header>
      <main className="content">
        <RequestFeedback error={logout.error} />
        <AdminRoutes account={account} />
      </main>
      <Toaster position="bottom-right" duration={3000} />
    </div>
  )
}
