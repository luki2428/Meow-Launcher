export type AfterLaunch = 'keep' | 'minimize' | 'hide'
/** stable: only full releases. beta: also GitHub prereleases (vX.Y.Z-beta.N). */
export type UpdateChannel = 'stable' | 'beta'

export interface LauncherSettings {
  ram: number
  installationDirectory: string
  windowWidth: number
  windowHeight: number
  fullscreen: boolean
  userModsEnabled: boolean
  developerMode: boolean
  afterLaunch: AfterLaunch
  updateChannel: UpdateChannel
  optionalMods: Record<string, boolean>
  accounts: LauncherAccount[]
  selectedAccount: string | null
}

export type GamePreferences = Pick<
  LauncherSettings,
  'ram' | 'installationDirectory' | 'windowWidth' | 'windowHeight' | 'fullscreen'
> & { userModsEnabled?: boolean; afterLaunch?: AfterLaunch }

export interface OfflineAccount {
  id: string
  type: 'offline'
  username: string
  uuid: string
}
export interface MicrosoftAccount {
  id: string
  type: 'microsoft'
  username: string
  uuid: string
}
export type LauncherAccount = OfflineAccount | MicrosoftAccount

export type Result<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } }
