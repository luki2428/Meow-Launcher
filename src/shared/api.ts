import type {
  DeveloperPackInfo,
  DeveloperPackOptions,
  PackRepoStatus,
  PromoteReport,
  PublishPlan,
  PublishResult,
  PullResult,
  ServerPackPlan,
  ServerPackResult,
  WorkspaceInfo
} from './developer'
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
    /** The developer folder laid out like the pack repository (overrides/, references/). */
    workspace(): Promise<Result<WorkspaceInfo>>
    /** Moves overrides/mods JARs that Modrinth has byte for byte into the manifest. */
    promoteMods(): Promise<Result<PromoteReport>>
    openOverrides(): Promise<Result<void>>
    openReferences(): Promise<Result<void>>
  }
  /** The pack repository on GitHub. The token goes to main once and never comes back. */
  repo: {
    status(): Promise<Result<PackRepoStatus>>
    configure(input: { repo: string; branch: string }): Promise<Result<PackRepoStatus>>
    setToken(token: string): Promise<Result<PackRepoStatus>>
    clearToken(): Promise<Result<PackRepoStatus>>
    /** Replaces the workspace with the branch; force replaces local changes (copied aside). */
    pull(force: boolean): Promise<Result<PullResult>>
    prepare(): Promise<Result<PublishPlan>>
    /** Publishes exactly the reviewed plan: the same branch head and local files. */
    publish(input: {
      version: string
      head: string
      local: string
      /** Changelog title for players; empty uses the suggested one. */
      title?: string
      /** The developer's note, shown before the generated changelog lines. */
      note?: string
    }): Promise<Result<PublishResult>>
    /** Opens a GitHub page built in main from the saved repository. */
    open(target: 'repo' | 'actions' | 'commit' | 'token'): Promise<Result<void>>
  }
  /** The multiplayer server's pack made from the client one; developer mode only. */
  serverPack: {
    plan(): Promise<Result<ServerPackPlan>>
    build(): Promise<Result<ServerPackResult>>
    /** Opens developer/exports, where the archives are written. */
    open(): Promise<Result<void>>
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
