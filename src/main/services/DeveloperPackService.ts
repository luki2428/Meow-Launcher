import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { DeveloperPackInfo } from '../../shared/developer'
import { manifestSchema, type PackManifest } from '../modpack/manifest'
import type { LocalPackSource } from '../modpack/ModpackService'
import { PackWorkspace } from '../modpack/PackWorkspace'
import { LauncherError } from '../shared/LauncherError'
import { trustedUrl } from '../shared/network'
import type { InstanceConfig } from '../shared/validation'
import { PACK_HOSTS } from './CommunityService'
import type { SettingsService } from './SettingsService'

const MINECRAFT = '1.21.1'
const JAVA = { majorVersion: 21, architecture: 'x64' } as const
// Large enough for a few hundred mods with SHA-512 digests.
const MAX_MANIFEST_SIZE = 4 * 1024 * 1024

export const neoForgeVersionSchema = z.string().regex(/^21\.1\.[0-9]{1,6}(?:-beta)?$/)
const optionsSchema = z.discriminatedUnion('loader', [
  z.object({ loader: z.literal('vanilla'), loaderVersion: z.string().max(100) }).strict(),
  z.object({ loader: z.literal('neoforge'), loaderVersion: neoForgeVersionSchema }).strict()
])

const trusted = (url: string): boolean => {
  try {
    trustedUrl(url, PACK_HOSTS)
    return true
  } catch {
    return false
  }
}

/**
 * The developer's local pack: the same format as the published manifest, so it can be copied to
 * GitHub as is, but limited to Minecraft 1.21.1 (Vanilla or NeoForge 21.1.x) and to files from
 * the fixed pack hosts.
 */
export const developerManifestSchema = manifestSchema.superRefine((manifest, context) => {
  if (manifest.minecraft !== MINECRAFT)
    context.addIssue({
      code: 'custom',
      message: `Tryb twórcy obsługuje tylko Minecraft ${MINECRAFT}.`
    })
  if (manifest.java && manifest.java.majorVersion !== JAVA.majorVersion)
    context.addIssue({ code: 'custom', message: 'Minecraft 1.21.1 wymaga Javy 21.' })
  if (
    manifest.loader.type !== 'vanilla' &&
    !(
      manifest.loader.type === 'neoforge' &&
      neoForgeVersionSchema.safeParse(manifest.loader.version).success
    )
  )
    context.addIssue({ code: 'custom', message: 'Loader musi być Vanilla albo NeoForge 21.1.x.' })
  for (const file of manifest.files) {
    if (!file.url || !trusted(file.url))
      context.addIssue({
        code: 'custom',
        message: `Plik ${file.path} musi mieć adres https na GitHubie lub Modrinth.`
      })
  }
})

export class DeveloperPackService {
  /** manifest.json, overrides/ and overwrite.txt: the pack repository's layout, locally. */
  readonly workspace: PackWorkspace

  constructor(
    private readonly settings: SettingsService,
    /** Where files deleted by the assistant go: the system trash in the launcher. */
    trash?: (path: string) => Promise<void>
  ) {
    this.workspace = new PackWorkspace(this, trash)
  }

  get enabled(): boolean {
    return this.settings.getSettings().developerMode
  }
  get directory(): string {
    return join(this.settings.getSettings().installationDirectory, 'developer')
  }
  get manifestPath(): string {
    return join(this.directory, 'manifest.json')
  }

