import type { DeveloperPackInfo, DeveloperPackOptions } from './developer'
import type { McpClient } from './mcp'
import type { LauncherState } from './state'
import type {
  GamePreferences,
  LauncherAccount,
  LauncherSettings,
  Result,
  UpdateChannel
} from './types'

/** Everything the renderer may ask of the main process. Nothing else is exposed. */
export interface LauncherAPI {
  getState(): Promise<LauncherState>
  onState(callback: (state: LauncherState) => void): () => void
  accounts: {
    loginMicrosoft(): Promise<Result<LauncherAccount>>
    /** Stops waiting for the browser sign-in started by loginMicrosoft. */
    cancelLogin(): Promise<Result<void>>
    addOffline(username: string): Promise<Result<LauncherAccount>>
    select(id: string): Promise<Result<void>>
    remove(id: string): Promise<Result<void>>
    skin(id: string): Promise<Result<string | null>>
  }
  game: {
    play(options?: { offlinePack?: boolean }): Promise<Result<void>>
    cancel(): Promise<Result<void>>
    stop(): Promise<Result<void>>
  }
  pack: {
    check(): Promise<Result<void>>
    setOptional(id: string, enabled: boolean): Promise<Result<void>>
  }
  settings: {
    update(patch: Partial<GamePreferences>): Promise<Result<LauncherSettings>>
    chooseDirectory(): Promise<Result<string | null>>
  }
  open: {
    gameDirectory(): Promise<Result<void>>
    userMods(): Promise<Result<void>>
    logs(): Promise<Result<void>>
    /** Opens the Discord invite from config.json in the browser. */
    discord(): Promise<Result<void>>
  }
  developer: {
    info(): Promise<Result<DeveloperPackInfo>>
    generate(options: DeveloperPackOptions): Promise<Result<LauncherSettings>>
    setEnabled(enabled: boolean): Promise<Result<LauncherSettings>>
    openDirectory(): Promise<Result<void>>
  }
  /** Local MCP server for AI pack authoring; developer mode only. The token never reaches the UI. */
  mcp: {
    start(): Promise<Result<void>>
    stop(): Promise<Result<void>>
    /** Puts the client configuration, token included, on the clipboard. */
    copyConfig(client: McpClient): Promise<Result<void>>
    rotateToken(): Promise<Result<void>>
  }
  updates: {
    check(): Promise<Result<void>>
    setChannel(channel: UpdateChannel): Promise<Result<LauncherSettings>>
  }
  window: {
    minimize(): void
    close(): void
  }
}
