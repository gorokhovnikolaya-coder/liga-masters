import { useEffect, useState } from 'react'
import { adminRequest, messageForError } from './admin-api'

interface RequestState {
  pending: boolean
  error?: string
  saved?: boolean
}

export function useAdminData<T>(path: string) {
  const [state, setState] = useState<{
    data?: T
    error?: string
    revision?: number
    path?: string
  }>({})
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void adminRequest<T>(path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ data, revision, path })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ error: messageForError(error), revision, path })
        }
      },
    )
    return () => controller.abort()
  }, [path, revision])

  return {
    data: state.data,
    error: state.error,
    loading: state.revision !== revision || state.path !== path,
    reload: () => setRevision((value) => value + 1),
  }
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
