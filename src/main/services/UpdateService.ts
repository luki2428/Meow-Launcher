import { EventEmitter } from 'node:events'
import type { AppUpdater } from 'electron-updater'
import log from 'electron-log/main'
import type { UpdateChannel } from '../../shared/types'
import type { UpdateState } from '../../shared/update'

export type Updater = Pick<
  AppUpdater,
  | 'on'
  | 'checkForUpdates'
  | 'quitAndInstall'
  | 'autoDownload'
  | 'autoInstallOnAppQuit'
  | 'allowPrerelease'
  | 'allowDowngrade'
  | 'logger'
>

export class UpdateService {
  /** Emits 'state' with the new UpdateState after every change. */
  readonly events = new EventEmitter()
  private started = false
  private state: UpdateState = {
    stage: 'disabled',
    message: 'Aktualizacje wyłączone w trybie deweloperskim.'
  }

  constructor(
    private readonly updater: Updater,
    private readonly active: () => boolean,
    private readonly channel: () => UpdateChannel = () => 'stable'
  ) {}

  getState(): UpdateState {
    return { ...this.state }
  }

  private set(state: UpdateState): void {
    this.state = state
    this.events.emit('state', this.getState())
  }

  async start(packaged: boolean): Promise<void> {
    if (!packaged || this.started) return
    this.started = true
    this.updater.autoDownload = true
    this.updater.autoInstallOnAppQuit = false
    // Beta also accepts GitHub prereleases. Never set updater.channel: its setter enables downgrades.
    this.updater.allowPrerelease = this.channel() === 'beta'
    this.updater.allowDowngrade = false
    // Raw upstream errors can include request URLs/headers. Log only controlled messages.
    this.updater.logger = null
    this.updater.on('error', () => this.fail())
    this.updater.on('update-not-available', () => {
      this.set({ stage: 'current', message: 'Launcher jest aktualny.' })
      log.info('Launcher update: current')
    })
    this.updater.on('update-available', () => {
      this.set({ stage: 'downloading', message: 'Pobieranie aktualizacji launchera…' })
      log.info('Launcher update: downloading')
    })
    this.updater.on('download-progress', (progress) => {
      const percent = Number.isFinite(progress.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : 0
      this.set({
        stage: 'downloading',
        message: `Aktualizacja launchera: ${percent}%`,
        progress: percent
      })
    })
    this.updater.on('update-downloaded', () => {
      this.set({
        stage: 'ready',
        message: 'Aktualizacja pobrana. Restart launchera po zamknięciu Minecrafta.'
      })
      log.info('Launcher update: verified and ready')
      this.installIfIdle()
    })
    await this.run()
  }

  /** Manual "check now". Ignored while disabled or when an update is already on its way. */
  async check(): Promise<void> {
    if (!this.started || !['current', 'error'].includes(this.state.stage)) return
    await this.run()
  }

  /** A channel switch never swaps an update that is already checking, downloading or installing. */
  canSwitchChannel(): boolean {
    return ['disabled', 'current', 'error'].includes(this.state.stage)
  }

  /**
   * Applies the saved channel and checks again. Going back to stable never downgrades: an installed
   * beta stays until a stable release newer than it is published.
   */
  async applyChannel(): Promise<void> {
    if (!this.started) return
    this.updater.allowPrerelease = this.channel() === 'beta'
    this.updater.allowDowngrade = false
    if (this.canSwitchChannel()) await this.run()
  }

  private async run(): Promise<void> {
    this.set({ stage: 'checking', message: 'Sprawdzanie aktualizacji launchera…' })
    log.info('Launcher update: checking')
    try {
      const result = await this.updater.checkForUpdates()
      await result?.downloadPromise
      // checkForUpdates resolves null when the updater is inactive; never stay on "checking".
      if (this.state.stage === 'checking')
        this.set({ stage: 'current', message: 'Launcher jest aktualny.' })
    } catch {
      this.fail()
    }
  }

  installIfIdle(): void {
    if (this.state.stage !== 'ready' || this.active()) return
    this.set({
      stage: 'installing',
      message: 'Instalowanie aktualizacji. Launcher uruchomi się ponownie…'
    })
    log.info('Launcher update: installing')
    try {
      this.updater.quitAndInstall(false, true)
    } catch {
      this.fail()
    }
  }

  private fail(): void {
    this.set({
      stage: 'error',
      message: 'Nie udało się zaktualizować launchera. Spróbujemy przy następnym uruchomieniu.'
    })
    log.warn('Launcher update: failed; continuing with installed version')
  }
}
