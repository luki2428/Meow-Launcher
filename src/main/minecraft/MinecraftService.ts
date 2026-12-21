import { EventEmitter } from 'node:events'
import { totalmem } from 'node:os'
import log from 'electron-log/main'
import type { GameSnapshot, GameState, LauncherProgress, LaunchOptions } from '../../shared/game'
import type { AuthService } from '../auth/AuthService'
import type { JavaService } from '../java/JavaService'
import type { InstanceService } from './InstanceService'
import type { MinecraftInstallerService } from './MinecraftInstallerService'
import type { MinecraftLauncherAdapter } from './MinecraftLauncherAdapter'
import type { GameProcessService } from './GameProcessService'
import { launchSchema } from '../shared/validation'
import { LauncherError, safeError } from '../shared/LauncherError'
import { describeError } from '../shared/errorDetails'
import type { AnyPackSource, ModpackService } from '../modpack/ModpackService'
import type { UserModsService } from '../modpack/UserModsService'

export interface MinecraftServiceOptions {
  /**
   * Pack source used when instance.json does not name one: the remote launcher config, or the
   * local manifest in developer mode.
   */
  packSource?: () => Promise<AnyPackSource | null>
}

export class MinecraftService {
  readonly events = new EventEmitter()
  private snapshot: GameSnapshot = { state: 'idle' }
  private preparing = false
  private installationAbort?: AbortController
  constructor(
    private readonly instances: InstanceService,
    private readonly auth: Pick<AuthService, 'getValidMinecraftSession'>,
    private readonly java: Pick<JavaService, 'ensureRuntime'>,
    private readonly installer: Pick<
      MinecraftInstallerService,
      'ensureMinecraftInstalled' | 'ensureLoaderInstalled'
    >,
    private readonly adapter: Pick<MinecraftLauncherAdapter, 'launch'>,
    private readonly processes: Pick<GameProcessService, 'running'> &
      Partial<Pick<GameProcessService, 'stop'>>,
    private readonly modpack?: Pick<ModpackService, 'check' | 'synchronize'> &
      Partial<Pick<ModpackService, 'saved'>>,
    readonly userMods?: Pick<UserModsService, 'directory' | 'synchronize'>,
    private readonly userModsEnabled: () => boolean = () => true,
    private readonly options: MinecraftServiceOptions = {}
  ) {}
  get busy(): boolean {
    return this.preparing || this.processes.running
  }
  /** Ends the running game. Returns false when nothing was running. */
  stop(): boolean {
    if (!this.processes.running || !this.processes.stop) return false
    log.info('Minecraft: stop requested')
    return this.processes.stop()
  }
  getState(): GameSnapshot {
    return structuredClone(this.snapshot)
  }
  /** Forgets a finished failure, e.g. after the user signed in again. */
  clearError(): void {
    if (this.snapshot.state === 'error' && !this.busy) this.update({ state: 'idle' })
  }
  cancelModpackUpdate(): void {
    this.cancelInstallation()
  }
  cancelInstallation(): void {
    if (!this.preparing || ['launching', 'running'].includes(this.snapshot.state)) return
    this.installationAbort?.abort()
    this.report({
      stage: this.snapshot.progress?.stage ?? 'checking',
      message: 'Anulowanie instalacji…'
    })
  }
  private update = (state: GameSnapshot): void => {
    this.snapshot = state
    this.events.emit('state', this.getState())
  }
  private report = (progress: LauncherProgress): void => {
    if (this.installationAbort?.signal.aborted) {
      progress = { stage: progress.stage, message: 'Anulowanie instalacji…' }
    }
    this.update({ ...this.snapshot, progress })
  }
  private stage(state: GameState, stage: LauncherProgress['stage'], message: string): void {
    this.update({ state, progress: { stage, message } })
  }
  async launch(input: LaunchOptions): Promise<void> {
    if (this.preparing || this.processes.running)
      throw new LauncherError(
        'GAME_ALREADY_RUNNING',
        'Gra jest już uruchomiona lub przygotowywana.'
      )
    const options = launchSchema.parse(input)
    if (
      options.maxMemoryMb > Math.max(1024, Math.floor((totalmem() / 1024 ** 2 - 2048) / 512) * 512)
    )
      throw new LauncherError('INVALID_RAM', 'Wybrana ilość RAM przekracza dostępny limit.')
    this.preparing = true
    this.installationAbort = new AbortController()
    const signal = this.installationAbort.signal
    try {
      this.stage('preparing', 'checking', 'Sprawdzanie instancji…')
      let config = await this.instances.load(options.instanceId)
      let source: AnyPackSource | undefined = config.modpack
      signal.throwIfAborted()
      if (!config.playEnabled)
        throw new LauncherError(
          'PLAY_DISABLED',
          'Uruchamianie tej instancji jest obecnie wyłączone.'
        )
      this.stage('preparing', 'auth', 'Sprawdzanie sesji konta…')
      await this.auth.getValidMinecraftSession(options.accountId)
      signal.throwIfAborted()
      if (options.offlinePack) {
        // Start exactly what was installed last time; nothing is fetched or verified remotely.
        const saved = await this.modpack?.saved?.()
        if (!saved)
          throw new LauncherError(
            'PACK_OFFLINE_UNAVAILABLE',
            'Brak kompletnie zainstalowanej paczki. Połącz się z internetem i kliknij GRAJ.'
          )
        log.info('Minecraft: offline pack', saved.info.version)
        config = {
          ...config,
          minecraft: saved.info.minecraft,
          loader: saved.info.loader,
          java: saved.java ?? config.java
        }
      } else if (!source && this.options.packSource) {
        this.stage('updating-modpack', 'checking', 'Pobieranie konfiguracji paczki…')
        source = (await this.options.packSource()) ?? undefined
      }
      signal.throwIfAborted()
      if (!options.offlinePack && source && this.modpack) {
        this.stage('updating-modpack', 'checking', 'Sprawdzanie aktualizacji paczki…')
        try {
          const manifest = await this.modpack.check(
            { modpack: source },
            this.report,
            this.installationAbort.signal
          )
          if (manifest) {
            await this.modpack.synchronize(
              { modpack: source },
              manifest,
              this.report,
              this.installationAbort.signal
            )
            config = {
              ...config,
              minecraft: manifest.minecraft,
              loader: manifest.loader,
              java: manifest.java ?? config.java
            }
          }
        } catch (error) {
          if (this.installationAbort.signal.aborted)
            throw new LauncherError('MODPACK_CANCELLED', 'Aktualizacja paczki została anulowana.')
          throw error
        }
      }
      signal.throwIfAborted()
      this.stage('installing-java', 'java', 'Sprawdzanie Java Runtime…')
      const java = await this.java.ensureRuntime(config, this.report, signal)
      const game = this.instances.game(config.id)
      signal.throwIfAborted()
      this.stage('installing-minecraft', 'minecraft', `Sprawdzanie Minecraft ${config.minecraft}…`)
      await this.installer.ensureMinecraftInstalled(config, game, java, this.report, signal)
      signal.throwIfAborted()
      this.stage('installing-loader', 'loader', 'Sprawdzanie loadera…')
      const version = await this.installer.ensureLoaderInstalled(
        config,
        game,
        java,
        this.report,
        signal
      )
      signal.throwIfAborted()
      const session = await this.auth.getValidMinecraftSession(options.accountId)
      await this.userMods?.synchronize(
        this.userModsEnabled(),
        this.report,
        signal,
        config.loader.type !== 'vanilla'
      )
      signal.throwIfAborted()
      this.stage('launching', 'launching', 'Uruchamianie Minecraft…')
      log.info('Minecraft: launch')
      await this.adapter.launch(options, session, java, game, version, this.update)
    } catch (error) {
      if (signal.aborted) {
        log.info('Minecraft: installation cancelled')
        this.update({
          state: 'idle',
          progress: { stage: 'checking', message: 'Instalacja anulowana.' }
        })
        return
      }
      const safe = safeError(error)
      // The player only sees the short message; the log keeps what actually went wrong.
      log.error('Minecraft: operation failed', safe.code, describeError(error))
      this.update({ state: 'error', error: safe })
      throw new LauncherError(safe.code, safe.message)
    } finally {
      this.preparing = false
      this.installationAbort = undefined
    }
  }
}
