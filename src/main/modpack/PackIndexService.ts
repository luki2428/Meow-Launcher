import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { LauncherError } from '../shared/LauncherError'
import { openArchive, type Archive, type ZipEntry } from '../shared/zip'

const MAX_LANG = 4 * 1024 * 1024
const MAX_DATA = 64 * 1024
const MAX_RECIPE_TEXT = 32 * 1024 * 1024
const MAX_RESULTS = 50
const MAX_JSON_CHARS = 4000

const LANG = /^assets\/([a-z0-9_.-]+)\/lang\/(en_us|pl_pl)\.json$/
// 1.21 renamed the folders to singular; a few mods still ship the old plural ones.
const RECIPE = /^data\/([a-z0-9_.-]+)\/recipes?\/([a-z0-9_./-]+)\.json$/
const TAG = /^data\/([a-z0-9_.-]+)\/tags\/items?\/([a-z0-9_./-]+)\.json$/
const KEY = /^(item|block)\.([a-z0-9_-]+)\.([a-z0-9_/]+)$/
const ID = /^#?[a-z0-9_.-]+:[a-z0-9_./-]+$/

export interface IndexedItem {
  id: string
  name?: string
  pl?: string
}

export interface IndexedRecipe {
  id: string
  type: string
  outputs: string[]
  inputs: string[]
  /** The recipe JSON, kept while the total stays small. */
  json?: string
  jar: string
}

interface JarIndex {
  stamp: string
  items: Map<string, IndexedItem>
  recipes: IndexedRecipe[]
  tags: Map<string, string[]>
}

interface Paths {
  /** Game folder of the developer instance. */
  gameDirectory(): string
  /** Folder of the workspace's overrides/mods. */
  overrideMods(): string
  /** Minecraft version of the pack, to find the vanilla JAR. */
  minecraft(): string
  /** NeoForge version of the pack: its JAR holds the common c: tags. Null without NeoForge. */
  neoforge(): string | null
  /** File names of the manifest's mods/ entries, to tell which are not installed yet. */
  manifestMods(): string[]
  assertNoLinks(path: string): Promise<void>
}

/** Item and fluid ids a recipe mentions, split into results and everything else. */
export function recipeIds(json: unknown): { type: string; outputs: string[]; inputs: string[] } {
  const outputs = new Set<string>()
  const inputs = new Set<string>()
  const visit = (value: unknown, output: boolean, key: string): void => {
    if (typeof value === 'string') {
      if (['item', 'id', 'tag', 'fluid', 'result'].includes(key) && ID.test(value))
        (output ? outputs : inputs).add(key === 'tag' ? `#${value.replace(/^#/, '')}` : value)
      else if (!key && ID.test(value) && value.includes(':')) (output ? outputs : inputs).add(value)
      return
    }
    if (Array.isArray(value)) {
      // Plain id strings in lists ("ingredients": ["minecraft:stick"]); patterns have no colon.
      for (const entry of value) visit(entry, output, '')
      return
    }
    if (value && typeof value === 'object')
      for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
        if (name === 'type' || name === 'conditions' || name === 'neoforge:conditions') continue
        visit(entry, output || /^(result|results|output|outputs)$/.test(name), name)
      }
  }
  const data = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  visit(data, false, '')
  return {
    type: typeof data.type === 'string' ? data.type.slice(0, 100) : 'unknown',
    outputs: [...outputs].slice(0, 20),
    inputs: [...inputs].filter((id) => !outputs.has(id)).slice(0, 40)
  }
}

/**
 * Searchable index of what the pack's mods add: item and block ids with their English and Polish
 * names (from lang files), recipes and item tags (from data files), read from the test game's
 * mods, overrides/mods, the vanilla JAR and NeoForge's JAR (common c: tags). Built on first use and kept per JAR until the JAR
 * changes. Content a mod creates in code or ships in nested JARs is not visible here.
 */
export class PackIndexService {
  private jars = new Map<string, JarIndex>()
  private building?: Promise<JarIndex[]>
  /** Manifest mods missing from the test game at the last indexing. */
  private missing: string[] = []

  constructor(private readonly paths: Paths) {}

