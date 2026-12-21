import { EventEmitter } from 'node:events'
import type { KeptMod, PromotedMod, PromoteReport } from '../../shared/developer'
import { LauncherError } from '../shared/LauncherError'
import { optionalIdSchema, versionSchema } from '../shared/validation'
import { packPathSchema, type ManifestFile, type PackManifest } from './manifest'
import {
  compatible,
  pickVersion,
  primaryJar,
  projectRefSchema,
  type ModrinthFilter,
  type ModrinthProject,
  type ModrinthService,
  type ModrinthVersion
} from './ModrinthService'
import { neoForgeVersionSchema } from '../services/DeveloperPackService'
import { fileDigest, jarSummary, type PackWorkspace } from './PackWorkspace'

interface Developer {
  readonly manifestPath: string
  readonly workspace: Pick<PackWorkspace, 'jars' | 'scan' | 'discard'>
  read(): PackManifest
  write(manifest: unknown): PackManifest
}

type Modrinth = Pick<
  ModrinthService,
  'search' | 'project' | 'projects' | 'versions' | 'version' | 'versionsById' | 'versionsByHash'
>

const CDN = /^https:\/\/cdn\.modrinth\.com\/data\/([A-Za-z0-9]{8})\/versions\/([A-Za-z0-9]{8})\//
const MAX_DEPTH = 6

/** Modrinth project and version ids of a file, read from its CDN address. */
export function modrinthIds(
  file: Pick<ManifestFile, 'url'>
): { project: string; version: string } | null {
  const match = file.url ? CDN.exec(file.url) : null
  return match ? { project: match[1], version: match[2] } : null
}

/** Pack path for a mod file: unsupported characters become underscores. */
export function safeJarPath(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9_.+@() -]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 200)
  const path = `mods/${cleaned.toLowerCase().endsWith('.jar') ? cleaned : cleaned + '.jar'}`
  if (!packPathSchema.safeParse(path).success)
    throw new LauncherError('MOD_FILE_INVALID', `Nieobsługiwana nazwa pliku: ${name}`)
  return path
}

export interface ModChange {
  project: string
  title: string
  version: string
  path: string
  previous?: string
  optional?: string
}

export interface PackProblem {
  path: string
  title?: string
  problem: string
}

/**
 * Edits the developer's local pack. Manifest mods come from Modrinth only: the launcher resolves
 * the download address, size and SHA-512 itself, so an AI client never supplies URLs or digests.
 * Mods that are not on Modrinth live as JARs in the workspace's overrides/mods, placed there by
 * the developer, never by the assistant. Edits run one at a time, so parallel tool calls cannot
 * lose each other's changes.
 */
