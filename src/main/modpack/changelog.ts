import { createHash } from 'node:crypto'
import type { CommunityEntry } from '../../shared/community'
import type { PackFileChanges } from '../../shared/developer'
import { entrySchema } from '../services/CommunityService'
import type { ManifestFile, PackManifest } from './manifest'
import { modrinthIds } from './PackStudioService'

/**
 * The pack's changelog: changelog.json in the pack repository, rewritten by every publish and
 * released next to manifest.json, so players read what changed in the version they get.
 */
export const CHANGELOG_PATH = 'changelog.json'
/** Entries kept in the file; older ones stay in the repository's history. */
export const MAX_CHANGELOG_ENTRIES = 30
/** The developer's own words; the rest of an entry is generated. */
export const MAX_CHANGELOG_NOTE = 4000
const MAX_BODY = 10_000
/** Names listed in one line before "i N innych". */
const MAX_NAMES = 6

export interface ChangelogDraft {
  /** Suggested title; the developer may replace it. */
  title: string
  /** What changed, one line per kind of change, written for players. */
  lines: string[]
}

export interface ChangelogSource {
  /** The repository's manifest, read leniently: it may be older than this launcher or missing. */
  before: { files: readonly ManifestFile[]; minecraft?: unknown; loader?: unknown }
  after: PackManifest
  /** Repository paths added, changed or removed by the publish. */
  files: PackFileChanges
  /** Display names by Modrinth project id or repository path; others are named after the file. */
  names: ReadonlyMap<string, string>
}

const RELEASE = /^\d+\.\d+\.\d+$/
const OVERRIDE_JAR = /^overrides\/mods\/[^/]+\.jar$/i

function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one
  const tens = count % 100
  const units = count % 10
  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many
}

/** "A, B, C i 2 inne": names sorted, at most MAX_NAMES of them spelled out. */
function list(names: Iterable<string>): string {
  const sorted = [...new Set(names)].sort((a, b) => a.localeCompare(b, 'pl'))
  if (sorted.length <= MAX_NAMES) return sorted.join(', ')
  const rest = sorted.length - MAX_NAMES
  return `${sorted.slice(0, MAX_NAMES).join(', ')} i ${rest} ${plural(rest, 'inny', 'inne', 'innych')}`
}

/** A readable name from a file name: "create_radar-5.1.3-1.21.1.jar" becomes "create_radar". */
export function fileTitle(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.jar$/i, '')
  const stem = /^(.+?)[-_ ]+(?:v?\d|mc\d|neoforge|forge|fabric)/i.exec(name)?.[1]
  return stem || name
}

/** "NeoForge" and "21.1.268" of a manifest loader, or null when it is not one. */
function loaderParts(loader: unknown): { name: string; version: string } | null {
  if (!loader || typeof loader !== 'object') return null
  const { type, version } = loader as { type?: unknown; version?: unknown }
  if (type === 'vanilla') return { name: 'Vanilla', version: '' }
  const name = { neoforge: 'NeoForge', forge: 'Forge', fabric: 'Fabric' }[String(type)]
  return name && typeof version === 'string' ? { name, version } : null
}