  private async sources(): Promise<string[]> {
    const game = this.paths.gameDirectory()
    const result: string[] = []
    const version = this.paths.minecraft()
    const vanilla = join(game, 'versions', version, `${version}.jar`)
    await this.paths.assertNoLinks(vanilla)
    if (await stat(vanilla).catch(() => null)) result.push(vanilla)
    const neoforge = this.paths.neoforge()
    if (neoforge && /^[0-9][0-9A-Za-z.+-]{0,40}$/.test(neoforge)) {
      const loader = join(
        game,
        'libraries',
        'net',
        'neoforged',
        'neoforge',
        neoforge,
        `neoforge-${neoforge}-universal.jar`
      )
      await this.paths.assertNoLinks(loader)
      if (await stat(loader).catch(() => null)) result.push(loader)
    }
    const seen = new Set<string>()
    for (const directory of [join(game, 'mods'), this.paths.overrideMods()]) {
      await this.paths.assertNoLinks(directory)
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jar')) continue
        if (seen.has(entry.name.toLowerCase())) continue
        seen.add(entry.name.toLowerCase())
        result.push(join(directory, entry.name))
      }
    }
    return result
  }

  private async index(): Promise<JarIndex[]> {
    this.building ??= (async () => {
      try {
        const sources = await this.sources()
        const installed = new Set(sources.map((path) => basename(path).toLowerCase()))
        this.missing = this.paths
          .manifestMods()
          .filter((name) => !installed.has(name.toLowerCase()))
        if (sources.length === 0)
          throw new LauncherError(
            'INDEX_EMPTY',
            'Brak modów do przeszukania: uruchom raz grę testową (launch_game albo GRAJ), żeby launcher pobrał Minecrafta i mody paczki.'
          )
        const next = new Map<string, JarIndex>()
        let recipeText = 0
        for (const path of sources) {
          const info = await stat(path)
          const stamp = `${info.size}:${info.mtimeMs}`
          const known = this.jars.get(path)
          const jar = known?.stamp === stamp ? known : await readJar(path, stamp)
          for (const recipe of jar.recipes) {
            if (recipe.json && recipeText + recipe.json.length > MAX_RECIPE_TEXT) delete recipe.json
            recipeText += recipe.json?.length ?? 0
          }
          next.set(path, jar)
        }
        this.jars = next
        return [...next.values()]
      } finally {
        this.building = undefined
      }
    })()
    return this.building
  }

  /** Items and blocks whose id or name contains the text (case ignored). */
  async items(input: { query: string; limit?: number }): Promise<object> {
    const needle = input.query.trim().toLowerCase()
    const limit = Math.min(input.limit ?? 25, MAX_RESULTS)
    const all = new Map<string, IndexedItem>()
    for (const jar of await this.index())
      for (const [id, item] of jar.items) all.set(id, { ...all.get(id), ...item })
    const score = (item: IndexedItem): number => {
      const names = [item.id, item.name ?? '', item.pl ?? ''].map((text) => text.toLowerCase())
      if (names.some((text) => text === needle)) return 0
      if (item.id.split(':')[1] === needle) return 0
      if (names.some((text) => text.startsWith(needle) || text.includes(':' + needle))) return 1
      return names.some((text) => text.includes(needle)) ? 2 : -1
    }
    const matches = [...all.values()]
      .map((item) => ({ item, rank: score(item) }))
      .filter(({ rank }) => rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.item.id.localeCompare(b.item.id))
    return {
      query: input.query,
      total: matches.length,
      items: matches.slice(0, limit).map(({ item }) => item),
      note: 'Lista pochodzi z plików tłumaczeń modów. Itemy tworzone w kodzie albo w zagnieżdżonych JAR-ach mogą nie być widoczne.',
      ...this.stale()
    }
  }

  /** Recipes by id, by result item or by ingredient (item id or #tag). */
  async recipes(input: {
    id?: string
    output?: string
    uses?: string
    limit?: number
  }): Promise<object> {
    const given = [input.id, input.output, input.uses].filter(Boolean)
    if (given.length !== 1)
      throw new LauncherError('INVALID_INPUT', 'Podaj dokładnie jedno: id, output albo uses.')
    const limit = Math.min(input.limit ?? 10, MAX_RESULTS)
    const matches: IndexedRecipe[] = []
    for (const jar of await this.index())
      for (const recipe of jar.recipes)
        if (
          (input.id && recipe.id === input.id) ||
          (input.output && recipe.outputs.includes(input.output)) ||
          (input.uses && recipe.inputs.includes(input.uses))
        )
          matches.push(recipe)
    matches.sort((a, b) => a.id.localeCompare(b.id))
    return {
      total: matches.length,
      recipes: matches.slice(0, limit).map((recipe) => ({
        id: recipe.id,
        type: recipe.type,
        outputs: recipe.outputs,
        inputs: recipe.inputs,
        ...(recipe.json
          ? {
              json:
                recipe.json.length > MAX_JSON_CHARS
                  ? recipe.json.slice(0, MAX_JSON_CHARS) + ' […]'
                  : recipe.json
            }
          : {})
      })),
      ...(matches.length === 0
        ? {
            hint: 'Nic nie znaleziono. Receptury tworzone w kodzie modów albo przez KubeJS nie są tu widoczne.'
          }
        : {}),
      ...this.stale()
    }
  }

  /** Mods of the manifest the index could not see, because the test game has not installed them. */
  private stale(): object {
    return this.missing.length
      ? {
          notIndexed: {
            count: this.missing.length,
            mods: this.missing.slice(0, 10),
            hint: 'Tych modów z paczki gra testowa jeszcze nie zainstalowała, więc nie ma ich w wynikach. Uruchom grę (launch_game) i zapytaj ponownie.'
          }
        }
      : {}
  }

  /** Values of an item tag, or the item tags that contain an item. */
  async tags(input: { tag?: string; item?: string }): Promise<object> {
    if (Boolean(input.tag) === Boolean(input.item))
      throw new LauncherError('INVALID_INPUT', 'Podaj tag albo item.')
    const merged = new Map<string, Set<string>>()
    for (const jar of await this.index())
      for (const [tag, values] of jar.tags) {
        const set = merged.get(tag) ?? new Set<string>()
        for (const value of values) set.add(value)
        merged.set(tag, set)
      }
    if (input.tag) {
      const tag = `#${input.tag.replace(/^#/, '')}`
      const values = merged.get(tag)
      return values
        ? { tag, values: [...values].sort(), ...this.stale() }
        : {
            tag,
            values: [],
            hint: 'Nie ma takiego tagu przedmiotów w modach paczki.',
            ...this.stale()
          }
    }
    const tags = [...merged]
      .filter(([, values]) => values.has(input.item!))
      .map(([tag]) => tag)
      .sort()
    return { item: input.item, tags, ...this.stale() }
  }
}

