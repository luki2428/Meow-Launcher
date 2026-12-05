import type { GameState } from '../../../shared/game'
import type { LauncherState } from '../../../shared/state'
import {
  formatAgo,
  formatBytePair,
  formatBytes,
  formatClock,
  formatEta,
  formatSpeed,
  plural
} from './format'

/**
 * The dock is a state machine view: every state has one icon, one sentence about what is
 * happening, at most a few secondary actions and exactly one primary button.
 */
export type DockKind =
  | 'checking'
  | 'ready'
  | 'update'
  | 'downloading'
  | 'verifying'
  | 'preparing'
  | 'launching'
  | 'running'
  | 'error'
  | 'expired'
  | 'blocked'
  | 'offline'
  | 'no-account'
  | 'launcher-update'

export type DockIcon =
  'check' | 'spinner' | 'download' | 'game' | 'alert' | 'user' | 'lock' | 'offline' | 'pack'

export type Tone = 'neutral' | 'success' | 'accent' | 'warning' | 'danger' | 'lilac'

export type DockAction =
  'play' | 'play-offline' | 'check' | 'cancel' | 'stop' | 'logs' | 'relogin' | 'pack' | 'folder'

export interface DockSecondary {
  action: DockAction
  label: string
  /** Icon-only square button (options, folder) when true. */
  compact?: boolean
  tone?: 'neutral' | 'danger' | 'accent'
}

export interface DockPrimary {
  label: string
  icon: 'play' | 'download' | 'spinner' | 'game' | 'lock' | 'none'
  variant: 'accent' | 'busy' | 'running' | 'locked' | 'progress' | 'launching'
  action?: DockAction
  /** Small line under the label (session clock, byte counter). */
  sublabel?: string
  /** 0–100 fill for the progress variant. */
  fill?: number
}

export interface DockView {
  kind: DockKind
  icon: DockIcon
  tone: Tone
  title: string
  detail: string
  /** Inline progress bar replacing the status icon row. */
  bar?: { value: number | null; tone: 'accent' | 'lilac'; counter?: string }
  secondary: DockSecondary[]
  primary: DockPrimary
}

const PREPARING: readonly GameState[] = [
  'preparing',
  'installing-java',
  'installing-minecraft',
  'installing-loader',
  'updating-modpack'
]

const SESSION_CODES = new Set(['MICROSOFT_SESSION_EXPIRED', 'MICROSOFT_PROFILE_NOT_FOUND'])
const PACK_OPTIONS: DockSecondary[] = [
  { action: 'pack', label: 'Ustawienia paczki', compact: true },
  { action: 'folder', label: 'Folder gry', compact: true }
]

const play = (label = 'GRAJ'): DockPrimary => ({
  label,
  icon: 'play',
  variant: 'accent',
  action: 'play'
})
const locked: DockPrimary = { label: 'GRAJ', icon: 'lock', variant: 'locked' }

function stageLabel(state: GameState): string {
  switch (state) {
    case 'installing-java':
      return 'Java Runtime'
    case 'installing-minecraft':
      return 'Pliki Minecrafta'
    case 'installing-loader':
      return 'Loader modów'
    case 'updating-modpack':
      return 'Paczka modów'
    default:
      return 'Przygotowanie'
  }
}

function packTitle(state: LauncherState): string {
  const info = state.pack.info
  if (!info) return 'Paczka'
  return `${info.name ?? 'Paczka'}${info.version ? ` v${info.version}` : ''}`
}

