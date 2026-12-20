import { open, walkEntries, readEntry } from '@xmcl/unzip'
import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'
import { openArchive } from '../shared/zip'

const METADATA = ['fabric.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml']
const MAX_METADATA = 1024 * 1024

/** Reads the named small text entries of a JAR. Never extracts or executes anything. */
async function readTexts(
  target: string | Buffer,
  names: readonly string[]
): Promise<Map<string, string>> {
  if (typeof target === 'string') {
    // A file on disk: read entries directly (yauzl's file streams can stall on some Node versions).
    const archive = await openArchive(target)
    const texts = new Map<string, string>()
    try {
      for (const entry of archive.entries) {
        if (!names.includes(entry.fileName)) continue
        if (entry.uncompressedSize > MAX_METADATA)
          throw new LauncherError('USER_MOD_INVALID', 'Metadane moda są zbyt duże.')
        texts.set(entry.fileName, (await archive.read(entry, MAX_METADATA)).toString('utf8'))
      }
      return texts
    } finally {
      await archive.close()
    }
  }
  const zip = await open(target, { lazyEntries: true, autoClose: false })
  const texts = new Map<string, string>()
  try {
    await walkEntries(zip, async (entry) => {
      if (!names.includes(entry.fileName)) return false
      if (entry.uncompressedSize > MAX_METADATA)
        throw new LauncherError('USER_MOD_INVALID', 'Metadane moda są zbyt duże.')
      texts.set(entry.fileName, (await readEntry(zip, entry)).toString('utf8'))
      return texts.size === names.length
    })
    return texts
  } finally {
    zip.close()
  }
}

