import type { FormEvent } from 'react'
import type { StaffAccount } from '../../../../server/src/admin/staff'
import { useAdminAction } from '../../shared/api/admin-data'
import { RequestFeedback } from '../../shared/ui/RequestFeedback'
import { signIn } from './api'
import { loginLabel, passwordLabel, signInLabel, signInTitle } from './constants'

export function SignIn({ onSignIn }: { onSignIn: (account: StaffAccount) => void }) {
  const operation = useAdminAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void operation.run(async () => {
      onSignIn(
        await signIn({
          username: values.get('username') as string,
          password: values.get('password') as string,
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
