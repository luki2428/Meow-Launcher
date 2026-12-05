import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { LauncherState } from '../../../shared/state'
import type { Result } from '../../../shared/types'
import { api, LauncherContext, type ToastTone } from '../lib/launcher'

interface Toast {
  id: number
  message: string
  tone: ToastTone
}

let nextToast = 0

/** Holds the one LauncherState pushed by main and the toast queue. */
export function LauncherProvider({
  children,
  fallback
}: {
  children: ReactNode
  fallback: ReactNode
}): React.JSX.Element {
  const [state, setState] = useState<LauncherState | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])

  useEffect(() => {
    let alive = true
    const off = api().onState((next) => {
      if (alive) setState(next)
    })
    // A push may already have arrived; never replace it with the older snapshot.
    void api()
      .getState()
      .then((initial) => {
        if (alive) setState((current) => current ?? initial)
      })
    return () => {
      alive = false
      off()
    }
  }, [])

  const notify = useCallback((message: string, tone: ToastTone = 'danger') => {
    const id = ++nextToast
    setToasts((current) => [...current.slice(-2), { id, message, tone }])
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 6000)
  }, [])

  const run = useCallback(
    async <T,>(call: Promise<Result<T>>, success?: string): Promise<T | undefined> => {
      try {
        const result = await call
        if (!result.ok) {
          notify(result.error.message)
          return undefined
        }
        if (success) notify(success, 'success')
        return result.data
      } catch {
        notify('Launcher nie odpowiedział. Uruchom go ponownie.')
        return undefined
      }
    },
    [notify]
  )

  const value = useMemo(() => (state ? { state, notify, run } : null), [state, notify, run])
  if (!value) return <>{fallback}</>
  return (
    <LauncherContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </LauncherContext.Provider>
  )
}
