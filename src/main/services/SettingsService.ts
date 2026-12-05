import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  statSync
} from 'node:fs'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import type { LauncherAccount, LauncherSettings, Result, UpdateChannel } from '../../shared/types'
import { accountSchema } from '../shared/validation'
import { createOfflineAccount, isValidUsername } from './OfflineAccount'
import {
  afterLaunchSchema,
  updateChannelSchema,
  optionalIdSchema,
  optionalModsSchema,
  preferencesSchema
} from './GamePreferences'

const DAMAGED_WARNING =
  'Część ustawień była uszkodzona. Przywróciliśmy domyślne wartości tylko dla tych pól.'
const UNREADABLE_WARNING =
  'Nie udało się odczytać ustawień. Użyto wartości domyślnych. Zapis zastąpi plik ustawień.'

export class SettingsService {
  readonly memory = {
    min: 1024,
    max: Math.max(1024, Math.floor((totalmem() / 1024 ** 2 - 2048) / 512) * 512),
    step: 512,
    totalMb: Math.floor(totalmem() / 1024 ** 2)
  }
  private settings: LauncherSettings
  private readonly path: string
  /** Until the user picks a channel it is not saved, so it follows the installed build. */
  private channelChosen = false
  warning: string | null = null

  /**
   * defaultChannel applies until the user picks one: installing a beta (even over a stable
   * install) puts the launcher on beta, installing a stable build puts it on stable.
   */
  constructor(
    private readonly directory: string,
    private readonly defaultChannel: UpdateChannel = 'stable'
  ) {
    this.path = join(directory, 'settings.json')
    this.settings = this.defaults()
    if (!existsSync(this.path)) return

    let raw: Record<string, unknown>
    try {
      const data: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Not an object')
      raw = data as Record<string, unknown>
    } catch {
      this.warning = UNREADABLE_WARNING
      return
    }
    // Each field is validated on its own: one damaged value must not wipe accounts or folders.
    let damaged = false
    const field = <T>(key: string, parse: (value: unknown) => T, fallback: T): T => {
      if (!(key in raw)) return fallback
      try {
        return parse(raw[key])
      } catch {
        damaged = true
        return fallback
      }
    }
    const defaults = this.settings
    const shape = preferencesSchema.shape
    const accounts = this.readAccounts(raw.accounts, () => (damaged = true))
    const selected = field(
      'selectedAccount',
      (value) => {
        if (value === null) return null
        if (typeof value !== 'string' || !accounts.some((account) => account.uuid === value))
          throw new Error('Invalid selection')
        return value
      },
      null as string | null
    )
    this.settings = {
      ram: field('ram', (value) => this.parseRam(value), defaults.ram),
      installationDirectory: field(
        'installationDirectory',
        (value) => shape.installationDirectory.parse(value),
        defaults.installationDirectory
      ),
      windowWidth: field('windowWidth', (value) => shape.windowWidth.parse(value), 1280),
      windowHeight: field('windowHeight', (value) => shape.windowHeight.parse(value), 720),
      fullscreen: field('fullscreen', (value) => shape.fullscreen.parse(value), false),
      userModsEnabled: field('userModsEnabled', (value) => parseBoolean(value), true),
      developerMode: field('developerMode', (value) => parseBoolean(value), false),
      afterLaunch: field('afterLaunch', (value) => afterLaunchSchema.parse(value), 'minimize'),
      updateChannel: field(
        'updateChannel',
        (value) => updateChannelSchema.parse(value),
        defaults.updateChannel
      ),
      optionalMods: field('optionalMods', (value) => optionalModsSchema.parse(value), {}),
      accounts,
      selectedAccount: selected
    }
    this.channelChosen = updateChannelSchema.safeParse(raw.updateChannel).success
    if (damaged) this.warning = DAMAGED_WARNING
  }

  private defaults(): LauncherSettings {
    return {
      ram: Math.min(4096, this.memory.max),
      accounts: [],
      selectedAccount: null,
      installationDirectory: this.directory,
      windowWidth: 1280,
      windowHeight: 720,
      fullscreen: false,
      userModsEnabled: true,
      developerMode: false,
      afterLaunch: 'minimize',
      updateChannel: this.defaultChannel,
      optionalMods: {}
    }
  }

