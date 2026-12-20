import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { WorkspaceInfo } from '../../shared/developer'
import { LauncherError } from '../shared/LauncherError'
import { inside } from '../shared/validation'
import { packPathSchema } from './manifest'
import { licenseNeedsCheck, modInfo, type ModInfo } from './ModMetadata'

/** Folders of overrides/, the same as the launcher's pack folders. */
export const PACK_DIRS = ['mods', 'config', 'defaultconfigs', 'kubejs'] as const
/** Folders the AI assistant may write to: configuration and scripts, never mod JARs. */
export const TEXT_DIRS = ['config', 'defaultconfigs', 'kubejs'] as const
/** Files read and written as text. Anything else is reported by name and size only. */
export const TEXT_EXTENSIONS = [
  '.toml',
  '.json',
  '.json5',
  '.jsonc',
  '.cfg',
  '.conf',
  '.properties',
  '.txt',
  '.ini',
  '.yml',
  '.yaml',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.zs',
  '.snbt',
  '.mcfunction',
  '.mcmeta',
  '.md',
  '.csv',
  '.lang',
  '.xml',
  '.html'
]

const MAX_FILES = 20000
const MAX_DEPTH = 16
const MAX_OVERWRITE = 64 * 1024
export const MAX_TEXT_READ = 2 * 1024 * 1024
const MAX_TEXT_WRITE = 512 * 1024
export const MAX_CHARS = 60_000

const DIRECTORY_RULE = `dozwolone katalogi to ${PACK_DIRS.join(', ')}`
const TEXTURE_PATH =
  /^kubejs\/assets\/[a-z0-9_.-]+\/textures\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+\.png$/

interface Root {
  /** The developer folder: manifest.json, overrides/, overwrite.txt. */
  readonly directory: string
  /** Throws unless the path is inside the installation folder with no links on the way. */
  assertLocalPath(path: string): void
}

/** A file of overrides/, addressed by its path in the game folder. */
export interface OverrideFile {
  /** For example config/jei/jei-client.ini or mods/legacy.jar. */
  path: string
  absolute: string
  size: number
}

/** An override as the test game installs it: copied from disk and checked like a download. */
export interface LocalFile {
  path: string
  sha256: string
  size: number
  overwrite?: boolean
}

export interface OverwriteRule {
  pattern: string
  regex: RegExp
}

export const isText = (path: string): boolean =>
  TEXT_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension))

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A glob of overwrite.txt or server-pack.txt: `*` within a folder, `**` across folders. */
export function rule(pattern: string): OverwriteRule {
  const source = pattern
    .split('**')
    .map((part) =>
      part
        .split('*')
        .map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*')
    )
    .join('.*')
  return { pattern, regex: new RegExp(`^${source}$`) }
}

/** Text of a file read for the assistant, from `offset` characters, at most MAX_CHARS of it. */
export function textSlice(
  buffer: Buffer,
  offset: number
): { text: string; offset: number; nextOffset: number | null; totalChars: number } {
  const all = buffer.toString('utf8')
  const text = all.slice(offset, offset + MAX_CHARS)
  const end = offset + text.length
  return { text, offset, nextOffset: end < all.length ? end : null, totalChars: all.length }
}

/** True when the bytes look binary: a NUL in the first 8 KB. */
export const looksBinary = (buffer: Buffer): boolean => buffer.subarray(0, 8192).includes(0)

