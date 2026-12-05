import type { CommunityEntry, EditionInfo, ServerStatus } from './community'
import type { GameSnapshot } from './game'
import type { McpStatus } from './mcp'
import type { UpdateState } from './update'
import type { LauncherSettings } from './types'

export type LoaderInfo =
  { type: 'vanilla' } | { type: 'fabric' | 'forge' | 'neoforge'; version: string }

export interface PackInfo {
  name: string | null
  version: string | null
  minecraft: string
  loader: LoaderInfo
  modCount: number
}

export interface OptionalModGroup {
  id: string
  name: string
  description: string
  default: boolean
  /** The user's choice, or the default when they never toggled it. */
  enabled: boolean
  /** Total download size of the group's files in bytes, when the manifest declares sizes. */
  size: number
}

/** Result of the read-only check made before the user clicks GRAJ. */
export type PackCheck =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'not-configured' }
  | { status: 'current'; version: string; checkedAt: number }
  | {
      status: 'update'
      installed: string | null
      latest: string
      files: number
      bytes: number
      checkedAt: number
    }
  | {
      status: 'error'
      message: string
      installed: string | null
      /** The installed pack can start without contacting the pack source. */
      canPlayOffline: boolean
      checkedAt: number
    }

export interface LauncherState {
  version: string
  settings: LauncherSettings
  memory: { min: number; max: number; step: number; totalMb: number }
  settingsWarning: string | null
  microsoftAvailable: boolean
  edition: EditionInfo
  /** Invite code of the community Discord (from config.json), or null to hide the button. */
  discord: string | null
  server: ServerStatus
  community: { news: CommunityEntry[]; changelog: CommunityEntry[]; warning: string | null }
  pack: {
    check: PackCheck
    info: PackInfo | null
    optional: OptionalModGroup[]
    userMods: number
    developer: boolean
  }
  game: GameSnapshot
  update: UpdateState
  mcp: McpStatus
}
