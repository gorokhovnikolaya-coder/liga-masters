import { MaxMenuPage } from '../features/max-menu/MaxMenuPage'
import { Link, Navigate, Route, Routes, useParams } from 'react-router'
import type { StaffAccount } from '../../../server/src/admin/staff'
import { AnalyticsPage } from '../features/analytics/AnalyticsPage'
import { AuditPage } from '../features/audit/AuditPage'
import { MasterPage } from '../features/masters/MasterPage'
import { MastersPage } from '../features/masters/MastersPage'
import { PricePage, PriceVersionPage } from '../features/price/PricePage'
import { RequestPage } from '../features/requests/RequestPage'
import { RequestRegistry } from '../features/requests/RequestRegistry'
import { ServerStatus } from '../features/server-status/ServerStatus'
import { SettingsPage } from '../features/settings/SettingsPage'
import { StaffPage } from '../features/staff/StaffPage'
import { backToAdminLabel, pageNotFoundTitle } from './constants'

function MasterRoute() {
  return <MasterPage id={useParams().id} />
}

export function AdminRoutes({ account }: { account: StaffAccount }) {
  return (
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
      <Route path="max-menu" element={<MaxMenuPage />} />
      <Route path="audit" element={<AuditPage />} />
      <Route path="server" element={<ServerStatus />} />
      <Route
        path="*"
        element={
          <>
            <h1>404 · {pageNotFoundTitle}</h1>
            <Link to="/">{backToAdminLabel}</Link>
          </>
        }
      />
    </Routes>
  )
}
