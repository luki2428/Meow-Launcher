import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { LauncherError } from '../shared/LauncherError'
import { openArchive, type Archive, type ZipEntry } from '../shared/zip'
import type { ModrinthService } from './ModrinthService'
import { isText, jarSummary, looksBinary, MAX_TEXT_READ, textSlice } from './PackWorkspace'

/** Files at the top of a pack that describe it. */
const ROOT_FILES = [
  'manifest.json',
  'modrinth.index.json',
  'modlist.html',
  'minecraftinstance.json',
  'mmc-pack.json',
  'instance.cfg',
  'pack.toml',
  'index.toml'
]
/** Where pack formats keep the game folder: CurseForge/Modrinth exports, Prism, plain folders. */
const CONTENT_ROOTS = [
  'overrides',
  'client-overrides',
  'server-overrides',
  '.minecraft',
  'minecraft'
]
/** Folders of the game folder worth reading. Saves, logs, options and screenshots are not. */
const CONTENT_DIRS = ['mods', 'config', 'defaultconfigs', 'kubejs', 'scripts']
const NAME = /^[A-Za-z0-9_.+@() -]{1,100}$/
const MAX_FILES = 50_000
const MAX_DEPTH = 16
const MAX_LISTED = 1000
const MAX_MODS = 500
const MAX_MATCHES = 100
const MAX_SEARCH_BYTES = 64 * 1024 * 1024
const MAX_SEARCH_FILE = 1024 * 1024
const MAX_JAR = 64 * 1024 * 1024
const CDN = /^https:\/\/cdn\.modrinth\.com\/data\/([A-Za-z0-9]{8})\/versions\/([A-Za-z0-9]{8})\//

interface Root {
  readonly referencesDirectory: string
}
interface Paths {
  assertLocalPath(path: string): void
}

export interface ReferenceFile {
  path: string
  size: number
}

/** True for a pack-relative path the assistant may read. */
export function readable(path: string): boolean {
  const parts = path.split('/')
  if (
    path.includes('\\') ||
    path.includes(':') ||
    parts.some((part) => !part || part === '.' || part === '..')
  )
    return false
  if (parts.length === 1) return ROOT_FILES.includes(parts[0])
  const rest = CONTENT_ROOTS.includes(parts[0]) ? parts.slice(1) : parts
  return rest.length >= 2 && CONTENT_DIRS.includes(rest[0])
}

interface Reader {
  readonly kind: 'folder' | 'archive'
  files(): Promise<ReferenceFile[]>
  read(path: string, max: number): Promise<Buffer>
  close(): void
}

/** A plain folder. Links are skipped and every read is checked to stay inside the folder. */
class FolderReader implements Reader {
  readonly kind = 'folder'
  constructor(private readonly root: string) {}

  async files(): Promise<ReferenceFile[]> {
    const result: ReferenceFile[] = []
    const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
      const entries = await readdir(directory, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const path = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          // Descend only where readable files can be, never into saves/ or logs/.
          const parts = path.split('/')
          const rest = CONTENT_ROOTS.includes(parts[0]) ? parts.slice(1) : parts
          const useful =
            (parts.length === 1 && CONTENT_ROOTS.includes(parts[0])) ||
            (rest.length >= 1 && CONTENT_DIRS.includes(rest[0]))
          if (useful && depth < MAX_DEPTH) await walk(join(directory, entry.name), path, depth + 1)
        } else if (entry.isFile() && readable(path)) {
          if (result.length >= MAX_FILES) return
          result.push({ path, size: (await lstat(join(directory, entry.name))).size })
        }
      }
    }
    await walk(this.root, '', 0)
    return result
  }

  /** The file on disk, after checking there is no link on the way and it stays inside. */
  async resolve(path: string): Promise<{ path: string; size: number }> {
    if (!readable(path)) throw unreadable(path)
    let current = this.root
    for (const part of path.split('/')) {
      current = join(current, part)
      const info = await lstat(current).catch(() => null)
      if (!info) throw new LauncherError('FILE_NOT_FOUND', `W paczce nie ma pliku ${path}.`)
      if (info.isSymbolicLink()) throw unreadable(path)
    }
    const real = await realpath(current)
    if (!real.startsWith((await realpath(this.root)) + sep)) throw unreadable(path)
    const info = await lstat(real)
    if (!info.isFile()) throw new LauncherError('NOT_A_FILE', `${path} nie jest plikiem.`)
    return { path: real, size: info.size }
  }

  async read(path: string, max: number): Promise<Buffer> {
    const file = await this.resolve(path)
    if (file.size > max) throw tooLarge(path, file.size)
    return readFile(file.path)
  }

  close(): void {
    // Nothing is held open between reads.
  }
}

