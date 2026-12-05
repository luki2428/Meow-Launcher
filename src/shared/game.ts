export type GameState =
  | 'idle'
  | 'preparing'
  | 'installing-java'
  | 'installing-minecraft'
  | 'installing-loader'
  | 'updating-modpack'
  | 'launching'
  | 'running'
  | 'stopped'
  | 'error'
/** States between clicking GRAJ and the game process running. */
export const PREPARING_STATES: readonly GameState[] = [
  'preparing',
  'installing-java',
  'installing-minecraft',
  'installing-loader',
  'updating-modpack',
  'launching'
]
export interface LauncherProgress {
  stage:
    | 'auth'
    | 'java'
    | 'minecraft'
    | 'loader'
    | 'checking'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'launching'
    | 'running'
  progress?: number
  message: string
  currentFile?: string
  bytesPerSecond?: number
  /** Whole-operation counters, reported while the pack is downloading. */
  filesDone?: number
  filesTotal?: number
  bytesDone?: number
  bytesTotal?: number
}
export interface GameSnapshot {
  state: GameState
  progress?: LauncherProgress
  pid?: number
  startedAt?: number
  exitCode?: number | null
  error?: { code: string; message: string }
}
export interface LaunchOptions {
  accountId: string
  instanceId: string
  minMemoryMb: number
  maxMemoryMb: number
  serverAddress?: string
  /** Launch the installed pack without contacting the pack source (no internet / GitHub down). */
  offlinePack?: boolean
}
