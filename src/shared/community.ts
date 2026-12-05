export interface ServerStatus {
  status: 'unknown' | 'online' | 'offline'
  message: string
  players?: number
  maxPlayers?: number
  /** Names from the Server List Ping sample; servers may hide or truncate it. */
  sample?: string[]
  ping?: number
  version?: string
}
export interface CommunityEntry {
  id: string
  date: string
  title: string
  body: string
}
export interface CommunityContent {
  news: CommunityEntry[]
  changelog: CommunityEntry[]
  warning: string | null
}

export type EditionStatus = 'active' | 'maintenance' | 'coming-soon' | 'ended'
export interface EditionInfo {
  /** Big title on the home screen, e.g. the server name. */
  title: string
  /** Small line above the title, e.g. the season. */
  name: string
  status: EditionStatus
  playEnabled: boolean
  message: string
}