  private readAccounts(value: unknown, damaged: () => void): LauncherAccount[] {
    if (value === undefined) return []
    if (!Array.isArray(value)) {
      damaged()
      return []
    }
    const accounts: LauncherAccount[] = []
    for (const item of value.slice(0, 50)) {
      try {
        if (item?.type === 'microsoft') {
          const parsed = accountSchema.parse(item)
          if (parsed.id !== parsed.uuid || accounts.some((a) => a.id === parsed.id))
            throw new Error('Invalid account')
          accounts.push({ ...parsed, type: 'microsoft' })
          continue
        }
        if (!item || typeof item !== 'object' || item.type !== 'offline')
          throw new Error('Invalid account')
        if (!isValidUsername(item.username)) throw new Error('Invalid account')
        const account = createOfflineAccount(item.username)
        if (
          account.uuid !== item.uuid ||
          accounts.some((saved) => saved.username.toLowerCase() === account.username.toLowerCase())
        )
          throw new Error('Invalid account')
        accounts.push(account)
      } catch {
        damaged()
      }
    }
    return accounts
  }

  getSettings(): LauncherSettings {
    return {
      ...this.settings,
      optionalMods: { ...this.settings.optionalMods },
      accounts: this.settings.accounts.map((account) => ({ ...account }))
    }
  }

  private parseRam(ram: unknown): number {
    if (!this.isValidRam(ram)) throw new Error('Invalid RAM')
    return ram
  }

  private isValidRam(ram: unknown): ram is number {
    return (
      typeof ram === 'number' &&
      Number.isInteger(ram) &&
      ram >= this.memory.min &&
      ram <= this.memory.max &&
      ram % this.memory.step === 0
    )
  }

  setRam(ram: unknown): Result<LauncherSettings> {
    if (!this.isValidRam(ram)) {
      return {
        ok: false,
        error: { code: 'INVALID_RAM', message: 'Wybrana ilość RAM jest nieprawidłowa.' }
      }
    }
    return this.save({ ...this.settings, ram })
  }

  setDeveloperMode(enabled: boolean): Result<LauncherSettings> {
    return this.save({ ...this.settings, developerMode: enabled })
  }

  /**
   * Saves the current default channel unless the user already picked one, so a tester who
   * installed a beta stays on beta after it updates to the next stable release. A damaged
   * settings file is left alone until the user changes something.
   */
  rememberChannel(): void {
    if (this.channelChosen || this.warning) return
    this.channelChosen = true
    if (!this.save({ ...this.settings }).ok) this.channelChosen = false
  }

  setUpdateChannel(channel: unknown): Result<LauncherSettings> {
    const parsed = updateChannelSchema.safeParse(channel)
    if (!parsed.success)
      return {
        ok: false,
        error: { code: 'INVALID_INPUT', message: 'Nieznany kanał aktualizacji.' }
      }
    this.channelChosen = true
    return this.save({ ...this.settings, updateChannel: parsed.data })
  }

  setOptionalMod(id: unknown, enabled: unknown): Result<LauncherSettings> {
    const parsedId = optionalIdSchema.safeParse(id)
    if (!parsedId.success || typeof enabled !== 'boolean')
      return {
        ok: false,
        error: { code: 'INVALID_INPUT', message: 'Nieprawidłowy mod opcjonalny.' }
      }
    const optionalMods = { ...this.settings.optionalMods, [parsedId.data]: enabled }
    if (!optionalModsSchema.safeParse(optionalMods).success)
      return {
        ok: false,
        error: { code: 'INVALID_INPUT', message: 'Zbyt wiele modów opcjonalnych.' }
      }
    return this.save({ ...this.settings, optionalMods })
  }

