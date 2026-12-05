import { createContext, useContext } from 'react'

export type Screen = 'home' | 'pack' | 'news' | 'settings'

export interface AppActions {
  screen: Screen
  navigate(screen: Screen): void
  /** Opens the Microsoft sign-in flow (browser + waiting screen). */
  loginMicrosoft(): Promise<void>
  /** Asks before an irreversible action; resolves true when confirmed. */
  confirm(options: ConfirmOptions): Promise<boolean>
}

export interface ConfirmOptions {
  title: string
  message: string
  confirm: string
  tone?: 'danger' | 'accent'
}

export const AppContext = createContext<AppActions | null>(null)

export function useApp(): AppActions {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp outside App')
  return value
}