async function readJar(path: string, stamp: string): Promise<JarIndex> {
  const index: JarIndex = { stamp, items: new Map(), recipes: [], tags: new Map() }
  let zip: Archive
  try {
    zip = await openArchive(path)
  } catch {
    return index
  }
  try {
    const entries = zip.entries
    const text = async (entry: ZipEntry, max: number): Promise<string | null> => {
      if (entry.uncompressedSize > max) return null
      try {
        return (await zip.read(entry, max)).toString('utf8')
      } catch {
        return null
      }
    }
    const json = (value: string | null): unknown => {
      if (value === null) return null
      try {
        return JSON.parse(value.replace(/^\uFEFF/, ''))
      } catch {
        return null
      }
    }
    for (const entry of entries) {
      const name = entry.fileName
      let match = LANG.exec(name)
      if (match) {
        const data = json(await text(entry, MAX_LANG))
        if (!data || typeof data !== 'object') continue
        for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
          const parts = KEY.exec(key)
          if (!parts || typeof value !== 'string') continue
          const id = `${parts[2]}:${parts[3]}`
          const item = index.items.get(id) ?? { id }
          if (match[2] === 'en_us') item.name ??= value.slice(0, 120)
          else item.pl ??= value.slice(0, 120)
          index.items.set(id, item)
        }
        continue
      }
      match = RECIPE.exec(name)
      if (match) {
        const raw = await text(entry, MAX_DATA)
        const data = json(raw)
        if (!data) continue
        index.recipes.push({
          id: `${match[1]}:${match[2]}`,
          ...recipeIds(data),
          json: raw ?? undefined,
          jar: path
        })
        continue
      }
      match = TAG.exec(name)
      if (match) {
        const data = json(await text(entry, MAX_DATA)) as { values?: unknown[] } | null
        const values = (data?.values ?? [])
          .map((value) =>
            typeof value === 'string'
              ? value
              : value &&
                  typeof value === 'object' &&
                  typeof (value as { id?: unknown }).id === 'string'
                ? (value as { id: string }).id
                : null
          )
          .filter((value): value is string => value !== null && ID.test(value))
        const tag = `#${match[1]}:${match[2]}`
        index.tags.set(tag, [...(index.tags.get(tag) ?? []), ...values])
      }
    }
  } catch {
    // A damaged JAR contributes what was read before the error.
  } finally {
    await zip.close()
  }
  return index
}
