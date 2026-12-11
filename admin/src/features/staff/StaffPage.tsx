import type { FormEvent } from 'react'
import type { StaffAccount } from '../../../../server/src/admin/staff'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { savingLabel, statusLabel } from '../../shared/constants'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { loginLabel, passwordLabel } from '../session/constants'
import { createStaff, disableStaff, listStaff } from './api'
import {
  createStaffLabel,
  disableStaffLabel,
  loginHint,
  passwordHint,
  staffDisabledLabel,
  staffEnabledLabel,
  staffTitle,
} from './constants'

export function StaffPage({ current }: { current: StaffAccount }) {
  const staff = useAdminData(listStaff)
  const operation = useAdminAction()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void operation.run(async () => {
      await createStaff({
        username: values.get('username') as string,
        password: values.get('password') as string,
      })
      form.reset()
      staff.reload()
    })
  }
  const disable = (id: string) => {
    void operation.run(async () => {
      await disableStaff(id)
      staff.reload()
    })
  }

  return (
    <>
      <h1>{staffTitle}</h1>
      <RequestFeedback error={staff.error} reload={staff.reload} />
      {staff.data && (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{loginLabel}</th>
                <th scope="col">{statusLabel}</th>
                <td />
              </tr>
            </thead>
            <tbody>
              {staff.data.map((account) => (
                <tr key={account.id}>
                  <th scope="row">{account.username}</th>
                  <td>{account.enabled ? staffEnabledLabel : staffDisabledLabel}</td>
                  <td>
                    {account.enabled && account.id !== current.id && (
                      <button
                        type="button"
                        onClick={() => disable(account.id)}
                        disabled={operation.pending}
                      >
                        {disableStaffLabel}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!staff.data && !staff.error && <Loading />}
      <form className="panel form-stack" onSubmit={submit}>
        <h2>{createStaffLabel}</h2>
        <div className="form-grid">
          <label>
            <span id="new-login-label">{loginLabel}</span>
            <input
              name="username"
              aria-labelledby="new-login-label"
              required
              pattern="[a-z0-9][a-z0-9_.\-]{2,63}"
              autoCapitalize="off"
              autoComplete="off"
              aria-describedby="new-login-hint"
            />
            <small id="new-login-hint">{loginHint}</small>
          </label>
          <label>
            <span id="new-password-label">{passwordLabel}</span>
            <input
              type="password"
              name="password"
              aria-labelledby="new-password-label"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              aria-describedby="new-password-hint"
            />
            <small id="new-password-hint">{passwordHint}</small>
          </label>
        </div>
        <RequestFeedback error={operation.error} saved={operation.saved} />
        <div>
          <button className="primary" type="submit" disabled={operation.pending}>
            {operation.pending ? savingLabel : createStaffLabel}
          </button>
        </div>
      </form>
    </>
  )
}