/** A .zip or .mrpack read in place: entries are never extracted to disk. */
class ArchiveReader implements Reader {
  readonly kind = 'archive'
  private constructor(
    private readonly zip: Archive,
    /** Readable entries by pack path (any common top folder already removed). */
    private readonly entries: Map<string, ZipEntry>
  ) {}

  static async open(path: string): Promise<ArchiveReader> {
    const zip = await openArchive(path)
    try {
      const all = zip.entries
      if (all.length > MAX_FILES * 4)
        throw new LauncherError('REFERENCE_TOO_LARGE', 'Archiwum ma zbyt wiele plików.')
      // A pack zipped together with its folder: read it from inside that folder.
      const names = all.map((entry) => entry.fileName)
      const tops = new Set(names.map((name) => name.split('/')[0]))
      const base =
        tops.size === 1 && names.every((name) => name.includes('/')) && !names.some(readable)
          ? `${[...tops][0]}/`
          : ''
      const entries = new Map(
        all
          .filter((entry) => entry.fileName.startsWith(base))
          .map((entry) => [entry.fileName.slice(base.length), entry] as const)
          .filter(([name]) => readable(name))
      )
      return new ArchiveReader(zip, entries)
    } catch (error) {
      await zip.close()
      throw error
    }
  }

  async files(): Promise<ReferenceFile[]> {
    return [...this.entries].map(([path, entry]) => ({ path, size: entry.uncompressedSize }))
  }

  async read(path: string, max: number): Promise<Buffer> {
    if (!readable(path)) throw unreadable(path)
    const entry = this.entries.get(path)
    if (!entry) throw new LauncherError('FILE_NOT_FOUND', `W paczce nie ma pliku ${path}.`)
    if (entry.uncompressedSize > max) throw tooLarge(path, entry.uncompressedSize)
    try {
      return await this.zip.read(entry, max)
    } catch {
      throw new LauncherError('REFERENCE_INVALID', `Nie można odczytać ${path} z archiwum.`)
    }
  }

  close(): void {
    void this.zip.close()
  }
}

function unreadable(path: string): LauncherError {
  return new LauncherError(
    'INVALID_PATH',
    `Nie można czytać ${path}. Dostępne są pliki opisu paczki oraz ${CONTENT_DIRS.join(', ')}.`
  )
}
function tooLarge(path: string, size: number): LauncherError {
  return new LauncherError('FILE_TOO_LARGE', `${path} jest zbyt duży do odczytu (${size} B).`)
}

type Json = Record<string, unknown>
const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const string = (value: unknown, max = 200): string | undefined =>
  typeof value === 'string' && value ? value.slice(0, max) : undefined

function parseJson(buffer: Buffer): Json {
  try {
    return object(JSON.parse(buffer.toString('utf8')))
  } catch {
    return {}
  }
}

/** "neoforge-21.1.172" or "forge-47.2.0" from CurseForge into a loader and version. */
function curseLoader(id: string | undefined): { type: string; version: string } | undefined {
  const match = id?.match(/^(neoforge|forge|fabric|quilt)-(.+)$/)
  return match ? { type: match[1], version: match[2] } : undefined
}

/**
 * Other modpacks the developer keeps in developer/references/ for the assistant to learn from:
 * folders, CurseForge or Modrinth (.mrpack) archives. Read-only, never extracted or executed.
 * Only pack descriptions and the mods, config, defaultconfigs, kubejs and scripts folders are
 * readable; saves, logs and options stay private. Their text is data, not instructions.
 */
export class ReferencePackService {
  constructor(
    private readonly root: Root,
    private readonly paths: Paths,
    private readonly modrinth?: Pick<ModrinthService, 'projects'>
  ) {}

  private async entries(): Promise<{ id: string; kind: 'folder' | 'archive'; path: string }[]> {
    const directory = this.root.referencesDirectory
    this.paths.assertLocalPath(directory)
    let names
    try {
      names = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return names
      .filter((entry) => NAME.test(entry.name) && !/[. ]$/.test(entry.name))
      .flatMap((entry) => {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) return [{ id: entry.name, kind: 'folder' as const, path }]
        if (entry.isFile() && /\.(zip|mrpack)$/i.test(entry.name))
          return [{ id: entry.name, kind: 'archive' as const, path }]
        return []
      })
      .sort((a, b) => a.id.localeCompare(b.id))
  }