  /** Throws unless the path is inside the installation folder with no links on the way. */
  assertLocalPath(path: string): void {
    const root = resolve(this.settings.getSettings().installationDirectory)
    const target = resolve(path)
    if (!target.startsWith(root + sep))
      throw new LauncherError('INVALID_PATH', 'Nieprawidłowy folder testowy.')
    let current = root
    for (const part of target.slice(root.length + 1).split(sep)) {
      current = join(current, part)
      try {
        if (lstatSync(current).isSymbolicLink())
          throw new LauncherError('INVALID_PATH', 'Pliki testowe nie mogą być dowiązaniami.')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }

  read(): PackManifest {
    this.assertLocalPath(this.manifestPath)
    try {
      if (lstatSync(this.manifestPath).size > MAX_MANIFEST_SIZE)
        throw new Error('Manifest too large')
      return developerManifestSchema.parse(JSON.parse(readFileSync(this.manifestPath, 'utf8')))
    } catch {
      throw new LauncherError(
        'LOCAL_PACK_INVALID',
        'Brakuje poprawnego lokalnego manifestu. Wygeneruj paczkę w Ustawienia → Dla twórcy paczki.'
      )
    }
  }

  /** Validates and atomically replaces the local manifest. */
  write(input: unknown): PackManifest {
    const parsed = developerManifestSchema.safeParse(input)
    if (!parsed.success)
      throw new LauncherError(
        'LOCAL_PACK_INVALID',
        `Niepoprawny manifest: ${parsed.error.issues[0]?.message ?? 'nieznany błąd'}`
      )
    const text = JSON.stringify(parsed.data, null, 2) + '\n'
    if (Buffer.byteLength(text) > MAX_MANIFEST_SIZE)
      throw new LauncherError('LOCAL_PACK_INVALID', 'Manifest jest zbyt duży.')
    this.assertLocalPath(this.manifestPath)
    this.assertLocalPath(this.manifestPath + '.tmp')
    mkdirSync(this.directory, { recursive: true })
    writeFileSync(this.manifestPath + '.tmp', text, 'utf8')
    renameSync(this.manifestPath + '.tmp', this.manifestPath)
    return parsed.data
  }

  /**
   * Where developer mode installs its pack from: this manifest with files only from PACK_HOSTS,
   * plus the workspace's overrides/, copied from disk the way the published pack will ship them.
   */
  source(): LocalPackSource {
    return {
      allowedHosts: [...PACK_HOSTS],
      read: () => this.read(),
      // The developer edits the workspace, so in the test game it always wins over a copy that
      // a mod or the developer changed in the game; players keep their edits as usual.
      local: async () =>
        (await this.workspace.installFiles()).map((file) => ({ ...file, overwrite: true })),
      localPath: (path) => this.workspace.overridePath(path)
    }
  }

  config(): InstanceConfig {
    const manifest = this.read()
    return {
      id: 'main',
      minecraft: manifest.minecraft,
      java: manifest.java ?? { ...JAVA },
      loader: manifest.loader,
      playEnabled: true
    }
  }

  /** Sets the loader. An existing valid manifest keeps its mods, groups, name and version. */
  generate(input: unknown): void {
    const options = optionsSchema.safeParse(input)
    if (!options.success)
      throw new LauncherError(
        'INVALID_LOCAL_PACK',
        'Dla Minecrafta 1.21.1 podaj wersję NeoForge 21.1.x, np. 21.1.172.'
      )
    let previous: PackManifest | null = null
    if (existsSync(this.manifestPath)) {
      try {
        previous = this.read()
      } catch {
        previous = null
      }
    }
    this.write({
      ...previous,
      version: previous?.version ?? 'local-dev',
      minecraft: MINECRAFT,
      java: { ...JAVA },
      loader:
        options.data.loader === 'vanilla'
          ? { type: 'vanilla' }
          : { type: 'neoforge', version: options.data.loaderVersion },
      files: previous?.files ?? []
    })
  }

  info(): DeveloperPackInfo {
    let description: string | null = null
    let error: string | null = null
    const exists = existsSync(this.manifestPath)
    if (exists) {
      try {
        const manifest = this.read()
        const loader =
          manifest.loader.type === 'vanilla' ? 'Vanilla' : `NeoForge ${manifest.loader.version}`
        description = `Minecraft ${manifest.minecraft} · ${loader} · plików: ${manifest.files.length}`
      } catch {
        error = 'Lokalny manifest jest niepoprawny. Wygeneruj go ponownie.'
      }
    }
    return {
      manifestPath: this.manifestPath,
      gameDirectory: join(
        this.settings.getSettings().installationDirectory,
        'instances',
        'developer',
        'game'
      ),
      exists,
      description,
      error
    }
  }
}
