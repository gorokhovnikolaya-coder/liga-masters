import { useEffect, useState } from 'react'
import { adminRequest, messageForError } from './admin-api'

interface RequestState {
  pending: boolean
  error?: string
  saved?: boolean
}

export function useAdminData<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string }>({})
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void adminRequest<T>(path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ data })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ error: messageForError(error) })
        }
      },
    )
    return () => controller.abort()
  }, [path, revision])

  return { ...state, reload: () => setRevision((value) => value + 1) }
}

export function useAdminAction() {
  const [state, setState] = useState<RequestState>({ pending: false })
  async function run(action: () => Promise<void>) {
    setState({ pending: true })
    try {
      await action()
      setState({ pending: false, saved: true })
    } catch (error) {
      setState({ pending: false, error: messageForError(error) })
    }
  }

  return { ...state, run }
}
