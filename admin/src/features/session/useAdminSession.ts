import { useEffect, useState } from 'react'
import type { StaffAccount } from '../../../../server/src/admin/staff'
import { AdminRequestError, messageForError, sessionEnded } from '../../shared/api/admin-api'
import { useAdminAction } from '../../shared/api/admin-data'
import { readSession, signOut } from './api'

export function useAdminSession() {
  const [session, setSession] = useState<{
    account?: StaffAccount
    expired?: boolean
    error?: string
    ready: boolean
  }>({ ready: false })
  const [revision, setRevision] = useState(0)
  const logout = useAdminAction(false)

  useEffect(() => {
    const controller = new AbortController()
    const clearSession = () => setSession({ ready: true, expired: true })
    window.addEventListener(sessionEnded, clearSession)
    void readSession(controller.signal).then(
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

  function endSession() {
    void logout.run(async () => {
      await signOut()
      setSession({ ready: true })
    })
  }

  return {
    ...session,
    logout,
    endSession,
    retry: () => setRevision((value) => value + 1),
    startSession: (account: StaffAccount) => setSession({ account, ready: true }),
  }
}
