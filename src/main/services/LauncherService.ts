import { EventEmitter } from 'node:events'
import { readdir } from 'node:fs/promises'
import log from 'electron-log/main'
import type {
  CommunityContent,
  CommunityEntry,
  EditionInfo,
  ServerStatus
} from '../../shared/community'
import { PREPARING_STATES, type GameSnapshot, type GameState } from '../../shared/game'
import type { LauncherState, OptionalModGroup, PackCheck, PackInfo } from '../../shared/state'
import type { McpClient } from '../../shared/mcp'
import type {
  PackRepoStatus,
  PromoteReport,
  PublishPlan,
  PublishResult,
  PullResult,
  ServerPackPlan,
  ServerPackResult,
  WorkspaceInfo
} from '../../shared/developer'
import type { GamePreferences, LauncherAccount, LauncherSettings } from '../../shared/types'
import type { AuthService } from '../auth/AuthService'
import { unwrap } from '../auth/AccountStore'
import type { McpServerService } from '../mcp/McpServerService'
import type { InstanceService } from '../minecraft/InstanceService'
import type { MinecraftService } from '../minecraft/MinecraftService'
import { mergeChangelogs } from '../modpack/changelog'
import type { AnyPackSource, ModpackService } from '../modpack/ModpackService'
import type { PackRepoService } from '../modpack/PackRepoService'
import type { ServerPackService } from '../modpack/ServerPackService'
import type { PackStudioService } from '../modpack/PackStudioService'
import type { UserModsService } from '../modpack/UserModsService'
import { LauncherError, safeError } from '../shared/LauncherError'
import { describeError } from '../shared/errorDetails'
import type { CommunityConfig, CommunityService } from './CommunityService'
import type { DeveloperPackService } from './DeveloperPackService'
import type { SettingsService } from './SettingsService'
import { ServerStatusService } from './ServerStatusService'
import { SkinService } from './SkinService'
import type { UpdateService } from './UpdateService'

const PREPARING = PREPARING_STATES
const SERVER_INTERVAL = 30_000
const COMMUNITY_INTERVAL = 5 * 60_000
const EMIT_DELAY = 80

export interface LauncherDependencies {
  version: string
  settings: SettingsService
  auth: AuthService
  instances: InstanceService
  minecraft: MinecraftService
  developer: DeveloperPackService
  modpack: ModpackService
  userMods: UserModsService
  community: CommunityService
  updates: UpdateService
  /** AI pack authoring: edits the local pack and serves it over MCP. */
  studio: PackStudioService
  /** Pulls the pack repository into the workspace and publishes it back. */
  repo: PackRepoService
  /** Builds the multiplayer server's pack from the client one. */
  serverPack: ServerPackService
  mcp: McpServerService
  microsoftAvailable: boolean
  serverStatus?: ServerStatusService
  skins?: Pick<SkinService, 'getSkin'>
}

/**
 * Owns everything the window shows. The renderer gets one LauncherState, pushed on change,
 * and calls the methods below; it never assembles state from several sources itself.
 */
export class LauncherService {
  /** 'state' (LauncherState, throttled) and 'game' (GameSnapshot, every change). */
  readonly events = new EventEmitter()
  readonly settings: SettingsService
  readonly auth: AuthService
  readonly minecraft: MinecraftService
  readonly developer: DeveloperPackService
  readonly updates: UpdateService
  readonly userMods: UserModsService
  private readonly mcp: McpServerService
  private readonly serverStatus: ServerStatusService
  private readonly skins: Pick<SkinService, 'getSkin'>
  private config: CommunityConfig | null = null
  private content: CommunityContent = { news: [], changelog: [], warning: null }
  /** changelog.json of the released pack; shown before the launcher-config changelog. */
  private packChangelog: CommunityEntry[] = []
  private server: ServerStatus = { status: 'unknown', message: 'Sprawdzanie serwera…' }
  private packCheck: PackCheck = { status: 'idle' }
  private packInfo: PackInfo | null = null
  private optional: OptionalModGroup[] = []
  private userModCount = 0
  private checkRun = 0
  private emitTimer?: NodeJS.Timeout
  private timers: NodeJS.Timeout[] = []
  private lastGame: GameState = 'idle'