export function deriveDock(state: LauncherState, now: number): DockView {
  const { game, pack, edition } = state
  const progress = game.progress

  // 1. The launcher itself is restarting into a new version.
  if (state.update.stage === 'installing')
    return {
      kind: 'launcher-update',
      icon: 'spinner',
      tone: 'accent',
      title: 'Aktualizacja launchera',
      detail: state.update.message,
      secondary: [],
      primary: { label: 'RESTART…', icon: 'spinner', variant: 'busy' }
    }

  // 2. Something is happening right now.
  if (game.state === 'running')
    return {
      kind: 'running',
      icon: 'game',
      tone: 'success',
      title: 'Gra działa',
      detail:
        state.server.status === 'online' ? `Serwer ${edition.title}` : 'Minecraft jest uruchomiony',
      secondary: [
        { action: 'logs', label: 'Logi' },
        { action: 'stop', label: 'Zamknij grę', tone: 'danger' }
      ],
      primary: {
        label: 'W GRZE',
        icon: 'game',
        variant: 'running',
        sublabel: game.startedAt ? `Sesja ${formatClock(now - game.startedAt)}` : undefined
      }
    }

  if (game.state === 'launching')
    return {
      kind: 'launching',
      icon: 'spinner',
      tone: 'accent',
      title: 'Uruchamiam Minecrafta…',
      detail: pack.info?.modCount
        ? `Ładowanie ${pack.info.modCount} ${plural(pack.info.modCount, 'moda', 'modów', 'modów')} — to chwilę trwa`
        : 'To chwilę potrwa',
      secondary: [{ action: 'logs', label: 'Logi' }],
      primary: { label: 'URUCHAMIAM', icon: 'spinner', variant: 'launching' }
    }

  if (PREPARING.includes(game.state)) {
    const cancel: DockSecondary = { action: 'cancel', label: 'Anuluj' }
    if (progress?.stage === 'downloading' && progress.filesTotal) {
      const bytes =
        progress.bytesTotal && progress.bytesDone !== undefined
          ? formatBytePair(progress.bytesDone, progress.bytesTotal)
          : undefined
      const remaining =
        progress.bytesTotal && progress.bytesDone !== undefined && progress.bytesPerSecond
          ? formatEta((progress.bytesTotal - progress.bytesDone) / progress.bytesPerSecond)
          : ''
      const value = progress.progress ?? 0
      return {
        kind: 'downloading',
        icon: 'download',
        tone: 'accent',
        title:
          pack.check.status === 'update'
            ? `Pobieranie aktualizacji v${pack.check.latest}`
            : 'Pobieranie paczki',
        detail: [
          bytes,
          progress.bytesPerSecond ? formatSpeed(progress.bytesPerSecond) : undefined,
          remaining ? `zostało ${remaining}` : undefined
        ]
          .filter(Boolean)
          .join(' · '),
        bar: {
          value,
          tone: 'accent',
          counter: `${progress.filesDone ?? 0} / ${progress.filesTotal} ${plural(progress.filesTotal, 'pliku', 'plików', 'plików')}`
        },
        secondary: [cancel],
        primary: {
          label: `${value}%`,
          icon: 'none',
          variant: 'progress',
          fill: value,
          sublabel: bytes
        }
      }
    }
    if (progress?.stage === 'verifying' && progress.filesTotal)
      return {
        kind: 'verifying',
        icon: 'spinner',
        tone: 'lilac',
        title: 'Weryfikacja plików',
        detail: 'Sumy kontrolne · pliki trafiają do gry dopiero po sprawdzeniu',
        bar: {
          value: progress.progress ?? 0,
          tone: 'lilac',
          counter: `${progress.filesDone ?? 0} / ${progress.filesTotal}`
        },
        secondary: [cancel],
        primary: { label: 'SPRAWDZAM…', icon: 'spinner', variant: 'busy' }
      }
    return {
      kind: 'preparing',
      icon: 'spinner',
      tone: 'accent',
      title: progress?.message ?? 'Przygotowanie gry…',
      detail: stageLabel(game.state),
      bar:
        progress?.progress !== undefined ? { value: progress.progress, tone: 'accent' } : undefined,
      secondary: [cancel],
      primary: { label: 'PRZYGOTOWUJĘ', icon: 'spinner', variant: 'busy' }
    }
  }

  // 3. Nobody to play as.
  const account = state.settings.accounts.find((a) => a.uuid === state.settings.selectedAccount)
  if (!account)
    return {
      kind: 'no-account',
      icon: 'user',
      tone: 'warning',
      title: 'Wybierz konto',
      detail: 'Kliknij konto po lewej, żeby wybrać lub dodać gracza',
      secondary: [],
      primary: locked
    }

  // 4. The last attempt failed; the error stays until the next attempt or account change.
  if (game.state === 'error' && game.error) {
    if (SESSION_CODES.has(game.error.code))
      return {
        kind: 'expired',
        icon: 'user',
        tone: 'warning',
        title: 'Sesja Microsoft wygasła',
        detail: 'Zaloguj się ponownie, żeby grać online',
        secondary: [{ action: 'relogin', label: 'Zaloguj ponownie', tone: 'accent' }],
        primary: locked
      }
    const crashed = game.error.code === 'MINECRAFT_CRASH'
    return {
      kind: 'error',
      icon: 'alert',
      tone: 'danger',
      title: crashed ? 'Minecraft zakończył się błędem' : 'Nie udało się uruchomić gry',
      detail: game.error.message,
      secondary: crashed
        ? [{ action: 'logs', label: 'Logi' }]
        : [{ action: 'play', label: 'Spróbuj ponownie' }],
      primary: crashed ? play() : locked
    }
  }

  // 5. The server owner switched play off (maintenance, season not started…).
  if (!edition.playEnabled)
    return {
      kind: 'blocked',
      icon: 'lock',
      tone: 'neutral',
      title:
        edition.status === 'maintenance'
          ? 'Przerwa techniczna'
          : edition.status === 'ended'
            ? 'Edycja zakończona'
            : 'Już wkrótce',
      detail: edition.message,
      secondary: [],
      primary: locked
    }

  // 6. The read-only pack check decides between GRAJ and AKTUALIZUJ.
  if (pack.developer)
    return {
      kind: 'ready',
      icon: 'pack',
      tone: 'lilac',
      title: 'Tryb twórcy paczki',
      detail: 'Lokalny manifest · osobny folder gry',
      secondary: PACK_OPTIONS,
      primary: play()
    }
  const check = pack.check
  switch (check.status) {
    case 'idle':
    case 'checking':
      return {
        kind: 'checking',
        icon: 'spinner',
        tone: 'neutral',
        title: 'Sprawdzam wersję paczki…',
        detail: 'GitHub · manifest paczki',
        secondary: [],
        primary: { label: 'SPRAWDZAM…', icon: 'spinner', variant: 'busy' }
      }
    case 'not-configured':
      return {
        kind: 'ready',
        icon: 'check',
        tone: 'success',
        title: 'Gotowe do gry',
        detail: 'Java i Minecraft przygotują się same',
        secondary: PACK_OPTIONS,
        primary: play()
      }
    case 'current':
      return {
        kind: 'ready',
        icon: 'check',
        tone: 'success',
        title: 'Paczka jest aktualna',
        detail: `${packTitle(state)} · sprawdzono ${formatAgo(check.checkedAt, now)}`,
        secondary: PACK_OPTIONS,
        primary: play()
      }
    case 'update': {
      const size = check.bytes ? ` · ${formatBytes(check.bytes)}` : ''
      const files = `${check.files} ${plural(check.files, 'plik', 'pliki', 'plików')}`
      return {
        kind: 'update',
        icon: 'download',
        tone: 'accent',
        title: check.installed ? 'Dostępna aktualizacja paczki' : 'Paczka do pobrania',
        detail: check.installed
          ? `v${check.installed} → v${check.latest} · ${files}${size}`
          : `v${check.latest} · ${files}${size}`,
        secondary: PACK_OPTIONS,
        primary: {
          label: check.installed ? 'AKTUALIZUJ' : 'POBIERZ',
          icon: 'download',
          variant: 'accent',
          action: 'play'
        }
      }
    }
    case 'error':
      return {
        kind: 'offline',
        icon: 'offline',
        tone: 'warning',
        title: 'Nie sprawdzono aktualizacji',
        detail: check.canPlayOffline
          ? `Brak połączenia z GitHubem · zainstalowana v${check.installed}`
          : check.message,
        secondary: [{ action: 'check', label: 'Spróbuj ponownie' }],
        primary: check.canPlayOffline ? { ...play(), action: 'play-offline' } : play()
      }
  }
}