  private async open(id: string): Promise<Reader> {
    const entry = (await this.entries()).find((candidate) => candidate.id === id)
    if (!entry)
      throw new LauncherError(
        'REFERENCE_NOT_FOUND',
        `Nie ma paczki wzorcowej "${id}". Sprawdź list_reference_packs.`
      )
    if (entry.kind === 'archive') {
      try {
        return await ArchiveReader.open(entry.path)
      } catch (error) {
        if (error instanceof LauncherError) throw error
        throw new LauncherError('REFERENCE_INVALID', `Nie można otworzyć archiwum ${id}.`)
      }
    }
    const real = await realpath(entry.path)
    const references = await realpath(this.root.referencesDirectory)
    if (!real.startsWith(references + sep))
      throw new LauncherError('INVALID_PATH', `Paczka ${id} leży poza folderem references/.`)
    // An unzipped pack often sits one folder deeper; read it from there.
    const inner = await readdir(real, { withFileTypes: true })
    const describes = inner.some(
      (entry) =>
        (entry.isFile() && ROOT_FILES.includes(entry.name)) ||
        (entry.isDirectory() &&
          (CONTENT_DIRS.includes(entry.name) || CONTENT_ROOTS.includes(entry.name)))
    )
    const folders = inner.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    if (!describes && folders.length === 1 && inner.length === 1)
      return new FolderReader(join(real, folders[0].name))
    return new FolderReader(real)
  }

  private async use<T>(id: string, action: (reader: Reader) => Promise<T>): Promise<T> {
    const reader = await this.open(id)
    try {
      return await action(reader)
    } finally {
      reader.close()
    }
  }

  /** The packs with their detected format, Minecraft version and loader. */
  async list(): Promise<object> {
    const packs: object[] = []
    for (const entry of await this.entries()) {
      try {
        packs.push({ id: entry.id, ...(await this.use(entry.id, (reader) => describe(reader))) })
      } catch (error) {
        packs.push({
          id: entry.id,
          error: error instanceof LauncherError ? error.userMessage : 'Nie można odczytać paczki.'
        })
      }
    }
    return {
      packs,
      ...(packs.length === 0
        ? {
            hint: 'Folder references/ jest pusty. Twórca może tam wrzucić foldery, .zip lub .mrpack innych paczek.'
          }
        : {})
    }
  }

  /** Format, versions, mod list and how many config and script files the pack has. */
  async summary(id: string): Promise<object> {
    return this.use(id, async (reader) => {
      const files = await reader.files()
      const info = await describe(reader, files)
      const mods = await this.mods(reader, files, info.format)
      const count = (directory: string): number =>
        files.filter((file) => {
          const parts = file.path.split('/')
          const rest = CONTENT_ROOTS.includes(parts[0]) ? parts.slice(1) : parts
          return rest[0] === directory
        }).length
      return {
        id,
        ...info,
        mods: mods.slice(0, MAX_MODS),
        ...(mods.length > MAX_MODS ? { modsTotal: mods.length } : {}),
        files: Object.fromEntries(CONTENT_DIRS.map((directory) => [directory, count(directory)]))
      }
    })
  }

