import type { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import log from 'electron-log/main'
import { z } from 'zod'
import { PREPARING_STATES, type GameSnapshot } from '../../shared/game'
import type { GameLogService } from '../minecraft/GameLogService'
import type { DefineTool } from './tool'

/** The developer instance's game, as the MCP tools see it. */
export interface GameControl {
  snapshot(): GameSnapshot
  /** Same checks as GRAJ; resolves once Minecraft has been started. */
  play(): Promise<void>
  /** Ends the running game. */
  stop(): void
  /** Cancels preparation (downloads, installation). */
  cancel(): void
  /** Every game state change; returns the unsubscribe function. */
  subscribe(listener: (game: GameSnapshot) => void): () => void
  /** When the last game process started in this launcher session. */
  lastStart(): number | undefined
}

/**
 * GameControl over the launcher. Actions go through the launcher (the same checks as GRAJ); the
 * state comes from MinecraftService events, which also tell when the last process started.
 */
export function createGameControl(
  minecraft: { getState(): GameSnapshot; readonly events: EventEmitter },
  launcher: () => { play(): Promise<void>; stop(): void; cancel(): void }
): GameControl {
  let lastStart: number | undefined
  minecraft.events.on('state', (game: GameSnapshot) => {
    if (game.state === 'running' && game.startedAt) lastStart = game.startedAt
  })
  return {
    snapshot: () => minecraft.getState(),
    play: () => launcher().play(),
    stop: () => launcher().stop(),
    cancel: () => launcher().cancel(),
    subscribe: (listener) => {
      minecraft.events.on('state', listener)
      return () => void minecraft.events.off('state', listener)
    },
    lastStart: () => lastStart
  }
}

/** A launch failing on its checks (account, game already running) does so well within this. */
const EARLY_FAILURE_MS = 1500
/** Codex gives a tool 60 s by default; stay below it. */
export const MAX_WAIT_SECONDS = 45

const preparing = (game: GameSnapshot): boolean => PREPARING_STATES.includes(game.state)

/** What the assistant needs to decide the next step, without launcher internals. */
export function describeGame(game: GameSnapshot, now = Date.now()): Record<string, unknown> {
  const progress = game.progress && {
    message: game.progress.message,
    ...(game.progress.progress !== undefined ? { percent: Math.round(game.progress.progress) } : {})
  }
  return {
    state: game.state,
    ...(progress ? { progress } : {}),
    ...(game.state === 'running' && game.startedAt
      ? { runningSeconds: Math.max(0, Math.round((now - game.startedAt) / 1000)) }
      : {}),
    ...(game.exitCode !== undefined ? { exitCode: game.exitCode } : {}),
    ...(game.error ? { error: game.error.message } : {}),
    hint: hint(game)
  }
}

function hint(game: GameSnapshot): string {
  if (preparing(game))
    return 'Launcher synchronizuje paczkę i przygotowuje grę. Wywołaj get_game_status z waitSeconds.'
  switch (game.state) {
    case 'running':
      return 'Proces gry działa. Błąd ładowania modów NeoForge pokazuje ekran błędu bez zamykania gry: po około minucie sprawdź read_game_log z level "error".'
    // A requested stop (stop_game, closing the window) is 'stopped' whatever the exit code.
    case 'stopped':
      return 'Gra została zamknięta przez gracza albo stop_game, bez awarii.'
    case 'error':
      return game.error?.code === 'MINECRAFT_CRASH'
        ? 'Gra uległa awarii. Sprawdź read_crash_report i read_game_log z level "error".'
        : 'Przygotowanie gry nie powiodło się, zobacz pole error. Popraw paczkę i uruchom ponownie.'
    default:
      return 'Gra nie jest uruchomiona. Użyj launch_game.'
  }
}

/**
 * Waits up to `seconds` for the current phase to end: preparation (the game starts or fails) or
 * the running game (it exits). Returns at once in any other state.
 */
export function settle(game: GameControl, seconds: number): Promise<void> {
  const initial = game.snapshot()
  const waiting = preparing(initial) || initial.state === 'running'
  if (seconds <= 0 || !waiting) return Promise.resolve()
  const finished = (next: GameSnapshot): boolean =>
    preparing(initial) ? !preparing(next) : next.state !== 'running'
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const timer = setTimeout(done, seconds * 1000)
    const unsubscribe = game.subscribe((next) => {
      if (finished(next)) done()
    })
  })
}

