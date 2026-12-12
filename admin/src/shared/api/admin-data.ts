import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { savedLabel } from '../constants'
import { messageForError } from './admin-api'

interface RequestState {
  pending: boolean
  error?: string
}

export function useAdminData<T>(load: (signal: AbortSignal, key: string) => Promise<T>, key = '') {
  const [state, setState] = useState<{
    data?: T
    error?: string
    revision?: number
    key?: string
  }>({})
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal, key).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ data, revision, key })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ error: messageForError(error), revision, key })
        }
      },
    )
    return () => controller.abort()
  }, [load, key, revision])

  return {
    data: state.data,
    error: state.error,
    loading: state.revision !== revision || state.key !== key,
    reload: () => setRevision((value) => value + 1),
  }
}

export function useAdminAction(notify = true) {
  const [state, setState] = useState<RequestState>({ pending: false })
  async function run(action: () => Promise<void>) {
    setState({ pending: true })
    try {
      await action()
      setState({ pending: false })
      if (notify) {
        toast.success(savedLabel)
      }
    } catch (error) {
      setState({ pending: false, error: messageForError(error) })
    }
  }

  return { ...state, run }
}