// Read metadata only; never extract or execute user JARs.
export async function modIds(path: string): Promise<string[]> {
  const ids = new Set<string>()
  for (const [name, text] of await readTexts(path, METADATA)) {
    if (name === 'fabric.mod.json') {
      const metadata = z
        .object({ id: z.string().regex(/^[a-z][a-z0-9_-]*$/) })
        .parse(JSON.parse(text))
      ids.add(metadata.id)
    } else {
      // Recognize ordinary literal modId assignments; complex TOML remains loader-validated.
      let modSection = false
      for (const line of text.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) modSection = /^\s*\[\[mods\]\]\s*(?:#.*)?$/.test(line)
        const match =
          modSection && line.match(/^\s*modId\s*=\s*["']([a-z][a-z0-9_-]*)["']\s*(?:#.*)?$/)
        if (match) ids.add(match[1])
      }
    }
  }
  return [...ids]
}

/** What a mod JAR says about itself, for reports. Every field is best effort. */
export interface ModInfo {
  ids: string[]
  name?: string
  version?: string
  license?: string
}

const text = (value: unknown, max = 120): string | undefined =>
  typeof value === 'string' && value.trim() && !value.includes('${')
    ? value.trim().slice(0, max)
    : undefined

/** A literal `key = "value"` (or 'value') TOML assignment on one line. */
function assignment(line: string, key: string): string | undefined {
  const match = line.match(
    new RegExp(`^\\s*${key}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)')\\s*(?:#.*)?$`)
  )
  return match ? (match[1] ?? match[2]) : undefined
}

/**
 * Mod id, display name, version and licence from fabric.mod.json or (neoforge.)mods.toml. Best
 * effort: unusual metadata yields fewer fields, never an error. A buffer is a JAR read from an
 * archive.
 */
export async function modInfo(target: string | Buffer): Promise<ModInfo> {
  let texts: Map<string, string>
  try {
    texts = await readTexts(target, [...METADATA, 'META-INF/MANIFEST.MF'])
  } catch {
    return { ids: [] }
  }
  const info: ModInfo = { ids: [] }
  const fabric = texts.get('fabric.mod.json')
  if (fabric) {
    try {
      const data = JSON.parse(fabric) as Record<string, unknown>
      if (typeof data.id === 'string') info.ids.push(data.id.slice(0, 64))
      info.name = text(data.name)
      info.version = text(data.version, 60)
      info.license = Array.isArray(data.license)
        ? text(data.license.filter((entry) => typeof entry === 'string').join(', '))
        : text(data.license)
    } catch {
      // Not JSON: leave the fields empty.
    }
  }
  const toml = texts.get('META-INF/neoforge.mods.toml') ?? texts.get('META-INF/mods.toml')
  if (toml) {
    let section = ''
    for (const line of toml.split(/\r?\n/)) {
      const header = line.match(/^\s*(\[\[?[^\]]+\]\]?)/)
      if (header) {
        section = header[1].replace(/\s+/g, '')
        continue
      }
      if (section === '') info.license ??= text(assignment(line, 'license'))
      if (section === '[[mods]]') {
        const id = assignment(line, 'modId')
        if (id && /^[a-z][a-z0-9_-]{0,63}$/.test(id) && !info.ids.includes(id)) info.ids.push(id)
        info.name ??= text(assignment(line, 'displayName'))
        info.version ??= text(assignment(line, 'version'), 60)
      }
    }
  }
  if (!info.version) {
    const manifest = texts.get('META-INF/MANIFEST.MF')
    const match = manifest?.match(/^Implementation-Version:\s*(.+)$/m)
    info.version = text(match?.[1], 60)
  }
  return info
}

/** A dependency a NeoForge or Forge mod declares in its mods.toml. */
export interface ModDependency {
  /** The mod id the [[dependencies.<owner>]] block belongs to. */
  owner: string
  modId: string
  /** required, optional, incompatible or discouraged (older files: mandatory = true/false). */
  type: string
  /** BOTH, CLIENT or SERVER: the side the dependency must be present on. */
  side: string
}

/** Dependencies declared in (neoforge.)mods.toml, with their sides. Best effort, never throws. */
export async function modDependencies(path: string): Promise<ModDependency[]> {
  let texts: Map<string, string>
  try {
    texts = await readTexts(path, ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml'])
  } catch {
    return []
  }
  const toml = texts.get('META-INF/neoforge.mods.toml') ?? texts.get('META-INF/mods.toml')
  if (!toml) return []
  const result: ModDependency[] = []
  let current: ModDependency | null = null
  for (const line of toml.split(/\r?\n/)) {
    const header = line.match(/^\s*\[\[\s*dependencies\.["']?([a-z0-9_-]+)["']?\s*\]\]/)
    if (header) {
      current = { owner: header[1], modId: '', type: 'required', side: 'BOTH' }
      result.push(current)
      continue
    }
    if (/^\s*\[/.test(line)) {
      current = null
      continue
    }
    if (!current) continue
    const modId = assignment(line, 'modId')
    if (modId) current.modId = modId
    const type = assignment(line, 'type')
    if (type) current.type = type.toLowerCase()
    const side = assignment(line, 'side')
    if (side) current.side = side.toUpperCase()
    const mandatory = line.match(/^\s*mandatory\s*=\s*(true|false)\b/)
    if (mandatory) current.type = mandatory[1] === 'true' ? 'required' : 'optional'
  }
  return result.filter((dependency) => dependency.modId)
}

const OPEN_LICENSE =
  /\b(MIT|Apache|LGPL|AGPL|GPL|MPL|BSD|0BSD|ISC|CC0|Unlicense|Zlib|CC[- ]?BY|EUPL|WTFPL|BSL|Boost|Artistic|OSL|Public Domain)\b/i

/**
 * True when the licence does not clearly allow sharing the file: missing, "All Rights Reserved",
 * custom or unknown. A hint for the pack author, not a legal judgement.
 */
export function licenseNeedsCheck(license: string | undefined): boolean {
  if (!license) return true
  if (/all\s*rights\s*reserved|\bARR\b|proprietary|unlicensed|no\s*license/i.test(license))
    return true
  return !OPEN_LICENSE.test(license)
}
