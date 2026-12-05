import { createContext, useContext, useEffect, useState } from 'react'
import type { LauncherAPI } from '../../../shared/api'
import type { LauncherState } from '../../../shared/state'
import type { Result } from '../../../shared/types'

/** The preload bridge. Read lazily so the DEV mock can be installed before first use. */
export const api = (): LauncherAPI => window.launcher

export type ToastTone = 'danger' | 'success' | 'neutral'

export interface LauncherContextValue {
  state: LauncherState
  notify(message: string, tone?: ToastTone): void
  /** Awaits a bridge call; failures become a toast. Returns the data or undefined. */
  run<T>(call: Promise<Result<T>>, success?: string): Promise<T | undefined>
}

export const LauncherContext = createContext<LauncherContextValue | null>(null)

export function useLauncher(): LauncherContextValue {
  const value = useContext(LauncherContext)
  if (!value) throw new Error('useLauncher outside LauncherProvider')
  return value
}

/** Re-renders every `interval` ms; for clocks and "x s temu". */
export function useNow(interval = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(timer)
  }, [interval])
  return now
}