/** Git's object id of the file content: SHA-1 of "blob <size>\0" followed by the bytes. */
export async function gitBlobSha(path: string): Promise<string> {
  const size = (await lstat(path)).size
  const hash = createHash('sha1').update(`blob ${size}\0`)
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** Hex digest of a file, read as a stream. */
export async function fileDigest(path: string, algorithm: 'sha256' | 'sha512'): Promise<string> {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/**
 * The developer folder laid out like the pack repository (luki2428/meow-pack): manifest.json,
 * overrides/ with config, defaultconfigs, kubejs and mods that are not on Modrinth, and
 * overwrite.txt. The same rules as the repository's build apply, so the test game installs
 * exactly what the published pack will contain.
 */
export class PackWorkspace {
  /** Digests by file, valid while size and both timestamps stay the same. */
  private readonly digests = new Map<string, { stamp: string; value: string }>()

  constructor(
    private readonly root: Root,
    /** Moves a file the assistant deletes to the system trash; plain removal in tests. */
    private readonly trash: (path: string) => Promise<void> = (path) => rm(path)
  ) {}

  /**
   * A file's digest, reused while its size, modification and change times are unchanged. Every
   * edit of the pack re-checks it, and overrides/ may hold large JARs. Only for the test game and
   * display: pull and publish always hash afresh.
   */
  async cachedDigest(absolute: string, kind: 'sha256' | 'git'): Promise<string> {
    const info = await lstat(absolute)
    const stamp = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`
    const key = `${kind}:${absolute}`
    const known = this.digests.get(key)
    if (known?.stamp === stamp) return known.value
    const value = kind === 'git' ? await gitBlobSha(absolute) : await fileDigest(absolute, 'sha256')
    this.digests.set(key, { stamp, value })
    if (this.digests.size > MAX_FILES * 2) this.digests.clear()
    return value
  }

  get directory(): string {
    return this.root.directory
  }
  get overridesDirectory(): string {
    return join(this.root.directory, 'overrides')
  }
  get overwriteFile(): string {
    return join(this.root.directory, 'overwrite.txt')
  }
  get referencesDirectory(): string {
    return join(this.root.directory, 'references')
  }
  /** Launcher bookkeeping (sync state, backups). Never published. */
  get stateDirectory(): string {
    return join(this.root.directory, '.meow')
  }

  /** Creates the folders the developer drops files into. */
  async ensure(): Promise<void> {
    for (const path of [
      join(this.overridesDirectory, 'mods'),
      join(this.overridesDirectory, 'config'),
      this.referencesDirectory
    ]) {
      this.root.assertLocalPath(path)
      await mkdir(path, { recursive: true })
    }
  }

  /** Counts for the settings screen: overrides, mod JARs, problems and reference packs. */
  async info(): Promise<WorkspaceInfo> {
    const { files, problems } = await this.scan()
    let references = 0
    this.root.assertLocalPath(this.referencesDirectory)
    try {
      for (const entry of await readdir(this.referencesDirectory, { withFileTypes: true }))
        if (
          (entry.isDirectory() && !entry.isSymbolicLink()) ||
          (entry.isFile() && /\.(zip|mrpack)$/i.test(entry.name))
        )
          references++
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return {
      directory: this.root.directory,
      overrides: {
        files: files.length,
        mods: files.filter((file) => /^mods\/[^/]+\.jar$/i.test(file.path)).length
      },
      problems,
      references
    }
  }

  /** Absolute path of an override, e.g. config/a.toml; refuses anything outside overrides/. */
  overridePath(path: string): string {
    if (!packPathSchema.safeParse(path).success)
      throw new LauncherError('INVALID_PATH', `Nieprawidłowa ścieżka pliku: ${path}`)
    const absolute = inside(this.overridesDirectory, path)
    this.root.assertLocalPath(absolute)
    return absolute
  }

  /**
   * Every file of overrides/ that belongs to the pack, as the repository's build sees it: only
   * the four pack folders, safe names, no links. README.md at the top and .gitkeep are skipped.
   */
  async scan(): Promise<{ files: OverrideFile[]; problems: string[] }> {
    const files: OverrideFile[] = []
    const problems: string[] = []
    this.root.assertLocalPath(this.overridesDirectory)
    const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (!prefix && (error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      entries.sort((a, b) => byName(a.name, b.name))
      for (const entry of entries) {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name
        const absolute = join(directory, entry.name)
        if (entry.isSymbolicLink()) {
          problems.push(`overrides/${path}: dowiązania nie są obsługiwane`)
          continue
        }
        if (entry.isDirectory()) {
          if (!prefix && !(PACK_DIRS as readonly string[]).includes(entry.name))
            problems.push(`overrides/${path}: ${DIRECTORY_RULE}`)
          else if (depth >= MAX_DEPTH) problems.push(`overrides/${path}: zbyt głęboko zagnieżdżone`)
          else await walk(absolute, path, depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        if (entry.name === '.gitkeep' || (!prefix && entry.name === 'README.md')) continue
        if (!packPathSchema.safeParse(path).success) {
          problems.push(
            prefix
              ? `overrides/${path}: nieprawidłowa nazwa (dozwolone litery, cyfry i _.+@() -)`
              : `overrides/${path}: pliki muszą leżeć w katalogach (${PACK_DIRS.join(', ')})`
          )
          continue
        }
        if (files.length >= MAX_FILES)
          throw new LauncherError('WORKSPACE_TOO_LARGE', 'Folder overrides/ ma zbyt wiele plików.')
        files.push({ path, absolute, size: (await lstat(absolute)).size })
      }
    }
    await walk(this.overridesDirectory, '', 0)
    return { files, problems }
  }

  /**
   * Rules of overwrite.txt: one path or pattern per line relative to overrides/, `*` within a
   * folder, `**` across folders, `#` starts a comment. The same syntax as the pack repository.
   */
  async overwriteRules(): Promise<OverwriteRule[]> {
    return (await this.lines(this.overwriteFile)).map(rule)
  }

  /** server-pack.txt: `+pattern` always goes to the server pack, `-pattern` never does. */
  get serverRulesFile(): string {
    return join(this.root.directory, 'server-pack.txt')
  }

  async serverRules(): Promise<{ include: OverwriteRule[]; exclude: OverwriteRule[] }> {
    const include: OverwriteRule[] = []
    const exclude: OverwriteRule[] = []
    for (const line of await this.lines(this.serverRulesFile)) {
      const sign = line[0]
      const pattern = line.slice(1).trim()
      if ((sign !== '+' && sign !== '-') || !pattern)
        throw new LauncherError(
          'WORKSPACE_INVALID',
          `server-pack.txt: każda linia zaczyna się od + (zawsze na serwer) albo - (nigdy), a nie "${line}".`
        )
      ;(sign === '+' ? include : exclude).push(rule(pattern))
    }
    return { include, exclude }
  }

  /** Lines of a small rules file without comments and blanks; none when it does not exist. */
  private async lines(path: string): Promise<string[]> {
    this.root.assertLocalPath(path)
    let text: string
    try {
      if ((await lstat(path)).size > MAX_OVERWRITE)
        throw new LauncherError('WORKSPACE_INVALID', `Plik ${basename(path)} jest zbyt duży.`)
      text = await readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*/, '').trim())
      .filter(Boolean)
  }

  /**
   * Overrides with their SHA-256 and overwrite flag, for the test game. Problems that would stop
   * the repository's build stop the test too, so nothing works locally that cannot be published.
   */
  async installFiles(): Promise<LocalFile[]> {
    const { files, problems } = await this.scan()
    if (problems.length)
      throw new LauncherError(
        'LOCAL_PACK_INVALID',
        `Popraw folder overrides/: ${problems[0]}${problems.length > 1 ? ` (i ${problems.length - 1} więcej)` : ''}.`
      )
    const rules = await this.overwriteRules()
    const result: LocalFile[] = []
    for (const file of files) {
      const overwrite = rules.some((rule) => rule.regex.test(file.path))
      result.push({
        path: file.path,
        sha256: await this.cachedDigest(file.absolute, 'sha256'),
        size: file.size,
        ...(overwrite ? { overwrite: true } : {})
      })
    }
    return result
  }

  /** Mod JARs placed directly in overrides/mods. */
  async jars(): Promise<OverrideFile[]> {
    const { files } = await this.scan()
    return files.filter(
      (file) => /^mods\/[^/]+$/.test(file.path) && file.path.toLowerCase().endsWith('.jar')
    )
  }

  /** Files under overrides/ (optionally one folder of it) with their overwrite flags. */
  async list(directory?: string): Promise<object> {
    const prefix = directory?.replace(/^\/+|\/+$/g, '')
    if (prefix && !(PACK_DIRS as readonly string[]).includes(prefix.split('/')[0]))
      throw new LauncherError('INVALID_PATH', `Katalog musi być jednym z: ${PACK_DIRS.join(', ')}.`)
    const { files, problems } = await this.scan()
    const rules = await this.overwriteRules()
    const selected = files.filter((file) => !prefix || file.path.startsWith(prefix + '/'))
    return {
      directory: prefix ?? null,
      files: selected.slice(0, 2000).map((file) => ({
        path: file.path,
        size: file.size,
        ...(rules.some((rule) => rule.regex.test(file.path)) ? { overwrite: true } : {})
      })),
      ...(selected.length > 2000 ? { truncated: selected.length } : {}),
      ...(problems.length ? { problems } : {})
    }
  }

  /** A text file of overrides/, or what a mod JAR declares about itself. */
  async read(path: string, offset = 0): Promise<object> {
    const absolute = this.overridePath(path)
    let size: number
    try {
      const info = await lstat(absolute)
      if (!info.isFile()) throw new LauncherError('NOT_A_FILE', `${path} nie jest plikiem.`)
      size = info.size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new LauncherError('FILE_NOT_FOUND', `W overrides/ nie ma pliku ${path}.`)
      throw error
    }
    if (path.toLowerCase().endsWith('.jar')) return { path, size, mod: await jarSummary(absolute) }
    if (!isText(path)) return { path, size, binary: true }
    if (size > MAX_TEXT_READ)
      throw new LauncherError('FILE_TOO_LARGE', `${path} jest zbyt duży do odczytu (${size} B).`)
    const buffer = await readFile(absolute)
    if (looksBinary(buffer)) return { path, size, binary: true }
    return { path, size, ...textSlice(buffer, offset) }
  }

  /** Writes a configuration or script file. Mod JARs and other folders are refused. */
  async write(path: string, content: string): Promise<object> {
    if (!(TEXT_DIRS as readonly string[]).includes(path.split('/')[0]))
      throw new LauncherError(
        'INVALID_PATH',
        `Zapis jest możliwy tylko w ${TEXT_DIRS.join('/, ')}/. Mody dodawaj przez add_mod.`
      )
    if (!isText(path))
      throw new LauncherError(
        'INVALID_PATH',
        `Dozwolone są pliki tekstowe: ${TEXT_EXTENSIONS.join(', ')}.`
      )
    if (content.includes('\0'))
      throw new LauncherError('INVALID_CONTENT', 'Plik tekstowy nie może zawierać znaku NUL.')
    const bytes = Buffer.byteLength(content)
    if (bytes > MAX_TEXT_WRITE)
      throw new LauncherError('FILE_TOO_LARGE', `Plik może mieć najwyżej ${MAX_TEXT_WRITE} B.`)
    const absolute = this.overridePath(path)
    let created = false
    try {
      if (!(await lstat(absolute)).isFile())
        throw new LauncherError('NOT_A_FILE', `${path} nie jest plikiem.`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      created = true
    }
    const temporary = absolute + '.tmp'
    this.root.assertLocalPath(temporary)
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(temporary, content, 'utf8')
    await rename(temporary, absolute)
    return { path, bytes, created }
  }

  /**
   * Saves a PNG the launcher encoded from drawn pixel art. Only under
   * kubejs/assets/<namespace>/textures/, where KubeJS reads textures from.
   */
  async writeTexture(path: string, png: Buffer): Promise<object> {
    if (!TEXTURE_PATH.test(path))
      throw new LauncherError(
        'INVALID_PATH',
        'Tekstury zapisuj jako kubejs/assets/<namespace>/textures/<folder>/<nazwa>.png, np. kubejs/assets/kubejs/textures/item/ruby.png.'
      )
    const absolute = this.overridePath(path)
    let created = false
    try {
      if (!(await lstat(absolute)).isFile())
        throw new LauncherError('NOT_A_FILE', `${path} nie jest plikiem.`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      created = true
    }
    this.root.assertLocalPath(absolute + '.tmp')
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute + '.tmp', png)
    await rename(absolute + '.tmp', absolute)
    return { path, bytes: png.length, created }
  }

  /** Moves a file of overrides/ to the system trash (in tests: removes it) without asking. */
  async discard(path: string): Promise<void> {
    await this.trash(this.overridePath(path))
  }

  /** Removes a file of overrides/ (to the system trash in the launcher). */
  async remove(path: string): Promise<object> {
    const absolute = this.overridePath(path)
    try {
      if (!(await lstat(absolute)).isFile())
        throw new LauncherError('NOT_A_FILE', `${path} nie jest plikiem.`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new LauncherError('FILE_NOT_FOUND', `W overrides/ nie ma pliku ${path}.`)
      throw error
    }
    await this.trash(absolute)
    return { removed: path }
  }

  /**
   * Repository view of the workspace: manifest.json, overwrite.txt and every regular file under
   * overrides/ (README.md and .gitkeep included, as they are in the repository).
   */
  async repoFiles(): Promise<Map<string, string>> {
    const result = new Map<string, string>()
    for (const name of ['manifest.json', 'overwrite.txt']) {
      const absolute = join(this.root.directory, name)
      this.root.assertLocalPath(absolute)
      try {
        if ((await lstat(absolute)).isFile()) result.set(name, absolute)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    this.root.assertLocalPath(this.overridesDirectory)
    const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (depth === 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      for (const entry of entries) {
        const path = `${prefix}/${entry.name}`
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory() && depth < MAX_DEPTH)
          await walk(join(directory, entry.name), path, depth + 1)
        else if (entry.isFile()) {
          if (result.size >= MAX_FILES)
            throw new LauncherError(
              'WORKSPACE_TOO_LARGE',
              'Folder overrides/ ma zbyt wiele plików.'
            )
          result.set(path, join(directory, entry.name))
        }
      }
    }
    await walk(this.overridesDirectory, 'overrides', 0)
    return result
  }
}

/** Mod id, name, version and licence of a JAR, with a hint whether the licence needs a look. */
export async function jarSummary(
  target: string | Buffer
): Promise<ModInfo & { licenseCheck: boolean }> {
  const info = await modInfo(target)
  return { ...info, licenseCheck: licenseNeedsCheck(info.license) }
}
