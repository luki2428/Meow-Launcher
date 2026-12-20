import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'
import { fetchJson, postJson } from '../shared/network'

const API = 'https://api.modrinth.com/v2'
const API_HOSTS = ['api.modrinth.com']
const sha512Schema = z.string().regex(/^[a-f0-9]{128}$/i)
const HASH_BATCH = 100

/** Modrinth project or version id (base62, 8 characters). */
export const modrinthIdSchema = z.string().regex(/^[A-Za-z0-9]{8}$/)
/** A project id or slug, as /project/{id|slug} accepts it. */
export const projectRefSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/)

const text = (max: number): z.ZodCatch<z.ZodString> => z.string().max(max).catch('')
const list = (max: number): z.ZodCatch<z.ZodArray<z.ZodString>> =>
  z.array(z.string().max(100)).max(max).catch([])
const side = z.enum(['required', 'optional', 'unsupported', 'unknown']).catch('unknown')

const hitSchema = z.object({
  project_id: modrinthIdSchema,
  slug: z.string().max(100),
  title: text(200),
  description: text(1000),
  downloads: z.number().int().nonnegative().catch(0),
  client_side: side,
  server_side: side,
  categories: list(50)
})
const searchSchema = z.object({
  hits: z.array(hitSchema).max(100),
  total_hits: z.number().int().nonnegative()
})
const projectSchema = z.object({
  id: modrinthIdSchema,
  slug: z.string().max(100),
  title: text(200),
  description: text(1000),
  project_type: z.string().max(30),
  client_side: side,
  server_side: side,
  loaders: list(100),
  game_versions: list(2000),
  license: z
    .object({ id: text(100) })
    .nullish()
    .catch(null)
})
const fileSchema = z.object({
  url: z.string().url().max(2048),
  filename: z.string().min(1).max(255),
  primary: z.boolean().catch(false),
  size: z
    .number()
    .int()
    .nonnegative()
    .max(2 * 1024 ** 3),
  hashes: z.object({
    sha512: z
      .string()
      .regex(/^[a-f0-9]{128}$/i)
      .optional()
  })
})
const dependencySchema = z.object({
  project_id: modrinthIdSchema.nullable().catch(null),
  version_id: modrinthIdSchema.nullable().catch(null),
  dependency_type: z.enum(['required', 'optional', 'incompatible', 'embedded']).catch('optional')
})
const versionSchema = z.object({
  id: modrinthIdSchema,
  project_id: modrinthIdSchema,
  version_number: z.string().max(100),
  version_type: z.enum(['release', 'beta', 'alpha']).catch('alpha'),
  date_published: text(50),
  loaders: list(50),
  game_versions: list(2000),
  dependencies: z.array(dependencySchema).max(500).catch([]),
  files: z.array(fileSchema).max(50),
  /** Where the mod runs (client_only, client_and_server…); absent or odd values read as unknown. */
  environment: z.string().max(60).optional().catch(undefined)
})

export type ModrinthHit = z.infer<typeof hitSchema>
export type ModrinthProject = z.infer<typeof projectSchema>
export type ModrinthVersion = z.infer<typeof versionSchema>
export type ModrinthFile = z.infer<typeof fileSchema>

export interface ModrinthFilter {
  loader: string
  minecraft: string
}

const BATCH = 50

/** Read-only client for the public Modrinth API. Every response is validated before use. */
export class ModrinthService {
  constructor(private readonly userAgent: string) {}

  private async get<T>(
    schema: z.ZodType<T>,
    path: string,
    query: Record<string, string> = {},
    what = 'danych'
  ): Promise<T> {
    const url = new URL(API + path)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    try {
      const data = await fetchJson(url.href, API_HOSTS, undefined, {
        Accept: 'application/json',
        'User-Agent': this.userAgent
      })
      return schema.parse(data)
    } catch (error) {
      const detail = error instanceof LauncherError ? ` ${error.message}` : ''
      throw new LauncherError(
        'MODRINTH_FAILED',
        `Nie udało się pobrać ${what} z Modrinth.${detail}`,
        error
      )
    }
  }

  search(
    query: string,
    filter: ModrinthFilter,
    limit: number,
    offset: number
  ): Promise<z.infer<typeof searchSchema>> {
    const facets = [
      ['project_type:mod'],
      [`categories:${filter.loader}`],
      [`versions:${filter.minecraft}`]
    ]
    return this.get(
      searchSchema,
      '/search',
      {
        query,
        facets: JSON.stringify(facets),
        limit: String(limit),
        offset: String(offset),
        index: 'relevance'
      },
      'wyników wyszukiwania'
    )
  }