export class PackStudioService {
  /** 'changed' after every saved edit of the manifest. */
  readonly events = new EventEmitter()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly developer: Developer,
    private readonly modrinth: Modrinth
  ) {}

  /** Runs one edit of the pack at a time: tools, conversion, pull and publish alike. */
  exclusive<T>(action: () => Promise<T>): Promise<T> {
    const run = this.queue.then(action, action)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** Lets the UI refresh after an edit made outside the tools (pull from GitHub). */
  notifyChanged(): void {
    this.events.emit('changed')
  }

  private save(manifest: PackManifest): void {
    this.developer.write(manifest)
    this.events.emit('changed')
  }

  private filter(manifest: PackManifest): ModrinthFilter {
    if (manifest.loader.type !== 'neoforge')
      throw new LauncherError(
        'PACK_NO_LOADER',
        'Paczka Vanilla nie ładuje modów. Najpierw ustaw NeoForge (set_pack_info).'
      )
    return { loader: 'neoforge', minecraft: manifest.minecraft }
  }

  /** Project metadata for display; missing when Modrinth cannot be reached. */
  private async projects(ids: readonly string[]): Promise<Map<string, ModrinthProject>> {
    if (ids.length === 0) return new Map()
    try {
      return new Map((await this.modrinth.projects(ids)).map((project) => [project.id, project]))
    } catch {
      return new Map()
    }
  }

  /** Mod names by Modrinth project id; empty when Modrinth does not answer. */
  async titles(ids: readonly string[]): Promise<Map<string, string>> {
    const projects = await this.projects([...new Set(ids)])
    return new Map([...projects].map(([id, project]) => [id, project.title]))
  }

  /** Index of the file named by its path, Modrinth project id or slug. */
  private async locate(manifest: PackManifest, ref: string): Promise<number> {
    let index = manifest.files.findIndex(
      (file) => file.path === ref || modrinthIds(file)?.project === ref
    )
    if (index < 0 && projectRefSchema.safeParse(ref).success) {
      const project = await this.modrinth.project(ref)
      index = manifest.files.findIndex((file) => modrinthIds(file)?.project === project.id)
    }
    if (index < 0) throw new LauncherError('MOD_NOT_FOUND', `W paczce nie ma moda "${ref}".`)
    return index
  }

  async summary(): Promise<object> {
    const manifest = this.developer.read()
    const projects = await this.projects(
      manifest.files.flatMap((file) => modrinthIds(file)?.project ?? [])
    )
    return {
      manifestPath: this.developer.manifestPath,
      name: manifest.name ?? null,
      version: manifest.version,
      minecraft: manifest.minecraft,
      loader: manifest.loader,
      optionalGroups: manifest.optional ?? [],
      files: manifest.files.map((file) => {
        const ids = modrinthIds(file)
        const project = ids ? projects.get(ids.project) : undefined
        return {
          path: file.path,
          ...(project ? { title: project.title, slug: project.slug } : {}),
          ...(ids ? { project: ids.project, version: ids.version } : { source: file.url }),
          ...(file.size !== undefined ? { size: file.size } : {}),
          ...(file.optional ? { optional: file.optional } : {})
        }
      }),
      overrides: await this.overrides()
    }
  }

  /** What overrides/ adds to the pack: file counts and problems that would stop publishing. */
  private async overrides(): Promise<object> {
    const { files, problems } = await this.developer.workspace.scan()
    const mods = files.filter((file) => file.path.startsWith('mods/')).map((file) => file.path)
    return {
      files: files.length,
      mods,
      ...(problems.length ? { problems } : {})
    }
  }

  async search(input: { query: string; limit: number; offset: number }): Promise<object> {
    const manifest = this.developer.read()
    const present = new Set(manifest.files.flatMap((file) => modrinthIds(file)?.project ?? []))
    const result = await this.modrinth.search(
      input.query,
      this.filter(manifest),
      input.limit,
      input.offset
    )
    return {
      total: result.total_hits,
      hits: result.hits.map((hit) => ({
        project: hit.project_id,
        slug: hit.slug,
        title: hit.title,
        description: hit.description.slice(0, 300),
        downloads: hit.downloads,
        client: hit.client_side,
        server: hit.server_side,
        categories: hit.categories,
        inPack: present.has(hit.project_id)
      }))
    }
  }

  async mod(input: { project: string }): Promise<object> {
    const manifest = this.developer.read()
    const filter = this.filter(manifest)
    const project = await this.modrinth.project(input.project)
    const versions = await this.modrinth.versions(project.id, filter)
    const installed = manifest.files.find((file) => modrinthIds(file)?.project === project.id)
    return {
      project: project.id,
      slug: project.slug,
      title: project.title,
      description: project.description.slice(0, 500),
      type: project.project_type,
      client: project.client_side,
      server: project.server_side,
      license: project.license?.id || null,
      installed: installed
        ? { path: installed.path, version: modrinthIds(installed)?.version ?? null }
        : null,
      recommended: pickVersion(versions, filter)?.id ?? null,
      versions: versions.slice(0, 10).map((version) => ({
        id: version.id,
        number: version.version_number,
        type: version.version_type,
        published: version.date_published,
        requires: dependencies(version, 'required'),
        incompatible: dependencies(version, 'incompatible')
      }))
    }
  }

  addMod(input: {
    project: string
    version?: string
    optional?: string
    dependencies: boolean
  }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const filter = this.filter(manifest)
      if (input.optional && !manifest.optional?.some((group) => group.id === input.optional))
        throw new LauncherError(
          'UNKNOWN_GROUP',
          `Nie ma grupy opcjonalnej "${input.optional}". Utwórz ją przez set_optional_group.`
        )
      const files = [...manifest.files]
      const added: ModChange[] = []
      const skipped: { project: string; reason: string }[] = []
      const notes: string[] = []
      const visited = new Set<string>()
      const inPack = (id: string): boolean =>
        files.some((file) => modrinthIds(file)?.project === id)

      const resolve = async (
        project: ModrinthProject,
        pinned: string | null | undefined,
        root: boolean
      ): Promise<ModrinthVersion | null> => {
        if (pinned) {
          const version = await this.modrinth.version(pinned)
          if (version.project_id !== project.id)
            throw new LauncherError(
              'MOD_VERSION_INVALID',
              `Wersja ${pinned} nie należy do projektu ${project.title}.`
            )
          if (compatible(version, filter) && primaryJar(version)) return version
          // A dependency pinned to an unusable version falls back to the newest usable one.
          if (root)
            throw new LauncherError(
              'MOD_VERSION_INCOMPATIBLE',
              `Wersja ${version.version_number} moda ${project.title} nie jest dla NeoForge ${filter.minecraft} albo nie ma pliku .jar.`
            )
        }
        return pickVersion(await this.modrinth.versions(project.id, filter), filter)
      }

      const add = async (
        ref: string,
        pinned: string | null | undefined,
        depth: number
      ): Promise<void> => {
        const root = depth === 0
        const project = await this.modrinth.project(ref)
        if (visited.has(project.id)) return
        visited.add(project.id)
        const refuse = (reason: string): void => {
          if (root) throw new LauncherError('MOD_REFUSED', reason)
          skipped.push({ project: `${project.title} (${project.id})`, reason })
        }
        if (project.project_type !== 'mod')
          return refuse(`${project.title} to nie mod (${project.project_type}).`)
        if (project.client_side === 'unsupported')
          return refuse(
            `${project.title} działa tylko na serwerze, nie dodawaj go do paczki klienta.`
          )
        const version = await resolve(project, pinned, root)
        if (!version)
          return refuse(
            `${project.title} nie ma wersji z plikiem .jar dla NeoForge ${filter.minecraft}.`
          )
        const jar = primaryJar(version)!
        if (!CDN.test(jar.url))
          return refuse(`${project.title}: plik nie leży na cdn.modrinth.com.`)
        const existing = files.findIndex((file) => modrinthIds(file)?.project === project.id)
        const previous = existing >= 0 ? files[existing] : undefined
        // A dependency joins the group of the mod that needs it, unless it is already placed.
        const optional = root
          ? (input.optional ?? previous?.optional)
          : previous
            ? previous.optional
            : input.optional
        const path = safeJarPath(jar.filename)
        if (
          files.some(
            (file, index) => index !== existing && file.path.toLowerCase() === path.toLowerCase()
          )
        )
          return refuse(`${project.title}: plik ${path} koliduje z innym plikiem paczki.`)
        const entry: ManifestFile = {
          path,
          url: jar.url,
          sha512: jar.hashes.sha512!.toLowerCase(),
          size: jar.size,
          ...(optional ? { optional } : {})
        }
        if (previous) files[existing] = entry
        else files.push(entry)
        added.push({
          project: project.id,
          title: project.title,
          version: version.version_number,
          path,
          ...(previous ? { previous: previous.path } : {}),
          ...(optional ? { optional } : {})
        })
        for (const dependency of version.dependencies) {
          const id = dependency.project_id
          if (!id) continue
          if (dependency.dependency_type === 'incompatible' && inPack(id))
            notes.push(`${project.title} jest niezgodny z modem ${id}, który jest w paczce.`)
          if (dependency.dependency_type !== 'required' || inPack(id) || visited.has(id)) continue
          if (!input.dependencies || depth >= MAX_DEPTH) {
            skipped.push({ project: id, reason: `wymagany przez ${project.title}, nie dodano` })
            continue
          }
          await add(id, dependency.version_id, depth + 1)
        }
      }

      await add(input.project, input.version, 0)
      this.save({ ...manifest, files })
      return {
        added,
        ...(skipped.length ? { skipped } : {}),
        ...(notes.length ? { notes } : {})
      }
    })
  }

  /**
   * Moves mod JARs from overrides/mods into the manifest when Modrinth has the identical file
   * (same SHA-512), so there is no version drift and the pack stops carrying the JAR itself.
   * JARs Modrinth does not have stay in overrides/, reported with what they declare about their
   * licence. A promoted JAR is deleted only after the manifest is saved.
   */
  promoteOverrideMods(): Promise<PromoteReport> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const filter = this.filter(manifest)
      const jars = await this.developer.workspace.jars()
      if (jars.length === 0) return { promoted: [], kept: [] }
      const digests = new Map<string, string>()
      for (const jar of jars) digests.set(jar.path, await fileDigest(jar.absolute, 'sha512'))
      const versions = await this.modrinth.versionsByHash([...digests.values()])
      const ids = [...new Set([...versions.values()].map((version) => version.project_id))]
      const projects = new Map(
        (ids.length ? await this.modrinth.projects(ids) : []).map((project) => [
          project.id,
          project
        ])
      )
      const files = [...manifest.files]
      const promoted: PromotedMod[] = []
      const kept: KeptMod[] = []
      const remove: string[] = []
      const remaining = new Set(jars.map((jar) => jar.path.toLowerCase()))
      const done = new Map<string, string>()
      for (const jar of jars) {
        const hash = digests.get(jar.path)!
        const keep = async (reason: string): Promise<void> => {
          kept.push({ file: jar.path, reason, ...(await jarSummary(jar.absolute)) })
        }
        const version = versions.get(hash)
        const project = version ? projects.get(version.project_id) : undefined
        const file = version?.files.find((entry) => entry.hashes.sha512?.toLowerCase() === hash)
        if (!version || !file) {
          await keep('Nie ma tego pliku na Modrinth.')
          continue
        }
        if (!project) {
          await keep('Modrinth nie zwrócił danych projektu.')
          continue
        }
        if (project.project_type !== 'mod') {
          await keep(`Na Modrinth to nie mod (${project.project_type}).`)
          continue
        }
        if (project.client_side === 'unsupported') {
          await keep(`Według Modrinth ${project.title} działa tylko na serwerze.`)
          continue
        }
        if (done.has(project.id)) {
          await keep(`Ten sam projekt co ${done.get(project.id)}. Zostaw jedną wersję.`)
          continue
        }
        if (!CDN.test(file.url)) {
          await keep('Plik nie leży na cdn.modrinth.com.')
          continue
        }
        const path = safeJarPath(file.filename)
        const existing = files.findIndex((entry) => modrinthIds(entry)?.project === project.id)
        const lower = path.toLowerCase()
        if (
          files.some((entry, index) => index !== existing && entry.path.toLowerCase() === lower) ||
          (remaining.has(lower) && lower !== jar.path.toLowerCase())
        ) {
          await keep(`Plik ${path} koliduje z innym plikiem paczki.`)
          continue
        }
        const previous = existing >= 0 ? files[existing] : undefined
        const entry: ManifestFile = {
          path,
          url: file.url,
          sha512: hash,
          size: file.size,
          ...(previous?.optional ? { optional: previous.optional } : {})
        }
        if (previous) files[existing] = entry
        else files.push(entry)
        remaining.delete(jar.path.toLowerCase())
        done.set(project.id, jar.path)
        remove.push(jar.path)
        promoted.push({
          file: jar.path,
          project: project.id,
          title: project.title,
          version: version.version_number,
          path,
          ...(previous ? { previous: previous.path } : {}),
          ...(compatible(version, filter)
            ? {}
            : {
                warning: `Modrinth nie oznacza tej wersji jako NeoForge ${filter.minecraft}; to ten sam plik, który był w overrides/.`
              })
        })
      }
      if (promoted.length === 0) return { promoted, kept }
      this.save({ ...manifest, files })
      const notRemoved: string[] = []
      for (const [index, path] of remove.entries()) {
        try {
          // The identical file stays on Modrinth; the trash is only a courtesy.
          await this.developer.workspace.discard(path)
        } catch {
          notRemoved.push(promoted[index].file)
        }
      }
      return { promoted, kept, ...(notRemoved.length ? { notRemoved } : {}) }
    })
  }

  removeMod(input: { mod: string }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const index = await this.locate(manifest, input.mod)
      const removed = manifest.files[index]
      this.save({ ...manifest, files: manifest.files.filter((_, i) => i !== index) })
      return {
        removed: removed.path,
        hint: 'Sprawdź paczkę przez validate_pack: inne mody mogły go wymagać.'
      }
    })
  }

  setInfo(input: { name?: string; version?: string; neoforge?: string }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const next: PackManifest = { ...manifest }
      if (input.name !== undefined) next.name = input.name
      if (input.version !== undefined) next.version = versionSchema.parse(input.version)
      if (input.neoforge !== undefined)
        next.loader = { type: 'neoforge', version: neoForgeVersionSchema.parse(input.neoforge) }
      this.save(next)
      return { name: next.name ?? null, version: next.version, loader: next.loader }
    })
  }

  setOptionalGroup(input: {
    id: string
    name: string
    description: string
    default: boolean
  }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const group = { ...input, id: optionalIdSchema.parse(input.id) }
      const groups = manifest.optional ?? []
      const exists = groups.some((entry) => entry.id === group.id)
      this.save({
        ...manifest,
        optional: exists
          ? groups.map((entry) => (entry.id === group.id ? group : entry))
          : [...groups, group]
      })
      return { group, created: !exists }
    })
  }

  removeOptionalGroup(input: { id: string }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      const groups = manifest.optional ?? []
      if (!groups.some((group) => group.id === input.id))
        throw new LauncherError('UNKNOWN_GROUP', `Nie ma grupy opcjonalnej "${input.id}".`)
      const members = manifest.files.filter((file) => file.optional === input.id)
      if (members.length)
        throw new LauncherError(
          'GROUP_NOT_EMPTY',
          `Grupa zawiera pliki: ${members.map((file) => file.path).join(', ')}. Przenieś je (set_mod_group) albo usuń.`
        )
      const next: PackManifest = { ...manifest, optional: groups.filter((g) => g.id !== input.id) }
      if (next.optional?.length === 0) delete next.optional
      this.save(next)
      return { removed: input.id }
    })
  }

  setModGroup(input: { mod: string; group: string | null }): Promise<object> {
    return this.exclusive(async () => {
      const manifest = this.developer.read()
      if (input.group && !manifest.optional?.some((group) => group.id === input.group))
        throw new LauncherError('UNKNOWN_GROUP', `Nie ma grupy opcjonalnej "${input.group}".`)
      const index = await this.locate(manifest, input.mod)
      const files = [...manifest.files]
      const file = { ...files[index] }
      if (input.group) file.optional = input.group
      else delete file.optional
      files[index] = file
      this.save({ ...manifest, files })
      return { path: file.path, optional: file.optional ?? null }
    })
  }

  /** Checks every Modrinth file against its version metadata: loader, Minecraft, dependencies. */
  async validate(): Promise<object> {
    const manifest = this.developer.read()
    const filter = this.filter(manifest)
    const problems: PackProblem[] = []
    const warnings: PackProblem[] = []
    const unchecked: string[] = []
    const entries = manifest.files.map((file) => ({ file, ids: modrinthIds(file) }))
    const byProject = new Map<string, ManifestFile>()
    for (const { file, ids } of entries) {
      if (!ids) unchecked.push(file.path)
      else if (byProject.has(ids.project))
        problems.push({
          path: file.path,
          problem: `Ten sam projekt co ${byProject.get(ids.project)!.path}.`
        })
      else byProject.set(ids.project, file)
    }
    const versions = new Map(
      (
        await this.modrinth.versionsById(entries.flatMap(({ ids }) => (ids ? [ids.version] : [])))
      ).map((version) => [version.id, version])
    )
    const projects = await this.projects([
      ...byProject.keys(),
      ...[...versions.values()].flatMap((version) =>
        version.dependencies.flatMap((dependency) => dependency.project_id ?? [])
      )
    ])
    const name = (id: string): string => projects.get(id)?.title ?? id
    for (const { file, ids } of entries) {
      if (!ids) continue
      const title = projects.get(ids.project)?.title
      const report = (problem: string, list = problems): void => {
        list.push({ path: file.path, ...(title ? { title } : {}), problem })
      }
      const version = versions.get(ids.version)
      if (!version) {
        report('Tej wersji nie ma już na Modrinth.')
        continue
      }
      if (!compatible(version, filter))
        report(`Wersja ${version.version_number} nie jest dla NeoForge ${filter.minecraft}.`)
      if (projects.get(ids.project)?.client_side === 'unsupported')
        report('Mod działa tylko na serwerze.')
      for (const dependency of version.dependencies) {
        const id = dependency.project_id
        if (!id) continue
        const present = byProject.get(id)
        if (dependency.dependency_type === 'required') {
          if (!present) report(`Brakuje wymaganego moda: ${name(id)} (${id}).`)
          else if (present.optional && present.optional !== file.optional)
            report(
              `Wymaga moda ${name(id)}, który jest w grupie opcjonalnej "${present.optional}".`,
              warnings
            )
        } else if (dependency.dependency_type === 'incompatible' && present)
          report(`Niezgodny z modem ${name(id)} (${present.path}).`)
      }
    }
    return {
      ok: problems.length === 0,
      files: manifest.files.length,
      problems,
      ...(warnings.length ? { warnings } : {}),
      ...(unchecked.length ? { unchecked } : {})
    }
  }
}

function dependencies(version: ModrinthVersion, type: 'required' | 'incompatible'): string[] {
  return version.dependencies
    .filter((dependency) => dependency.dependency_type === type)
    .flatMap((dependency) => dependency.project_id ?? [])
}