  savePreferences(input: unknown): Result<LauncherSettings> {
    const parsed = preferencesSchema.safeParse(input)
    if (!parsed.success || !this.isValidRam(parsed.data.ram))
      return {
        ok: false,
        error: {
          code: 'INVALID_SETTINGS',
          message: 'Sprawdź RAM, folder i rozmiar okna (854–7680 × 480–4320).'
        }
      }
    if (parsed.data.installationDirectory !== this.settings.installationDirectory) {
      try {
        if (!statSync(parsed.data.installationDirectory).isDirectory())
          throw new Error('Not a directory')
        accessSync(parsed.data.installationDirectory, constants.R_OK | constants.W_OK)
      } catch {
        return {
          ok: false,
          error: {
            code: 'INVALID_DIRECTORY',
            message: 'Folder jest niedostępny lub nie masz uprawnień do zapisu.'
          }
        }
      }
    }
    const { afterLaunch, ...preferences } = parsed.data
    return this.save({
      ...this.settings,
      ...preferences,
      afterLaunch: afterLaunch ?? this.settings.afterLaunch
    })
  }

  saveOfflineAccount(username: unknown, previousUuid: unknown): Result<LauncherSettings> {
    if (!isValidUsername(username))
      return this.invalid('Nick musi mieć 3–16 znaków: litery A–Z, cyfry lub podkreślenie.')
    if (
      previousUuid !== undefined &&
      !this.settings.accounts.some(
        (account) => account.uuid === previousUuid && account.type === 'offline'
      )
    )
      return this.invalid('Nie znaleziono konta do edycji.')
    if (
      this.settings.accounts.some(
        (account) =>
          account.uuid !== previousUuid && account.username.toLowerCase() === username.toLowerCase()
      )
    )
      return this.invalid('Konto o takim nicku już istnieje.')
    const account = createOfflineAccount(username)
    const accounts =
      previousUuid === undefined
        ? [...this.settings.accounts, account]
        : this.settings.accounts.map((saved) => (saved.uuid === previousUuid ? account : saved))
    return this.save({ ...this.settings, accounts, selectedAccount: account.uuid })
  }

  selectAccount(uuid: unknown): Result<LauncherSettings> {
    if (
      uuid !== null &&
      (typeof uuid !== 'string' || !this.settings.accounts.some((account) => account.uuid === uuid))
    )
      return this.invalid('Nie znaleziono wybranego konta.')
    return this.save({ ...this.settings, selectedAccount: uuid })
  }

  addAccount(account: LauncherAccount): Result<LauncherSettings> {
    const parsed = accountSchema.parse(account)
    const metadata: LauncherAccount =
      parsed.type === 'microsoft'
        ? { ...parsed, type: 'microsoft' }
        : { ...parsed, type: 'offline' }
    if (metadata.id !== metadata.uuid) return this.invalid('Nieprawidłowy identyfikator konta.')
    return this.save({
      ...this.settings,
      accounts: [...this.settings.accounts.filter((a) => a.id !== metadata.id), metadata],
      selectedAccount: metadata.id
    })
  }

  removeAccount(uuid: unknown): Result<LauncherSettings> {
    if (
      typeof uuid !== 'string' ||
      !this.settings.accounts.some((account) => account.uuid === uuid)
    )
      return this.invalid('Nie znaleziono konta.')
    const accounts = this.settings.accounts.filter((account) => account.uuid !== uuid)
    return this.save({
      ...this.settings,
      accounts,
      // Keep someone selected so GRAJ keeps working after removing the active account.
      selectedAccount:
        this.settings.selectedAccount === uuid
          ? (accounts[0]?.uuid ?? null)
          : this.settings.selectedAccount
    })
  }

  private invalid(message: string): Result<LauncherSettings> {
    return { ok: false, error: { code: 'INVALID_ACCOUNT', message } }
  }

  private save(settings: LauncherSettings): Result<LauncherSettings> {
    try {
      mkdirSync(this.directory, { recursive: true })
      const { updateChannel, ...rest } = settings
      const stored = this.channelChosen ? { ...rest, updateChannel } : rest
      writeFileSync(this.path + '.tmp', JSON.stringify(stored, null, 2), 'utf8')
      renameSync(this.path + '.tmp', this.path)
      this.settings = settings
      this.warning = null
      return { ok: true, data: this.getSettings() }
    } catch {
      return {
        ok: false,
        error: {
          code: 'SETTINGS_SAVE_FAILED',
          message: 'Nie udało się zapisać ustawień. Sprawdź uprawnienia i miejsce na dysku.'
        }
      }
    }
  }
}

function parseBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Expected boolean')
  return value
}
