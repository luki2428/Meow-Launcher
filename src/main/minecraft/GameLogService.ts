import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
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

/** Lines at the given level, each with the stack trace lines that follow it. */
export function filterLog(lines: readonly string[], level: LogLevel, contains?: string): string[] {
  const needle = contains?.toLowerCase()
  const result: string[] = []
  let following = false
  for (const line of lines) {
    const matchesLevel =
      level === 'all' || ERROR.test(line) || (level === 'warn' && WARN.test(line))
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
 * Reads the developer instance's own game logs for the MCP tools: latest.log and crash reports
 * only, never a path chosen by the caller. Every line is redacted before it leaves the launcher.
 */
export class GameLogService {
  constructor(private readonly paths: Paths) {}

  private async file(...parts: string[]): Promise<string> {
    const path = join(this.paths.gameDirectory(), ...parts)
    await this.paths.assertNoLinks(path)
    return path
  }

  async latestLog(input: { lines: number; level: LogLevel; contains?: string }): Promise<string> {
    const path = await this.file('logs', 'latest.log')
    let info
    try {
      info = await stat(path)
    } catch {
      return 'Brak logs/latest.log: gra nie była jeszcze uruchomiona w trybie twórcy.'
    }
    if (!info.isFile()) return 'logs/latest.log nie jest plikiem.'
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
    const selected = filterLog(lines, input.level, input.contains).slice(-input.lines)
    const header = [
      `logs/latest.log · zmieniony ${info.mtime.toISOString()} · ${info.size} B`,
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

function limit(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '\n[…] (obcięto)' : text
}
