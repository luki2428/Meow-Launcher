import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
  lstat,
  rmdir
} from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { InstanceService } from '../minecraft/InstanceService'
import type { LauncherProgress } from '../../shared/game'
import { LauncherError } from '../shared/LauncherError'
import { ModpackStore } from './ModpackStore'
import { modIds } from './ModMetadata'

const nameSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_.+@() -]+\.jar$/i)
  .refine((name) => !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name))
const entrySchema = z
  .object({ name: nameSchema, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict()
const stateSchema = z
  .array(entrySchema)
  .max(10000)
  .refine((files) => new Set(files.map((f) => f.name.toLowerCase())).size === files.length)
type Entry = z.infer<typeof entrySchema>

export class UserModsService {
  private readonly store: ModpackStore
  constructor(private readonly instances: InstanceService) {
    this.store = new ModpackStore(instances)
  }

  async directory(): Promise<string> {
    const path = await this.store.checked(join(this.instances.root('main'), 'user-mods'))
    await mkdir(path, { recursive: true })
    return path
  }

  private async read(): Promise<Entry[]> {
    const path = await this.store.checked(join(this.instances.root('main'), 'user-mods-state.json'))
    try {
      if ((await lstat(path)).size > 4 * 1024 * 1024) throw new Error('State too large')
      return stateSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new LauncherError(
        'USER_MOD_STATE_INVALID',
        'Nie można odczytać rejestru własnych modów. Przywróć user-mods-state.json z kopii zapasowej.',
        error
      )
    }
  }

  private async write(files: Entry[]): Promise<void> {
    const path = await this.store.checked(join(this.instances.root('main'), 'user-mods-state.json'))
    const temporary = await this.store.checked(path + '.tmp')
    await writeFile(temporary, JSON.stringify(files, null, 2) + '\n')
    await rename(temporary, path)
  }

  async synchronize(
    enabled: boolean,
    report: (progress: LauncherProgress) => void,
    signal?: AbortSignal,
    supportsMods = true
  ): Promise<void> {
    try {
      await this.synchronizeFiles(enabled, report, signal, supportsMods)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof LauncherError) throw error
      throw new LauncherError(
        'USER_MOD_SYNC_FAILED',
        'Nie udało się przygotować własnych modów. Sprawdź pliki JAR w user-mods, uprawnienia i miejsce na dysku.',
        error
      )
    }
  }

  private async synchronizeFiles(
    enabled: boolean,
    report: (progress: LauncherProgress) => void,
    signal: AbortSignal | undefined,
    supportsMods: boolean
  ): Promise<void> {
    report({
      stage: 'verifying',
      message: enabled ? 'Sprawdzanie własnych modów…' : 'Wyłączanie własnych modów…'
    })
    const directory = await this.directory()
    const previous = await this.read()
    const pack = await this.store.read()
    const protectedPaths = new Set(
      [...pack.files, ...(pack.pending ?? [])].map((f) => f.path.toLowerCase())
    )
    const mods = await this.store.checked(join(this.instances.game('main'), 'mods'))
    await mkdir(mods, { recursive: true })
    const desired: Entry[] = []
    if (enabled) {
      for (const item of await readdir(directory, { withFileTypes: true })) {
        signal?.throwIfAborted()
        if (!item.name.toLowerCase().endsWith('.jar')) continue
        const name = nameSchema.parse(item.name)
        const source = await this.store.checked(join(directory, name))
        if (!item.isFile())
          throw new LauncherError(
            'USER_MOD_INVALID',
            `Dodatek ${name} musi być zwykłym plikiem JAR.`
          )
        const hash = await this.store.hash(source)
        if (hash === null) throw new Error('User mod disappeared')
        desired.push({ name, sha256: hash })
      }
    }
    stateSchema.parse(desired)
    if (desired.length && !supportsMods)
      throw new LauncherError(
        'USER_MOD_LOADER_REQUIRED',
        'Ta instancja używa czystego Minecrafta. Własne mody wymagają loadera. Wyłącz dodatki w ustawieniach lub użyj paczki z loaderem.'
      )
    const old = new Map(previous.map((file) => [file.name.toLowerCase(), file]))
    for (const file of previous) {
      signal?.throwIfAborted()
      if (protectedPaths.has('mods/' + file.name.toLowerCase())) continue
      const actual = await this.store.hash(await this.store.target('mods/' + file.name))
      if (actual !== null && actual !== file.sha256)
        throw new LauncherError(
          'USER_MOD_COPY_CHANGED',
          `Kopia dodatku ${file.name} w mods została zmieniona ręcznie. Przenieś ją do user-mods lub poza folder gry, aby launcher mógł bezpiecznie zarządzać dodatkami.`
        )
    }
    const ids = new Map<string, string>()
    const register = async (path: string, name: string): Promise<void> => {
      for (const id of await modIds(path)) {
        const other = ids.get(id)
        if (other)
          throw new LauncherError(
            'USER_MOD_CONFLICT',
            `Mody ${other} i ${name} mają ten sam identyfikator (${id}). Usuń konfliktujący dodatek z user-mods lub wyłącz własne mody.`
          )
        ids.set(id, name)
      }
    }
    // Ignore copies we can safely replace/remove, but inspect all other active JARs.
    if (desired.length) {
      for (const item of await readdir(mods, { withFileTypes: true })) {
        signal?.throwIfAborted()
        if (!item.name.toLowerCase().endsWith('.jar')) continue
        const path = await this.store.checked(join(mods, item.name))
        const owned = old.get(item.name.toLowerCase())
        if (
          owned &&
          !protectedPaths.has('mods/' + item.name.toLowerCase()) &&
          (await this.store.hash(path)) === owned.sha256
        )
          continue
        await register(path, item.name)
      }
      for (const file of desired) {
        signal?.throwIfAborted()
        const target = await this.store.target('mods/' + file.name)
        const actual = await this.store.hash(target)
        if (
          protectedPaths.has('mods/' + file.name.toLowerCase()) ||
          (actual !== null && actual !== old.get(file.name.toLowerCase())?.sha256)
        )
          throw new LauncherError(
            'USER_MOD_CONFLICT',
            `Dodatek ${file.name} koliduje z plikiem w mods. Zmień nazwę dodatku lub usuń go z user-mods.`
          )
        await register(join(directory, file.name), file.name)
      }
    }
    // Check every conflict before modifying active mods. Delete only unchanged owned copies.
    const retained: Entry[] = []
    for (const file of previous) {
      signal?.throwIfAborted()
      if (protectedPaths.has('mods/' + file.name.toLowerCase())) continue
      const target = await this.store.target('mods/' + file.name)
      if ((await this.store.hash(target)) === file.sha256) {
        const next = desired.find((entry) => entry.name.toLowerCase() === file.name.toLowerCase())
        if (next?.sha256 === file.sha256 && next.name === file.name) retained.push(file)
        else await rm(target)
      }
    }
    // Persist ownership before installing each copy, so interrupted launches recover safely.
    await this.write(retained)
    const installed: Entry[] = [...retained]
    for (const file of desired) {
      signal?.throwIfAborted()
      if (retained.some((entry) => entry.name === file.name)) continue
      const target = await this.store.target('mods/' + file.name)
      const staging = await mkdtemp(
        await this.store.checked(join(this.instances.root('main'), 'user-mod-staging-'))
      )
      const temporary = await this.store.checked(join(staging, 'mod.jar'))
      try {
        await copyFile(await this.store.checked(join(directory, file.name)), temporary)
        if ((await this.store.hash(temporary)) !== file.sha256)
          throw new LauncherError(
            'USER_MOD_CHANGED',
            `Dodatek ${file.name} zmienił się podczas kopiowania. Spróbuj ponownie.`
          )
        installed.push(file)
        await this.write(installed)
        await rename(temporary, target)
      } finally {
        await rm(await this.store.checked(temporary), { force: true })
        await rmdir(await this.store.checked(staging))
      }
    }
  }
}