/** What a publish changes, in words a player understands: mods by name, not file paths. */
export function describeChanges(source: ChangelogSource): ChangelogDraft {
  const { before, after, files, names } = source
  const key = (file: ManifestFile): string => modrinthIds(file)?.project ?? file.path.toLowerCase()
  const name = (file: ManifestFile): string =>
    names.get(modrinthIds(file)?.project ?? '') ?? names.get(file.path) ?? fileTitle(file.path)
  const isMod = (file: ManifestFile): boolean => file.path.startsWith('mods/')
  const old = new Map(before.files.filter(isMod).map((file) => [key(file), file]))
  const now = new Map(after.files.filter(isMod).map((file) => [key(file), file]))

  // Mods kept in the repository itself, outside Modrinth, by their path in the game folder. A mod
  // moved between overrides/mods and the manifest (Zamień na Modrinth) keeps its file name and is
  // the same file for players, so it is neither new nor removed.
  const jars = (paths: readonly string[]): Map<string, string> =>
    new Map(
      paths
        .filter((path) => OVERRIDE_JAR.test(path))
        .map((path) => [path.slice('overrides/'.length).toLowerCase(), path])
    )
  const [jarsAdded, jarsModified, jarsRemoved] = [files.added, files.modified, files.removed].map(
    jars
  )
  const added: string[] = []
  const updated: string[] = []
  const removed: string[] = []
  const groups = new Set<string>()
  for (const [id, file] of now) {
    const previous = old.get(id)
    // A mod that joins an optional group is described with its group instead.
    if (file.optional && previous?.optional !== file.optional) groups.add(file.optional)
    if (!previous) {
      if (jarsRemoved.delete(file.path.toLowerCase())) continue
      if (!file.optional) added.push(name(file))
    } else if (
      previous.path !== file.path ||
      previous.url !== file.url ||
      previous.sha512 !== file.sha512 ||
      previous.sha256 !== file.sha256
    )
      updated.push(name(file))
  }
  for (const [id, file] of old)
    if (!now.has(id) && !jarsAdded.delete(file.path.toLowerCase())) removed.push(name(file))
  const jarName = (path: string): string => names.get(path) ?? fileTitle(path)
  added.push(...[...jarsAdded.values()].map(jarName))
  updated.push(...[...jarsModified.values()].map(jarName))
  removed.push(...[...jarsRemoved.values()].map(jarName))

  const optional = (after.optional ?? []).filter((group) => groups.has(group.id))
  const off = optional.filter((group) => !group.default).map((group) => group.name)
  const on = optional.filter((group) => group.default).map((group) => group.name)

  const touched = [...files.added, ...files.modified, ...files.removed]
  const quests = touched.some((path) => path.startsWith('overrides/config/ftbquests/'))
  const kubejs = touched.some((path) => path.startsWith('overrides/kubejs/'))
  const configs = touched.filter(
    (path) =>
      (path.startsWith('overrides/config/') && !path.startsWith('overrides/config/ftbquests/')) ||
      path.startsWith('overrides/defaultconfigs/')
  ).length

  const lines: string[] = []
  if (typeof before.minecraft === 'string' && before.minecraft !== after.minecraft)
    lines.push(`Minecraft ${before.minecraft} → ${after.minecraft}`)
  const [from, to] = [loaderParts(before.loader), loaderParts(after.loader)]
  if (from && to && from.name === to.name && from.version !== to.version)
    lines.push(`${to.name} ${from.version} → ${to.version}`)
  else if (from && to && from.name !== to.name)
    lines.push(`${from.name} → ${`${to.name} ${to.version}`.trim()}`)
  if (added.length) lines.push(`Nowe mody: ${list(added)}`)
  if (removed.length) lines.push(`Usunięte mody: ${list(removed)}`)
  if (off.length) lines.push(`Nowe mody opcjonalne do włączenia w zakładce Paczka: ${list(off)}`)
  if (on.length) lines.push(`Te mody możesz teraz wyłączyć w zakładce Paczka: ${list(on)}`)
  if (updated.length) lines.push(`Zaktualizowane mody: ${list(updated)}`)
  if (quests) lines.push('Zmiany w questach')
  if (kubejs) lines.push('Zmiany w skryptach KubeJS')
  if (configs)
    lines.push(
      `Zmiany w konfiguracji modów (${configs} ${plural(configs, 'plik', 'pliki', 'plików')})`
    )
  if (!lines.length) lines.push('Drobne poprawki w paczce')

  const title = added.length
    ? 'Nowe mody w paczce'
    : optional.length
      ? 'Nowe mody opcjonalne'
      : updated.length || removed.length
        ? 'Aktualizacja modów'
        : quests
          ? 'Zmiany w questach'
          : 'Poprawki w paczce'
  return { title, lines }
}

/**
 * The text of an entry: the developer's note first, then the generated lines. Every line is a
 * list item, so the launcher shows the entry as one list.
 */
export function changelogBody(note: string, lines: readonly string[]): string {
  const own = note
    .slice(0, MAX_CHANGELOG_NOTE)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/^[-*•]\s+/.test(line) ? line : `- ${line}`))
  return [...own, ...lines.map((line) => `- ${line}`)].join('\n').slice(0, MAX_BODY)
}

/** Valid entries of a changelog file; anything else is dropped rather than failing the list. */
export function readChangelog(value: unknown): CommunityEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const parsed = entrySchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

function compareReleases(a: string, b: string): number {
  if (!RELEASE.test(a) || !RELEASE.test(b)) return 0
  const [x, y] = [a, b].map((value) => value.split('.').map(Number))
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

/** Newest first: by date, then by version for releases on the same day. */
export function sortChangelog(entries: readonly CommunityEntry[]): CommunityEntry[] {
  return [...entries].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      compareReleases(b.id.replace(/^v/, ''), a.id.replace(/^v/, ''))
  )
}

/** Entries from several sources, the first source winning a shared id. */
export function mergeChangelogs(
  ...sources: readonly (readonly CommunityEntry[])[]
): CommunityEntry[] {
  const seen = new Set<string>()
  const merged: CommunityEntry[] = []
  for (const entry of sources.flat()) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    merged.push(entry)
  }
  return sortChangelog(merged)
}

/** The file with this entry in place of any older one for the same version (a retried publish). */
export function upsertChangelog(existing: unknown, entry: CommunityEntry): CommunityEntry[] {
  const kept = readChangelog(existing).filter((item) => item.id !== entry.id)
  return sortChangelog([entry, ...kept]).slice(0, MAX_CHANGELOG_ENTRIES)
}

export const changelogJson = (entries: readonly CommunityEntry[]): string =>
  `${JSON.stringify(entries, null, 2)}\n`

/** Git blob id of a text, to check that GitHub stored exactly what was sent. */
export function textBlobSha(text: string): string {
  const bytes = Buffer.from(text, 'utf8')
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

/** A local calendar day as YYYY-MM-DD, the format of changelog dates. */
export function localDay(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