  project(ref: string): Promise<ModrinthProject> {
    const id = projectRefSchema.parse(ref)
    return this.get(projectSchema, `/project/${id}`, {}, `projektu "${id}"`)
  }

  async projects(ids: readonly string[]): Promise<ModrinthProject[]> {
    const unique = [...new Set(ids.map((id) => modrinthIdSchema.parse(id)))]
    const result: ModrinthProject[] = []
    for (let i = 0; i < unique.length; i += BATCH) {
      const ids = JSON.stringify(unique.slice(i, i + BATCH))
      result.push(
        ...(await this.get(z.array(projectSchema).max(BATCH), '/projects', { ids }, 'projektów'))
      )
    }
    return result
  }

  /** Versions of a project for the given loader and Minecraft version, newest first. */
  async versions(ref: string, filter: ModrinthFilter): Promise<ModrinthVersion[]> {
    const id = projectRefSchema.parse(ref)
    const versions = await this.get(
      z.array(versionSchema).max(5000),
      `/project/${id}/version`,
      {
        loaders: JSON.stringify([filter.loader]),
        game_versions: JSON.stringify([filter.minecraft])
      },
      `wersji projektu "${id}"`
    )
    return versions.sort((a, b) => b.date_published.localeCompare(a.date_published))
  }

  version(id: string): Promise<ModrinthVersion> {
    const version = modrinthIdSchema.parse(id)
    return this.get(versionSchema, `/version/${version}`, {}, `wersji "${version}"`)
  }

  /**
   * Versions whose file has one of the given SHA-512 digests, keyed by digest (lower case). A
   * digest Modrinth does not know is simply absent: the file is not published there.
   */
  async versionsByHash(hashes: readonly string[]): Promise<Map<string, ModrinthVersion>> {
    const unique = [...new Set(hashes.map((hash) => sha512Schema.parse(hash).toLowerCase()))]
    const result = new Map<string, ModrinthVersion>()
    for (let i = 0; i < unique.length; i += HASH_BATCH) {
      const batch = unique.slice(i, i + HASH_BATCH)
      let data: unknown
      try {
        data = await postJson(
          `${API}/version_files`,
          API_HOSTS,
          { hashes: batch, algorithm: 'sha512' },
          undefined,
          { Accept: 'application/json', 'User-Agent': this.userAgent }
        )
      } catch (error) {
        const detail = error instanceof LauncherError ? ` ${error.message}` : ''
        throw new LauncherError(
          'MODRINTH_FAILED',
          `Nie udało się sprawdzić plików na Modrinth.${detail}`,
          error
        )
      }
      const parsed = z.record(z.string(), versionSchema).safeParse(data)
      if (!parsed.success)
        throw new LauncherError('MODRINTH_FAILED', 'Modrinth zwrócił nieoczekiwaną odpowiedź.')
      for (const [hash, version] of Object.entries(parsed.data)) {
        const key = hash.toLowerCase()
        // Trust only answers to what was asked, for a file that really has this digest.
        if (
          batch.includes(key) &&
          version.files.some((file) => file.hashes.sha512?.toLowerCase() === key)
        )
          result.set(key, version)
      }
    }
    return result
  }

  async versionsById(ids: readonly string[]): Promise<ModrinthVersion[]> {
    const unique = [...new Set(ids.map((id) => modrinthIdSchema.parse(id)))]
    const result: ModrinthVersion[] = []
    for (let i = 0; i < unique.length; i += BATCH) {
      const ids = JSON.stringify(unique.slice(i, i + BATCH))
      result.push(
        ...(await this.get(z.array(versionSchema).max(BATCH), '/versions', { ids }, 'wersji'))
      )
    }
    return result
  }
}

/** Compatible version to install: the newest release, else the newest beta, else alpha. */
export function pickVersion(
  versions: readonly ModrinthVersion[],
  filter: ModrinthFilter
): ModrinthVersion | null {
  const usable = versions.filter((version) => compatible(version, filter) && primaryJar(version))
  for (const type of ['release', 'beta', 'alpha'] as const) {
    const found = usable.find((version) => version.version_type === type)
    if (found) return found
  }
  return null
}

export function compatible(version: ModrinthVersion, filter: ModrinthFilter): boolean {
  return version.loaders.includes(filter.loader) && version.game_versions.includes(filter.minecraft)
}

/** The version's main .jar with a SHA-512 digest, or null when it has none. */
export function primaryJar(version: ModrinthVersion): ModrinthFile | null {
  const jars = version.files.filter(
    (file) => file.filename.toLowerCase().endsWith('.jar') && file.hashes.sha512
  )
  return jars.find((file) => file.primary) ?? jars[0] ?? null
}
