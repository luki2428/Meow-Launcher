import { open, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { packPathSchema } from '../modpack/manifest'
import { isText, looksBinary, MAX_TEXT_READ, textSlice } from '../modpack/PackWorkspace'
import { LauncherError } from '../shared/LauncherError'
import { redactLine } from './GameProcessService'

/** Only the end of a large log is read. */
const TAIL_BYTES = 2 * 1024 * 1024
const MAX_LINE = 2000
const MAX_TEXT = 60_000

export type LogLevel = 'all' | 'warn' | 'error'

const ERROR = /\/(?:ERROR|FATAL)\]|Exception\b|Error:|Caused by:/
const WARN = /\/WARN\]/
// Stack frames and continuations that belong to the line before them.
const CONTINUATION = /^\s+(?:at |\.\.\. \d+ more)|^Caused by:|^\s*Suppressed:|^\t/
// Launch arguments may appear in mod loader logs; the values identify the player's account.
const ARGUMENTS = /(--(?:accessToken|xuid|clientId|uuid)[\s,=]+)[^\s,\]]+/gi

/** Removes credentials and account identifiers from a game log line. */
export function redactGameLine(line: string): string {
  const safe = redactLine(line, []).replace(ARGUMENTS, '$1[REDACTED]')
  return safe.length > MAX_LINE ? safe.slice(0, MAX_LINE) + ' […]' : safe
}

// KubeJS writes "[HH:mm:ss] [LEVEL] message", errors as "[HH:mm:ss] [ERROR] ! message".
const KUBEJS_ERROR = /^\[\d{2}:\d{2}:\d{2}\] \[ERROR\]/
const KUBEJS_WARN = /^\[\d{2}:\d{2}:\d{2}\] \[WARN\]/

/** Log files the assistant may read: the game's own and KubeJS's three script logs. */
export const GAME_LOGS = {
  latest: ['logs', 'latest.log'],
  kubejs_startup: ['logs', 'kubejs', 'startup.log'],
  kubejs_server: ['logs', 'kubejs', 'server.log'],
  kubejs_client: ['logs', 'kubejs', 'client.log']
} as const
export type GameLog = keyof typeof GAME_LOGS

/** Lines at the given level, each with the stack trace lines that follow it. */
export function filterLog(
  lines: readonly string[],
  level: LogLevel,
  contains?: string,
  format: 'game' | 'kubejs' = 'game'
): string[] {
  const error = format === 'kubejs' ? KUBEJS_ERROR : ERROR
  const warn = format === 'kubejs' ? KUBEJS_WARN : WARN
  const needle = contains?.toLowerCase()
  const result: string[] = []
  let following = false
  for (const line of lines) {
    const matchesLevel =
      level === 'all' || error.test(line) || (level === 'warn' && warn.test(line))
    const matches = matchesLevel && (!needle || line.toLowerCase().includes(needle))
    if (matches) {
      result.push(line)
      following = level !== 'all'
    } else if (following && CONTINUATION.test(line)) result.push(line)
    else following = false
  }
  return result
}

interface Paths {
  /** Game folder of the developer instance. */
  gameDirectory(): string
  /** Rejects symbolic links on the way to a path inside the installation folder. */
  assertNoLinks(path: string): Promise<void>
}

/**
 * Reads the developer instance's own game logs for the MCP tools: latest.log, the KubeJS script
 * logs and crash reports only, never a path chosen by the caller. Every line is redacted before
 * it leaves the launcher.
 */
export class GameLogService {
  constructor(private readonly paths: Paths) {}

  private async file(...parts: string[]): Promise<string> {
    const path = join(this.paths.gameDirectory(), ...parts)
    await this.paths.assertNoLinks(path)
    return path
  }