  constructor(private readonly deps: LauncherDependencies) {
    this.settings = deps.settings
    this.auth = deps.auth
    this.minecraft = deps.minecraft
    this.developer = deps.developer
    this.updates = deps.updates
    this.userMods = deps.userMods
    this.mcp = deps.mcp
    this.serverStatus = deps.serverStatus ?? new ServerStatusService()
    this.skins = deps.skins ?? new SkinService()
    deps.minecraft.events.on('state', (game: GameSnapshot) => this.onGame(game))
    deps.updates.events.on('state', () => this.changed())
    deps.mcp.events.on('change', () => this.changed())
    // An AI edit of the local pack shows up in the UI like any other pack change.
    deps.studio.events.on('changed', () => void this.checkPack())
  }

  /** Starts background refreshes. Safe to call once after the app is ready. */
  start(): void {
    void this.refreshCommunity().then(() => this.checkPack())
    void this.refreshUserMods()
    this.timers.push(
      setInterval(() => void this.refreshServer(), SERVER_INTERVAL),
      setInterval(() => void this.refreshCommunity(), COMMUNITY_INTERVAL)
    )
    for (const timer of this.timers) timer.unref?.()
  }

  dispose(): void {
    for (const timer of this.timers) clearInterval(timer)
    this.timers = []
    clearTimeout(this.emitTimer)
    void this.mcp.stop()
  }

  get busy(): boolean {
    return this.minecraft.busy
  }

  /** Game folder of the active instance (developer mode has its own). */
  gameDirectory(): string {
    return this.deps.instances.game('main')
  }

  getState(): LauncherState {
    return {
      version: this.deps.version,
      settings: this.settings.getSettings(),
      memory: { ...this.settings.memory },
      settingsWarning: this.settings.warning,
      microsoftAvailable: this.deps.microsoftAvailable,
      edition: this.edition(),
      discord: this.discordInvite(),
      server: structuredClone(this.server),
      community: {
        ...structuredClone(this.content),
        changelog: mergeChangelogs(this.packChangelog, this.content.changelog)
      },
      pack: {
        check: structuredClone(this.packCheck),
        info: structuredClone(this.packInfo),
        optional: structuredClone(this.optional),
        userMods: this.userModCount,
        developer: this.developer.enabled
      },
      game: this.minecraft.getState(),
      update: this.updates.getState(),
      mcp: this.mcp.status()
    }
  }