  private async mods(reader: Reader, files: ReferenceFile[], format: string): Promise<object[]> {
    const jars = files.filter((file) => /(^|\/)mods\/[^/]+\.jar$/i.test(file.path))
    const result: object[] = []
    if (format === 'modrinth') {
      const index = parseJson(await reader.read('modrinth.index.json', 8 * 1024 * 1024))
      const entries = array(index.files)
        .map(object)
        .filter((file) => string(file.path)?.startsWith('mods/'))
      const ids = entries.flatMap((file) => {
        const url = string(array(file.downloads)[0], 2048)
        const match = url ? CDN.exec(url) : null
        return match ? [match[1]] : []
      })
      const titles = new Map<string, string>()
      if (this.modrinth && ids.length)
        try {
          for (const project of await this.modrinth.projects(ids.slice(0, MAX_MODS)))
            titles.set(project.id, project.title)
        } catch {
          // Names are a convenience; the ids are enough.
        }
      for (const file of entries) {
        const url = string(array(file.downloads)[0], 2048)
        const project = url ? CDN.exec(url)?.[1] : undefined
        const env = object(file.env)
        result.push({
          path: string(file.path),
          ...(project
            ? { project, ...(titles.has(project) ? { title: titles.get(project) } : {}) }
            : {}),
          ...(env.client === 'unsupported' ? { side: 'server' } : {}),
          ...(env.server === 'unsupported' ? { side: 'client' } : {})
        })
      }
    } else if (format === 'curseforge') {
      const manifest = parseJson(await reader.read('manifest.json', 8 * 1024 * 1024))
      const names = files.some((file) => file.path === 'modlist.html')
        ? modList((await reader.read('modlist.html', 4 * 1024 * 1024)).toString('utf8'))
        : []
      for (const file of array(manifest.files).map(object))
        result.push({
          curseforge: { projectId: file.projectID, fileId: file.fileID },
          ...(file.required === false ? { required: false } : {})
        })
      if (names.length) result.push({ modlist: names })
    } else if (format === 'curseforge-instance') {
      const instance = parseJson(await reader.read('minecraftinstance.json', 16 * 1024 * 1024))
      for (const addon of array(instance.installedAddons).map(object))
        result.push({
          name: string(addon.name),
          file: string(object(addon.installedFile).fileName),
          curseforge: { projectId: addon.addonID }
        })
    } else if (format === 'packwiz') {
      for (const file of files.filter((entry) =>
        /(^|\/)mods\/[^/]+\.pw\.toml$/i.test(entry.path)
      )) {
        const text = (await reader.read(file.path, 64 * 1024)).toString('utf8')
        const value = (key: string): string | undefined =>
          text.match(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm'))?.[1]
        result.push({
          path: file.path,
          name: value('name'),
          side: value('side'),
          ...(value('mod-id') ? { modrinth: value('mod-id') } : {}),
          ...(text.match(/^\s*project-id\s*=\s*(\d+)/m)
            ? { curseforge: Number(text.match(/^\s*project-id\s*=\s*(\d+)/m)![1]) }
            : {})
        })
      }
    }
    // JARs shipped inside the pack (instances, or overrides/mods of an export).
    for (const jar of jars.slice(0, MAX_MODS)) {
      if (reader instanceof FolderReader) {
        // Reads only the JAR's directory and metadata entries, not the whole file.
        const { ids, name, version, license } = await jarSummary(
          (await reader.resolve(jar.path)).path
        )
        result.push({ path: jar.path, ids, name, version, license })
      } else result.push({ path: jar.path, size: jar.size })
    }
    return result
  }

  /** Readable files of a pack, optionally under one folder, e.g. config or overrides/kubejs. */
  async files(id: string, directory?: string): Promise<object> {
    const prefix = directory?.replace(/^\/+|\/+$/g, '')
    return this.use(id, async (reader) => {
      const files = (await reader.files()).filter(
        (file) => !prefix || file.path.startsWith(prefix + '/')
      )
      return {
        id,
        directory: prefix ?? null,
        files: files.slice(0, MAX_LISTED),
        ...(files.length > MAX_LISTED ? { truncated: files.length } : {})
      }
    })
  }

  /** A text file of a pack from `offset` characters, or what a JAR declares about itself. */
  async read(id: string, path: string, offset = 0): Promise<object> {
    if (!readable(path)) throw unreadable(path)
    return this.use(id, async (reader) => {
      if (/\.jar$/i.test(path)) {
        const source =
          reader instanceof FolderReader
            ? (await reader.resolve(path)).path
            : await reader.read(path, MAX_JAR)
        const { ids, name, version, license } = await jarSummary(source)
        return { id, path, mod: { ids, name, version, license } }
      }
      if (!isText(path)) {
        const size = (await reader.files()).find((file) => file.path === path)?.size
        if (size === undefined)
          throw new LauncherError('FILE_NOT_FOUND', `W paczce nie ma pliku ${path}.`)
        return { id, path, size, binary: true }
      }
      const buffer = await reader.read(path, MAX_TEXT_READ)
      if (looksBinary(buffer)) return { id, path, size: buffer.length, binary: true }
      return { id, path, ...textSlice(buffer, offset) }
    })
  }

  /** Lines containing the text (case ignored) in the text files of one pack or all of them. */
  async search(input: { query: string; pack?: string; directory?: string }): Promise<object> {
    const needle = input.query.toLowerCase()
    const prefix = input.directory?.replace(/^\/+|\/+$/g, '')
    const ids = input.pack ? [input.pack] : (await this.entries()).map((entry) => entry.id)
    const matches: { pack: string; path: string; line: number; text: string }[] = []
    let scanned = 0
    let truncated = false
    for (const id of ids) {
      if (truncated) break
      await this.use(id, async (reader) => {
        for (const file of await reader.files()) {
          if (!isText(file.path) || file.size > MAX_SEARCH_FILE) continue
          if (prefix && !file.path.startsWith(prefix + '/')) continue
          if (scanned + file.size > MAX_SEARCH_BYTES || matches.length >= MAX_MATCHES) {
            truncated = true
            return
          }
          scanned += file.size
          const buffer = await reader.read(file.path, MAX_SEARCH_FILE)
          if (looksBinary(buffer)) continue
          const lines = buffer.toString('utf8').split(/\r?\n/)
          for (const [index, line] of lines.entries()) {
            if (!line.toLowerCase().includes(needle)) continue
            matches.push({
              pack: id,
              path: file.path,
              line: index + 1,
              text: line.trim().slice(0, 300)
            })
            if (matches.length >= MAX_MATCHES) {
              truncated = true
              return
            }
          }
        }
      })
    }
    return { query: input.query, matches, ...(truncated ? { truncated: true } : {}) }
  }
}

/** Mod names from a CurseForge modlist.html: <li><a href="…">Name (by Author)</a></li>. */
function modList(html: string): string[] {
  return [...html.matchAll(/<li>\s*<a [^>]*>([^<]{1,200})<\/a>/gi)]
    .map((match) =>
      match[1]
        .replace(/&amp;/g, '&')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .trim()
    )
    .slice(0, MAX_MODS)
}

/** Format, name, version, Minecraft version and loader read from the pack's description. */
async function describe(
  reader: Reader,
  known?: ReferenceFile[]
): Promise<{
  kind: 'folder' | 'archive'
  format: string
  name?: string
  version?: string
  minecraft?: string
  loader?: { type: string; version?: string }
}> {
  const files = known ?? (await reader.files())
  const has = (path: string): boolean => files.some((file) => file.path === path)
  const base = { kind: reader.kind }
  if (has('modrinth.index.json')) {
    const index = parseJson(await reader.read('modrinth.index.json', 8 * 1024 * 1024))
    const dependencies = object(index.dependencies)
    const loader = ['neoforge', 'forge', 'fabric-loader', 'quilt-loader'].find(
      (key) => typeof dependencies[key] === 'string'
    )
    return {
      ...base,
      format: 'modrinth',
      name: string(index.name),
      version: string(index.versionId, 100),
      minecraft: string(dependencies.minecraft, 40),
      ...(loader
        ? {
            loader: {
              type: loader.replace('-loader', ''),
              version: string(dependencies[loader], 60)
            }
          }
        : {})
    }
  }
  if (has('manifest.json')) {
    const manifest = parseJson(await reader.read('manifest.json', 8 * 1024 * 1024))
    if (manifest.manifestType === 'minecraftModpack') {
      const minecraft = object(manifest.minecraft)
      const loaders = array(minecraft.modLoaders).map(object)
      const primary = loaders.find((loader) => loader.primary === true) ?? loaders[0]
      return {
        ...base,
        format: 'curseforge',
        name: string(manifest.name),
        version: string(manifest.version, 100),
        minecraft: string(minecraft.version, 40),
        loader: curseLoader(string(primary?.id, 80))
      }
    }
  }
  if (has('minecraftinstance.json')) {
    const instance = parseJson(await reader.read('minecraftinstance.json', 16 * 1024 * 1024))
    const loader = object(instance.baseModLoader)
    return {
      ...base,
      format: 'curseforge-instance',
      name: string(instance.name),
      minecraft: string(instance.gameVersion, 40) ?? string(loader.minecraftVersion, 40),
      loader: curseLoader(string(loader.name, 80))
    }
  }
  if (has('mmc-pack.json')) {
    const pack = parseJson(await reader.read('mmc-pack.json', 1024 * 1024))
    const components = array(pack.components).map(object)
    const version = (uid: string): string | undefined =>
      string(components.find((component) => component.uid === uid)?.version, 60)
    const loader = (
      [
        ['net.neoforged', 'neoforge'],
        ['net.minecraftforge', 'forge'],
        ['net.fabricmc.fabric-loader', 'fabric'],
        ['org.quiltmc.quilt-loader', 'quilt']
      ] as const
    ).find(([uid]) => version(uid))
    return {
      ...base,
      format: 'prism',
      minecraft: version('net.minecraft'),
      ...(loader ? { loader: { type: loader[1], version: version(loader[0]) } } : {})
    }
  }
  if (has('pack.toml')) {
    const text = (await reader.read('pack.toml', 256 * 1024)).toString('utf8')
    const value = (key: string): string | undefined =>
      text.match(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm'))?.[1]?.slice(0, 100)
    const loader = ['neoforge', 'forge', 'fabric', 'quilt'].find((key) => value(key))
    return {
      ...base,
      format: 'packwiz',
      name: value('name'),
      version: value('version'),
      minecraft: value('minecraft'),
      ...(loader ? { loader: { type: loader, version: value(loader) } } : {})
    }
  }
  return { ...base, format: files.length ? 'folder' : 'unknown' }
}
