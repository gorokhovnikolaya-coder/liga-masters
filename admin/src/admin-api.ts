import { requestFailed } from './constants'

export const sessionEnded = 'liga:session-ended'

export class AdminRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function adminRequest<T>(
  path: string,
  method = 'GET',
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const hasBody = body !== undefined
  const response = await fetch('/api/v1/admin' + path, {
    method,
    signal,
    headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/session') {
      window.dispatchEvent(new Event(sessionEnded))
    }

    const data = (await response.json().catch(() => undefined)) as { error?: string } | undefined
    throw new AdminRequestError(response.status, data?.error ?? requestFailed)
  }

  return (response.status === 204 ? undefined : await response.json()) as T
}

export function messageForError(error: unknown) {
  return error instanceof AdminRequestError ? error.message : requestFailed
}