  async latestLog(input: {
    lines: number
    level: LogLevel
    contains?: string
    file?: GameLog
  }): Promise<string> {
    const parts = GAME_LOGS[input.file ?? 'latest']
    const name = parts.join('/')
    const path = await this.file(...parts)
    let info
    try {
      info = await stat(path)
    } catch {
      return input.file && input.file !== 'latest'
        ? `Brak ${name}: KubeJS nie jest w paczce albo ta część skryptów jeszcze się nie uruchomiła (server_scripts ładują się dopiero po otwarciu świata).`
        : 'Brak logs/latest.log: gra nie była jeszcze uruchomiona w trybie twórcy.'
    }
    if (!info.isFile()) return `${name} nie jest plikiem.`
    const start = Math.max(0, info.size - TAIL_BYTES)
    const handle = await open(path, 'r')
    let text: string
    try {
      const buffer = Buffer.alloc(info.size - start)
      // The game truncates latest.log when it starts; read only what is there now.
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
      text = buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
    let lines = text.split(/\r?\n/)
    if (start > 0) lines = lines.slice(1) // the first line is cut in the middle
    if (lines.at(-1) === '') lines.pop()
    const format = input.file && input.file !== 'latest' ? 'kubejs' : 'game'
    const selected = filterLog(lines, input.level, input.contains, format).slice(-input.lines)
    const header = [
      `${name} · zmieniony ${info.mtime.toISOString()} · ${info.size} B`,
      `Pokazano linii od końca: ${selected.length} (filtr: ${input.level}${input.contains ? `, zawiera "${input.contains}"` : ''}).`
    ]
    return limit([...header, '', ...selected.map(redactGameLine)].join('\n'))
  }

  /** The newest crash report; `since` (last game start) marks a report from an earlier run. */
  async crashReport(input: { lines: number; since?: number }): Promise<string> {
    const directory = await this.file('crash-reports')
    let names: string[]
    try {
      names = (await readdir(directory)).filter((name) => /^crash-[\w.-]+\.txt$/i.test(name))
    } catch {
      names = []
    }
    let newest: { name: string; modified: Date; size: number } | null = null
    for (const name of names) {
      const info = await stat(join(directory, name)).catch(() => null)
      if (info?.isFile() && (!newest || info.mtime > newest.modified))
        newest = { name, modified: info.mtime, size: info.size }
    }
    if (!newest)
      return 'Brak raportów crasha w crash-reports/. Jeśli gra pokazała ekran błędu, sprawdź read_game_log.'
    const path = await this.file('crash-reports', newest.name)
    const handle = await open(path, 'r')
    let text: string
    try {
      const buffer = Buffer.alloc(Math.min(newest.size, TAIL_BYTES))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      text = buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
    const lines = text.split(/\r?\n/).slice(0, input.lines)
    const stale =
      input.since !== undefined && newest.modified.getTime() < input.since
        ? [
            `Uwaga: raport jest starszy niż ostatnie uruchomienie gry (${new Date(input.since).toISOString()}), więc dotyczy wcześniejszego uruchomienia.`
          ]
        : []
    return limit(
      [
        `crash-reports/${newest.name} · zmieniony ${newest.modified.toISOString()} · raportów: ${names.length}`,
        ...stale,
        '',
        ...lines.map(redactGameLine)
      ].join('\n')
    )
  }
}

/** Folders of the test game whose files the assistant may read: what mods generate by default. */
const GAME_DIRS = ['config', 'defaultconfigs', 'kubejs']
const MAX_GAME_FILES = 2000

function gamePath(path: string): string[] {
  const parts = path.replace(/^\/+|\/+$/g, '').split('/')
  if (
    !GAME_DIRS.includes(parts[0]) ||
    (parts.length > 1 && !packPathSchema.safeParse(path).success)
  )
    throw new LauncherError(
      'INVALID_PATH',
      `Dostępne są tylko pliki gry testowej w ${GAME_DIRS.join(', ')}.`
    )
  return parts
}

export interface GameFiles {
  /** Files under config/, defaultconfigs/ or kubejs/ of the test game (or one folder of them). */
  list(directory?: string): Promise<object>
  read(path: string, offset?: number): Promise<object>
}

/** Read-only access to the configuration the test game generated, to copy it into overrides/. */
export function gameFiles(paths: Paths): GameFiles {
  const resolve = async (parts: string[]): Promise<string> => {
    const path = join(paths.gameDirectory(), ...parts)
    await paths.assertNoLinks(path)
    return path
  }
  return {
    async list(directory) {
      const roots = directory ? [gamePath(directory)] : GAME_DIRS.map((name) => [name])
      const files: { path: string; size: number }[] = []
      let truncated = false
      const walk = async (parts: string[], depth: number): Promise<void> => {
        let entries
        try {
          entries = await readdir(await resolve(parts), { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue
          const next = [...parts, entry.name]
          if (entry.isDirectory() && depth < 12) await walk(next, depth + 1)
          else if (entry.isFile()) {
            if (files.length >= MAX_GAME_FILES) {
              truncated = true
              return
            }
            files.push({
              path: next.join('/'),
              size: (await stat(join(paths.gameDirectory(), ...next))).size
            })
          }
        }
      }
      for (const root of roots) await walk(root, 0)
      return {
        files,
        ...(truncated ? { truncated: true } : {}),
        ...(files.length === 0
          ? { hint: 'Brak plików: uruchom grę testową, żeby mody wygenerowały konfigurację.' }
          : {})
      }
    },
    async read(path, offset = 0) {
      const parts = gamePath(path)
      if (parts.length < 2) throw new LauncherError('NOT_A_FILE', `${path} to katalog.`)
      const absolute = await resolve(parts)
      const info = await stat(absolute).catch(() => null)
      if (!info?.isFile())
        throw new LauncherError('FILE_NOT_FOUND', `Gra testowa nie ma pliku ${path}.`)
      if (!isText(path)) return { path, size: info.size, binary: true }
      if (info.size > MAX_TEXT_READ)
        throw new LauncherError('FILE_TOO_LARGE', `${path} jest zbyt duży do odczytu.`)
      const buffer = await readFile(absolute)
      if (looksBinary(buffer)) return { path, size: info.size, binary: true }
      return { path, ...textSlice(buffer, offset) }
    }
  }
}

function limit(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '\n[…] (obcięto)' : text
}