/**
 * Starts the game like GRAJ. play() only settles once Minecraft is started, which can take minutes
 * on the first install, so a failure is reported only if it happens right away; later ones end up
 * in the game state that get_game_status reads.
 */
export async function launchGame(
  game: GameControl,
  earlyMs = EARLY_FAILURE_MS
): Promise<Record<string, unknown>> {
  const started = game.play()
  const abort = new AbortController()
  const outcome = await Promise.race([
    started.then(() => 'started' as const),
    delay(earlyMs, 'pending' as const, { signal: abort.signal })
  ]).finally(() => abort.abort())
  if (outcome === 'pending')
    started.catch((error: unknown) =>
      log.info('MCP: launch failed later', error instanceof Error ? error.name : 'UnknownError')
    )
  return {
    ...describeGame(game.snapshot()),
    launched: true,
    next: 'Śledź przygotowanie przez get_game_status z waitSeconds (do 45).'
  }
}

export function stopGame(game: GameControl): string {
  const current = game.snapshot()
  if (current.state === 'running') {
    game.stop()
    return 'Zatrzymano grę.'
  }
  if (current.state === 'launching')
    return 'Gra właśnie startuje. Wywołaj stop_game ponownie za kilka sekund.'
  if (preparing(current)) {
    game.cancel()
    return 'Anulowano przygotowanie gry.'
  }
  return `Gra nie działa (stan: ${current.state}).`
}

/** Tools to test the pack in game: launch, watch, stop and read logs of the developer instance. */
export function registerGameTools(tool: DefineTool, game: GameControl, logs: GameLogService): void {
  tool(
    'launch_game',
    'Uruchamia grę z lokalną paczką, tak jak przycisk GRAJ w trybie twórcy: synchronizuje mody, instaluje Javę, Minecrafta i NeoForge, potem startuje klienta na wybranym w launcherze koncie. Nie czeka na koniec przygotowania.',
    z.object({}).strict(),
    () => launchGame(game)
  )
  tool(
    'get_game_status',
    'Stan gry: przygotowanie (z postępem), działa, zakończona (kod wyjścia) albo błąd. waitSeconds czeka, aż skończy się przygotowanie albo działająca gra się zamknie.',
    z
      .object({
        waitSeconds: z
          .number()
          .int()
          .min(0)
          .max(MAX_WAIT_SECONDS)
          .default(0)
          .describe('Ile sekund najwyżej czekać na zmianę etapu (0 - od razu)')
      })
      .strict(),
    async ({ waitSeconds }) => {
      await settle(game, waitSeconds)
      return describeGame(game.snapshot())
    },
    { readOnly: true }
  )
  tool(
    'stop_game',
    'Zamyka działającą grę testową (bez zapisu świata) albo anuluje jej przygotowanie.',
    z.object({}).strict(),
    async () => stopGame(game),
    { destructive: true }
  )
  tool(
    'read_game_log',
    'Czyta końcówkę logu gry testowej: logs/latest.log albo logów KubeJS (startup: rejestracja itemów i bloków, server: receptury i tagi po otwarciu świata, client: tooltipy i JEI). level "error" lub "warn" zostawia linie tego poziomu razem ze stack trace. Dane konta są usuwane z logu.',
    z
      .object({
        file: z
          .enum(['latest', 'kubejs_startup', 'kubejs_server', 'kubejs_client'])
          .default('latest')
          .describe('Który log: latest albo jeden z logów KubeJS'),
        lines: z
          .number()
          .int()
          .min(1)
          .max(500)
          .default(150)
          .describe('Ile ostatnich linii zwrócić'),
        level: z
          .enum(['all', 'warn', 'error'])
          .default('all')
          .describe('all - wszystko, warn - ostrzeżenia i błędy, error - tylko błędy'),
        contains: z
          .string()
          .min(2)
          .max(80)
          .optional()
          .describe('Tylko linie zawierające ten tekst, np. id moda')
      })
      .strict(),
    (args) => logs.latestLog(args),
    { readOnly: true }
  )
  tool(
    'read_crash_report',
    'Czyta najnowszy raport crasha z crash-reports/ gry testowej (początek pliku z przyczyną i listą modów).',
    z
      .object({
        lines: z
          .number()
          .int()
          .min(20)
          .max(600)
          .default(200)
          .describe('Ile pierwszych linii zwrócić')
      })
      .strict(),
    (args) => logs.crashReport({ ...args, since: game.lastStart() }),
    { readOnly: true }
  )
}
