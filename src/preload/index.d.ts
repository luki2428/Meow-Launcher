import type { LauncherAPI } from '../shared/api'

declare global {
  interface Window {
    launcher: LauncherAPI
  }
}