  /** Coalesces bursts (download progress) into one push per EMIT_DELAY. */
  changed(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = undefined
      this.events.emit('state', this.getState())
    }, EMIT_DELAY)
  }

  /** Invite code of the community Discord from the remote config, or null when there is none. */
  discordInvite(): string | null {
    return this.config?.discord ?? null
  }

  private edition(): EditionInfo {
    if (this.developer.enabled)
      return {
        title: 'Tryb twórcy',
        name: 'Lokalna paczka testowa',
        status: 'active',
        playEnabled: true,
        message: 'Lokalny manifest i osobny folder gry. Kliknij GRAJ, aby przygotować Minecrafta.'
      }
    if (this.config) return { ...this.config.edition }
    return {
      title: 'Meow Launcher',
      name: 'Serwer modowany',
      status: 'active',
      playEnabled: true,
      message: ''
    }
  }

  private onGame(game: GameSnapshot): void {
    const previous = this.lastGame
    this.lastGame = game.state
    this.events.emit('game', game)
    this.changed()
    // The pack and user mods may have changed once preparation ends or the game exits.
    if (PREPARING.includes(previous) && !PREPARING.includes(game.state)) {
      void this.checkPack()
      void this.refreshUserMods()
    } else if (previous === 'running' && game.state !== 'running') void this.refreshUserMods()
  }

  async refreshCommunity(force = false): Promise<void> {
    try {
      const { config, content } = await this.deps.community.get(force)
      if (this.deps.community.loaded) this.config = config
      this.content = content
    } catch (error) {
      log.warn('Community: refresh failed', safeError(error).code)
    }
    this.changed()
    // The ping can take seconds when the server is down; never hold the pack check behind it.
    void this.refreshServer()
  }

  async refreshServer(): Promise<void> {
    this.server = await this.serverStatus.get(this.config?.server ?? null)
    this.changed()
  }

  async refreshUserMods(): Promise<void> {
    try {
      const entries = await readdir(await this.userMods.directory(), { withFileTypes: true })
      this.userModCount = entries.filter(
        (entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.jar')
      ).length
    } catch {
      this.userModCount = 0
    }
    this.changed()
  }

  /** Read-only comparison with the pack source. Never downloads or changes game files. */
  async checkPack(): Promise<void> {
    const run = ++this.checkRun
    const stale = (): boolean => run !== this.checkRun
    this.packCheck = { status: 'checking' }
    this.changed()
    const saved = await this.deps.modpack.saved()
    if (stale()) return
    if (saved) this.packInfo = saved.info
    try {
      let source: AnyPackSource | null
      if (this.developer.enabled) source = this.developer.source()
      else {
        // A retry after an offline start must reach GitHub again, not reuse the failure.
        if (!this.deps.community.loaded) await this.refreshCommunity(true)
        if (stale()) return
        const instance = await this.deps.instances.load('main')
        source = instance.modpack ?? (await this.deps.community.packSource())
      }
      if (stale()) return
      if (!source) {
        this.packCheck = { status: 'not-configured' }
        this.optional = []
        this.packChangelog = []
      } else {
        void this.refreshPackChangelog(source, stale)
        const result = await this.deps.modpack.inspect(source, AbortSignal.timeout(30_000))
        if (stale()) return
        const checkedAt = Date.now()
        this.packInfo = result.upToDate || !saved ? result.info : saved.info
        this.optional = result.optional
        this.packCheck = result.upToDate
          ? { status: 'current', version: result.latest, checkedAt }
          : {
              status: 'update',
              installed: result.installed,
              latest: result.latest,
              files: result.files,
              bytes: result.bytes,
              checkedAt
            }
      }
    } catch (error) {
      if (stale()) return
      const safe = safeError(error)
      log.warn('Modpack: check failed', safe.code, describeError(error))
      this.packCheck = {
        status: 'error',
        message: safe.message,
        installed: saved?.info.version ?? null,
        canPlayOffline: saved !== null,
        checkedAt: Date.now()
      }
    }
    this.changed()
  }

  /**
   * Releases made before the pack had a changelog have no such file, and a failed download is not
   * worth a warning: the last list stays (empty until one arrives).
   */
  private async refreshPackChangelog(source: AnyPackSource, stale: () => boolean): Promise<void> {
    try {
      const entries = await this.deps.modpack.changelog(source, AbortSignal.timeout(15_000))
      if (stale()) return
      this.packChangelog = entries
      this.changed()
    } catch (error) {
      log.info('Modpack: no changelog', safeError(error).code)
    }
  }

  async play(input: { offlinePack?: boolean } = {}): Promise<void> {
    if (this.updates.getState().stage === 'installing')
      throw new LauncherError('LAUNCHER_UPDATING', 'Trwa restart launchera po aktualizacji.')
    const settings = this.settings.getSettings()
    const account = settings.accounts.find((entry) => entry.uuid === settings.selectedAccount)
    if (!account)
      throw new LauncherError('INVALID_ACCOUNT', 'Wybierz konto przed uruchomieniem gry.')
    const edition = this.edition()
    if (!edition.playEnabled) throw new LauncherError('PLAY_DISABLED', edition.message)
    if (!input.offlinePack && !this.deps.community.loaded && !this.developer.enabled)
      void this.refreshCommunity(true)
    await this.minecraft.launch({
      accountId: account.id,
      instanceId: 'main',
      minMemoryMb: Math.min(2048, settings.ram),
      maxMemoryMb: settings.ram,
      serverAddress: this.developer.enabled ? undefined : this.serverAddress(),
      offlinePack: input.offlinePack === true && !this.developer.enabled ? true : undefined
    })
  }

  /** host[:port] for Quick Play, or undefined when it cannot be expressed safely. */
  private serverAddress(): string | undefined {
    const server = this.config?.server
    if (!server || !/^[A-Za-z0-9.-]+$/.test(server.host)) return undefined
    return server.port === 25565 ? server.host : `${server.host}:${server.port}`
  }

  cancel(): void {
    this.minecraft.cancelInstallation()
  }

  stop(): void {
    if (!this.minecraft.stop())
      throw new LauncherError('GAME_NOT_RUNNING', 'Minecraft nie jest uruchomiony.')
  }

  // Accounts ----------------------------------------------------------------

  async loginMicrosoft(): Promise<LauncherAccount> {
    const account = await this.auth.loginMicrosoft()
    this.minecraft.clearError()
    this.changed()
    return account
  }

  cancelLogin(): void {
    this.auth.cancelMicrosoftLogin()
  }

  async addOffline(username: string): Promise<LauncherAccount> {
    const account = await this.auth.loginOffline(username)
    this.minecraft.clearError()
    this.changed()
    return account
  }

  selectAccount(id: string): void {
    this.auth.accounts.selectAccount(id)
    this.minecraft.clearError()
    this.changed()
  }

  async removeAccount(id: string): Promise<void> {
    if (!this.auth.accounts.getAccounts().some((account) => account.id === id))
      throw new LauncherError('INVALID_ACCOUNT', 'Nie znaleziono konta.')
    await this.auth.logout(id)
    this.changed()
  }

  async skin(id: string): Promise<string | null> {
    const account = this.auth.accounts.getAccounts().find((entry) => entry.id === id)
    return account?.type === 'microsoft' ? this.skins.getSkin(account.uuid) : null
  }

  // Settings ----------------------------------------------------------------

  private assertNotPreparing(message: string): void {
    if (PREPARING.includes(this.minecraft.getState().state))
      throw new LauncherError('GAME_BUSY', message)
  }

  private assertIdle(message: string): void {
    if (this.busy) throw new LauncherError('GAME_BUSY', message)
  }

  /** Merges a partial change into the saved game preferences. */
  updatePreferences(patch: Partial<GamePreferences>): LauncherSettings {
    this.assertIdle('Zamknij grę i poczekaj na zakończenie instalacji przed zmianą ustawień.')
    const current = this.settings.getSettings()
    const directoryChanged =
      patch.installationDirectory !== undefined &&
      patch.installationDirectory !== current.installationDirectory
    const saved = unwrap(
      this.settings.savePreferences({
        ram: current.ram,
        installationDirectory: current.installationDirectory,
        windowWidth: current.windowWidth,
        windowHeight: current.windowHeight,
        fullscreen: current.fullscreen,
        userModsEnabled: current.userModsEnabled,
        afterLaunch: current.afterLaunch,
        ...patch
      })
    )
    this.changed()
    if (directoryChanged) {
      void this.checkPack()
      void this.refreshUserMods()
    }
    return saved
  }

  setOptional(id: string, enabled: boolean): void {
    this.assertNotPreparing('Poczekaj na zakończenie przygotowania gry.')
    if (!this.optional.some((group) => group.id === id))
      throw new LauncherError('INVALID_INPUT', 'Ta paczka nie ma takiego modu opcjonalnego.')
    unwrap(this.settings.setOptionalMod(id, enabled))
    this.optional = this.optional.map((group) => (group.id === id ? { ...group, enabled } : group))
    this.changed()
    void this.checkPack()
  }

  setDeveloperMode(enabled: boolean): LauncherSettings {
    this.assertIdle('Zamknij grę i poczekaj na zakończenie instalacji przed zmianą trybu.')
    if (enabled) this.developer.read()
    const saved = unwrap(this.settings.setDeveloperMode(enabled))
    // The MCP server only ever edits the developer pack; it must not outlive developer mode.
    if (!enabled) void this.mcp.stop()
    this.packInfo = null
    this.changed()
    void this.checkPack()
    void this.refreshUserMods()
    return saved
  }

  generateDeveloperPack(options: unknown): LauncherSettings {
    this.assertIdle('Zamknij grę i poczekaj na zakończenie instalacji przed zmianą paczki.')
    this.developer.generate(options)
    return this.setDeveloperMode(true)
  }

  // Pack workspace and repository (developer mode) -------------------------------

  private assertDeveloper(): void {
    if (!this.developer.enabled)
      throw new LauncherError('DEVELOPER_ONLY', 'Najpierw włącz tryb twórcy paczki.')
  }

  workspaceInfo(): Promise<WorkspaceInfo> {
    return this.developer.workspace.info()
  }

  /** Turns overrides/mods JARs that Modrinth has byte for byte into manifest entries. */
  promoteOverrideMods(): Promise<PromoteReport> {
    this.assertDeveloper()
    this.assertNotPreparing('Poczekaj na zakończenie przygotowania gry.')
    return this.deps.studio.promoteOverrideMods()
  }

  repoStatus(): Promise<PackRepoStatus> {
    return this.deps.repo.status()
  }

  configureRepo(input: { repo: string; branch: string }): Promise<PackRepoStatus> {
    return this.deps.repo.setRepo(input)
  }

  setGitHubToken(token: string): Promise<PackRepoStatus> {
    return this.deps.repo.setToken(token)
  }

  clearGitHubToken(): Promise<PackRepoStatus> {
    return this.deps.repo.clearToken()
  }

  pullPack(force: boolean): Promise<PullResult> {
    this.assertDeveloper()
    this.assertNotPreparing('Poczekaj na zakończenie przygotowania gry.')
    return this.deps.repo.pull(force)
  }

  preparePublish(): Promise<PublishPlan> {
    this.assertDeveloper()
    return this.deps.repo.prepare()
  }

  publishPack(input: {
    version: string
    head: string
    local: string
    title?: string
    note?: string
  }): Promise<PublishResult> {
    this.assertDeveloper()
    return this.deps.repo.publish(input)
  }

  serverPackPlan(): Promise<ServerPackPlan> {
    return this.deps.serverPack.plan()
  }

  buildServerPack(): Promise<ServerPackResult> {
    return this.deps.serverPack.build()
  }

  /** GitHub page to open: built here from the validated repository, never from the renderer. */
  async repoUrl(target: 'repo' | 'actions' | 'commit' | 'token'): Promise<string> {
    if (target === 'token') return 'https://github.com/settings/personal-access-tokens/new'
    const { repo, commit } = await this.deps.repo.target()
    if (target === 'actions') return `https://github.com/${repo}/actions`
    if (target === 'commit' && commit) return `https://github.com/${repo}/commit/${commit}`
    return `https://github.com/${repo}`
  }

  startMcp(): Promise<void> {
    return this.mcp.start()
  }

  stopMcp(): Promise<void> {
    return this.mcp.stop()
  }

  mcpClientConfig(client: McpClient): string {
    if (!this.developer.enabled)
      throw new LauncherError('MCP_DEVELOPER_ONLY', 'Najpierw włącz tryb twórcy paczki.')
    return this.mcp.clientConfig(client)
  }

  rotateMcpToken(): void {
    this.mcp.rotateToken()
  }

  async checkUpdates(): Promise<void> {
    await this.updates.check()
  }

  /** Saves the update channel and checks again; refused while a launcher update is under way. */
  setUpdateChannel(channel: unknown): LauncherSettings {
    if (!this.updates.canSwitchChannel())
      throw new LauncherError(
        'UPDATE_BUSY',
        'Poczekaj, aż launcher skończy sprawdzać lub instalować aktualizację.'
      )
    const saved = unwrap(this.settings.setUpdateChannel(channel))
    this.changed()
    void this.updates.applyChannel()
    return saved
  }
}