export interface PrepStep {
  title: string
  detail: string
  status: 'done' | 'active' | 'pending'
}

/** The "Co się teraz dzieje" card: where in GRAJ's pipeline we are. */
export function preparationSteps(state: LauncherState): PrepStep[] {
  const { game } = state
  const order: GameState[] = [
    'updating-modpack',
    'installing-java',
    'installing-minecraft',
    'installing-loader',
    'launching'
  ]
  const index = game.state === 'preparing' ? -1 : order.indexOf(game.state)
  const downloading = game.progress?.stage === 'downloading'
  const steps: { title: string; detail: string; at: number }[] = [
    {
      title: downloading ? 'Pobieranie paczki' : 'Sprawdzanie paczki',
      detail:
        game.progress?.filesTotal && game.state === 'updating-modpack'
          ? `${game.progress.filesDone ?? 0} z ${game.progress.filesTotal} · tylko zmienione pliki`
          : 'Manifest z GitHuba, sumy kontrolne plików',
      at: 0
    },
    { title: 'Java', detail: 'Pobierana automatycznie, gdy jej brakuje', at: 1 },
    {
      title: `Minecraft ${state.pack.info?.minecraft ?? ''}`.trim(),
      detail: 'Biblioteki i zasoby gry',
      at: 2
    },
    {
      title: 'Loader modów',
      detail:
        state.pack.info?.loader.type === 'vanilla' ? 'Bez loadera' : 'Tylko gdy zmieni się wersja',
      at: 3
    },
    {
      title: 'Start gry',
      detail: `${Math.round(state.settings.ram / 1024)} GB RAM`,
      at: 4
    }
  ]
  return steps.map((step) => ({
    title: step.title,
    detail: step.detail,
    status: step.at < index ? 'done' : step.at === index ? 'active' : 'pending'
  }))
}
