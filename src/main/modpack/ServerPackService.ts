import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ServerPackEntry,
  ServerPackPlan,
  ServerPackResult,
  ServerPackSync
} from '../../shared/developer'
import { LauncherError } from '../shared/LauncherError'
import { inside } from '../shared/validation'
import { ZipWriter } from '../shared/zipWriter'
import type { ManifestFile, PackManifest } from './manifest'
import type { LocalPackSource, ModpackService } from './ModpackService'
import type { ModrinthService, ModrinthVersion } from './ModrinthService'
import type { PackStudioService } from './PackStudioService'
import { modrinthIds } from './PackStudioService'
import type { OverwriteRule, PackWorkspace } from './PackWorkspace'
import { modDependencies, modInfo } from './ModMetadata'

/** Modrinth environments of mods that are not needed, or do not work, on a dedicated server. */
const NOT_ON_SERVER: Record<string, string> = {
  client_only: 'Działa tylko u gracza (Modrinth: client_only).',
  singleplayer_only: 'Działa tylko w grze jednoosobowej (Modrinth: singleplayer_only).'
}
const KNOWN = new Set([
  'client_and_server',
  'client_only',
  'client_only_server_optional',
  'singleplayer_only',
  'server_only',
  'server_only_client_optional',
  'dedicated_server_only',
  'client_or_server',
  'client_or_server_prefers_both'
])

export interface ServerPackDependencies {
  developer: {
    readonly enabled: boolean
    read(): PackManifest
    source(): LocalPackSource
    assertLocalPath(path: string): void
  }
  workspace: Pick<PackWorkspace, 'directory' | 'stateDirectory' | 'serverRules'>
  /** Merges overrides/ into the manifest and refuses collisions, like the test game. */
  modpack: Pick<ModpackService, 'fetchManifest'>
  modrinth: Pick<ModrinthService, 'versionsById' | 'projects'>
  studio: Pick<PackStudioService, 'exclusive'>
  /** Game folder of the test instance: mods it already downloaded and verified are reused. */
  gameDirectory(): string
  assertNoLinks(path: string): Promise<void>
  /** Downloads a manifest file from the pack hosts and verifies it. */
  download(file: ManifestFile, destination: string): Promise<void>
  /** The last pull or publish and whether the workspace still matches it (null before one). */
  sync(): Promise<ServerPackSync | null>
  /** The test game is being prepared; its mods folder is changing. */
  preparing(): boolean
  launcherVersion: string
}

interface Choice {
  file: ManifestFile
  /** Absolute source for a workspace file; manifest files come from the game or a download. */
  local?: string
}

const isMod = (path: string): boolean => /^mods\/[^/]+\.jar$/i.test(path)
const matches = (rules: OverwriteRule[], path: string): boolean =>
  rules.some((rule) => rule.regex.test(path))

/**
 * Builds a ZIP for the multiplayer server from the client pack in developer mode: the mods a
 * dedicated server needs (client-only ones left out by their Modrinth environment), config,
 * defaultconfigs and kubejs, and instructions. The NeoForge installer, eula.txt, server.properties
 * and start scripts are not included: the server owner installs NeoForge and accepts the EULA.
 */
export class ServerPackService {
  constructor(private readonly deps: ServerPackDependencies) {}

  private assertReady(): void {
    if (!this.deps.developer.enabled)
      throw new LauncherError('DEVELOPER_ONLY', 'Najpierw włącz tryb twórcy paczki.')
    if (this.deps.preparing())
      throw new LauncherError('GAME_BUSY', 'Poczekaj, aż gra testowa skończy się przygotowywać.')
  }

  private output(manifest: PackManifest): string {
    const slug =
      (manifest.name ?? 'paczka')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ł/g, 'l')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'paczka'
    const version = manifest.version.replace(/[^A-Za-z0-9.+-]/g, '_')
    return join(this.deps.workspace.directory, 'exports', `${slug}-serwer-${version}.zip`)
  }

  /** What would go to the server, what is left out and why, and what stops the build. */
  async plan(): Promise<ServerPackPlan> {
    this.assertReady()
    return (await this.choose()).plan
  }

  private async choose(): Promise<{ plan: ServerPackPlan; chosen: Choice[] }> {
    const source = this.deps.developer.source()
    const manifest = await this.deps.modpack.fetchManifest(source)
    const rules = await this.deps.workspace.serverRules()
    const ids = manifest.files.flatMap((file) => modrinthIds(file)?.version ?? [])
    const versions = new Map<string, ModrinthVersion>()
    if (ids.length)
      try {
        for (const version of await this.deps.modrinth.versionsById(ids))
          versions.set(version.id, version)
      } catch (error) {
        throw new LauncherError(
          'SERVER_PACK_MODRINTH',
          'Nie udało się sprawdzić na Modrinth, które mody działają na serwerze. Spróbuj ponownie.',
          error
        )
      }
    const projectIds = [...new Set([...versions.values()].map((version) => version.project_id))]
    const projects = new Map(
      (projectIds.length ? await this.deps.modrinth.projects(projectIds) : []).map((project) => [
        project.id,
        project
      ])
    )

    const mods: ServerPackEntry[] = []
    const excluded: ServerPackEntry[] = []
    const flagged: ServerPackEntry[] = []
    const warnings: string[] = []
    const problems: string[] = []
    const chosen: Choice[] = []
    const onServer = new Set<string>()
    const leftOut = new Map<string, { title: string; path: string }>()
    const paths = new Map<string, string>()
    let files = 0

    for (const file of manifest.files) {
      const ids = modrinthIds(file)
      const version = ids ? versions.get(ids.version) : undefined
      const project = version ? projects.get(version.project_id) : undefined
      const title = project?.title
      const entry = { path: file.path, ...(title ? { title } : {}) }
      const local = !file.url && !file.curseforge ? source.localPath?.(file.path) : undefined

      if (!isMod(file.path)) {
        // config, defaultconfigs and kubejs files go along unless server-pack.txt says otherwise.
        if (matches(rules.exclude, file.path)) {
          excluded.push({ path: file.path, reason: 'Pominięty przez server-pack.txt.' })
          continue
        }
        chosen.push({ file, local })
        files++
        continue
      }
      let include = true
      let reason: string | undefined
      let flag: string | undefined
      if (local) flag = 'Mod spoza Modrinth: brak informacji, czy działa na serwerze.'
      else if (!ids) flag = 'Plik spoza Modrinth: brak informacji, czy działa na serwerze.'
      else if (!version) flag = 'Modrinth nie zwrócił tej wersji: brak informacji o stronie.'
      else {
        const environment =
          version.environment && KNOWN.has(version.environment) ? version.environment : null
        if (environment && NOT_ON_SERVER[environment]) {
          include = false
          reason = NOT_ON_SERVER[environment]
          if (environment === 'singleplayer_only')
            warnings.push(
              `${title ?? file.path} działa tylko w grze jednoosobowej, więc gracze na serwerze z niego nie skorzystają.`
            )
        } else if (!environment) {
          // The deprecated project fields are the only information left.
          if (project?.server_side === 'unsupported') {
            include = false
            reason = 'Według Modrinth nie działa na serwerze (server_side: unsupported).'
          } else flag = 'Modrinth nie podaje środowiska tej wersji.'
        }
      }
      if (file.optional && include) {
        include = false
        reason = `Mod opcjonalny (grupa "${file.optional}"): na serwer trafia tylko z regułą w server-pack.txt.`
        warnings.push(
          `${title ?? file.path} jest w grupie opcjonalnej "${file.optional}" i może być potrzebny na serwerze. Jeśli tak, dopisz do server-pack.txt linię +${glob(file.path)}.`
        )
      }
      if (matches(rules.include, file.path) && !include) {
        include = true
        flag = 'Dodany przez server-pack.txt.'
      } else if (matches(rules.exclude, file.path) && include) {
        include = false
        reason = 'Pominięty przez server-pack.txt.'
      }
      if (include) {
        chosen.push({ file, local })
        mods.push(entry)
        if (flag) flagged.push({ ...entry, reason: flag })
        if (version) {
          onServer.add(version.project_id)
          paths.set(version.project_id, file.path)
        }
      } else {
        excluded.push({ ...entry, reason })
        if (version) leftOut.set(version.project_id, { title: title ?? file.path, path: file.path })
      }
    }

    // A rule that matches nothing (the JAR name changed with an update) would fail silently.
    for (const rule of [...rules.include, ...rules.exclude])
      if (!manifest.files.some((file) => rule.regex.test(file.path)))
        problems.push(
          `server-pack.txt: "${rule.pattern}" nie pasuje do żadnego pliku paczki. Nazwy modów zmieniają się z wersją: użyj wzorca, np. mods/nazwa-*.jar.`
        )

    // A mod on the server that needs one left out would stop the server from starting, unless its
    // own mods.toml asks for that dependency on the client only (common for rendering libraries).
    for (const version of versions.values()) {
      if (!onServer.has(version.project_id)) continue
      for (const dependency of version.dependencies) {
        if (dependency.dependency_type !== 'required' || !dependency.project_id) continue
        const missing = leftOut.get(dependency.project_id)
        if (!missing) continue
        const name = projects.get(version.project_id)?.title ?? version.project_id
        const needed = await this.neededOnServer(paths.get(version.project_id)!, missing.path)
        if (needed === 'client') continue
        if (needed === 'undeclared')
          warnings.push(
            `Według Modrinth ${name} wymaga moda ${missing.title}, ale plik ${name} tego nie deklaruje (albo nie da się tego odczytać), więc ${missing.title} nie trafi na serwer. Jeśli serwer się nie uruchomi, dodaj regułę +${glob(missing.path)}.`
          )
        else
          problems.push(
            needed === 'server'
              ? `${name} wymaga moda ${missing.title} także na serwerze, a ten nie trafi do paczki. Dodaj regułę +${glob(missing.path)} w server-pack.txt albo usuń ${name}.`
              : `${name} wymaga moda ${missing.title}, który nie trafi na serwer. Uruchom raz grę testową, żeby launcher sprawdził w plikach modów, czy jest potrzebny tylko u gracza, albo dodaj regułę +${glob(missing.path)} w server-pack.txt.`
          )
      }
    }

    const sync = await this.deps.sync()
    if (sync && !sync.matches)
      warnings.push(
        `Folder paczki ma zmiany względem ${sync.repo} (${sync.branch}) @ ${sync.commit.slice(0, 7)}. Serwer i gracze muszą mieć tę samą wersję: najpierw opublikuj paczkę.`
      )
    else if (!sync)
      warnings.push(
        'Paczka nie była jeszcze pobrana ani opublikowana z launchera, więc nie wiadomo, czy gracze mają tę samą wersję.'
      )
    if (manifest.loader.type !== 'neoforge')
      warnings.push('Paczka nie używa NeoForge: serwer to zwykły serwer Minecrafta bez modów.')

    return {
      chosen,
      plan: {
        name: manifest.name ?? 'Paczka',
        version: manifest.version,
        minecraft: manifest.minecraft,
        loader: manifest.loader,
        file: this.output(manifest),
        mods,
        excluded,
        flagged,
        files,
        sync,
        problems,
        warnings
      }
    }
  }

  /**
   * Whether the mod at `dependent` needs the mod at `dependency` on the server, from the
   * dependent's mods.toml: 'client' when it is required on the client side only, 'server' when
   * also on the server, 'undeclared' when the file does not require it (or its id cannot be read),
   * 'unknown' when the test game has not installed both JARs.
   */
  private async neededOnServer(
    dependent: string,
    dependency: string
  ): Promise<'client' | 'server' | 'undeclared' | 'unknown'> {
    const game = this.deps.gameDirectory()
    const jars = [inside(game, dependent), inside(game, dependency)]
    for (const jar of jars) {
      await this.deps.assertNoLinks(jar)
      if (!(await stat(jar).catch(() => null))?.isFile()) return 'unknown'
    }
    const ids = (await modInfo(jars[1])).ids
    if (ids.length === 0) return 'undeclared'
    const declared = (await modDependencies(jars[0])).filter(
      (entry) => ids.includes(entry.modId) && entry.type === 'required'
    )
    if (declared.length === 0) return 'undeclared'
    return declared.every((entry) => entry.side === 'CLIENT') ? 'client' : 'server'
  }

  /** Writes the server pack ZIP into developer/exports (via a temporary file). */
  async build(): Promise<ServerPackResult> {
    this.assertReady()
    return this.deps.studio.exclusive(async () => {
      const { plan, chosen } = await this.choose()
      if (plan.problems.length)
        throw new LauncherError('SERVER_PACK_BLOCKED', `Popraw paczkę: ${plan.problems[0]}`)
      const target = plan.file
      const temporary = target + '.tmp'
      const staging = join(this.deps.workspace.stateDirectory, 'server-pack')
      for (const path of [target, temporary, staging]) this.deps.developer.assertLocalPath(path)
      await mkdir(join(target, '..'), { recursive: true })
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      const zip = await ZipWriter.create(temporary)
      let finished = false
      try {
        const game = this.deps.gameDirectory()
        for (const [index, { file, local }] of chosen
          .sort((a, b) => a.file.path.localeCompare(b.file.path))
          .entries()) {
          const expect = { sha256: file.sha256, sha512: file.sha512 }
          if (local) {
            await zip.addFile(file.path, local, expect)
            continue
          }
          // Reuse the copy the test game verified; download only what is missing or different.
          const installed = inside(game, file.path)
          await this.deps.assertNoLinks(installed)
          const present = await stat(installed).catch(() => null)
          if (present?.isFile()) {
            try {
              await zip.addFile(file.path, installed, expect)
              continue
            } catch (error) {
              if (!(error instanceof LauncherError) || error.code !== 'CHECKSUM_MISMATCH')
                throw error
            }
          }
          const downloaded = join(staging, `${index}.jar`)
          await this.deps.download(file, downloaded)
          await zip.addFile(file.path, downloaded, expect)
        }
        await zip.addBuffer('CZYTAJ-MNIE.txt', Buffer.from(readme(plan, this.deps.launcherVersion)))
        await zip.addBuffer(
          'meow-server-pack.json',
          Buffer.from(
            JSON.stringify(
              {
                name: plan.name,
                version: plan.version,
                minecraft: plan.minecraft,
                loader: plan.loader,
                sync: plan.sync,
                created: new Date().toISOString(),
                launcher: this.deps.launcherVersion,
                excluded: plan.excluded.map((entry) => entry.path)
              },
              null,
              2
            ) + '\n'
          )
        )
        const bytes = await zip.close()
        finished = true
        await rename(temporary, target)
        return { file: target, bytes, mods: plan.mods.length, files: plan.files }
      } finally {
        if (!finished) await zip.abort()
        await rm(temporary, { force: true }).catch(() => {})
        await rm(staging, { recursive: true, force: true }).catch(() => {})
      }
    })
  }
}

/** A server-pack.txt pattern that survives version updates: mods/sodium-*.jar, not the file. */
function glob(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const stem = name.match(/^[A-Za-z]+(?:[-_][A-Za-z]+)*/)?.[0]
  return stem && stem.length < name.length - 4
    ? `${path.slice(0, path.length - name.length)}${stem}*.jar`
    : path
}

/** Polish instructions for the server owner, with exact versions and what was left out. */
function readme(plan: ServerPackPlan, launcher: string): string {
  const loader = plan.loader.type === 'neoforge' ? `NeoForge ${plan.loader.version}` : 'Vanilla'
  const installer =
    plan.loader.type === 'neoforge'
      ? `https://maven.neoforged.net/releases/net/neoforged/neoforge/${plan.loader.version}/neoforge-${plan.loader.version}-installer.jar`
      : null
  const state = plan.sync
    ? plan.sync.matches
      ? `Pliki zgodne z ${plan.sync.repo} (${plan.sync.branch}) @ ${plan.sync.commit.slice(0, 7)}.`
      : `UWAGA: zawiera zmiany względem ${plan.sync.repo} (${plan.sync.branch}) @ ${plan.sync.commit.slice(0, 7)}.`
    : 'Paczka nie była pobrana ani opublikowana z launchera: porównaj wersję z tą, którą mają gracze.'
  const lines = [
    `Paczka serwera: ${plan.name} ${plan.version}`,
    `Minecraft ${plan.minecraft}, ${loader}, Java 21.`,
    `Utworzona ${new Date().toISOString().slice(0, 10)} w Meow Launcher ${launcher}. ${state}`,
    '',
    'Instalacja',
    ...(installer
      ? [
          `1. Zainstaluj serwer ${loader}. Na hostingu z wyborem silnika wybierz NeoForge ${plan.loader.version}.`,
          `   Na własnym serwerze pobierz instalator: ${installer}`,
          `   i uruchom w folderze serwera: java -jar neoforge-${plan.loader.version}-installer.jar --installServer`
        ]
      : [`1. Zainstaluj zwykły serwer Minecrafta ${plan.minecraft}.`]),
    '2. Usuń wszystko z folderu mods/ serwera. Stare mody to najczęstsza przyczyna błędów po aktualizacji.',
    '   Mody, które masz tylko na serwerze (spoza paczki), wgraj potem z powrotem.',
    '3. Wgraj z tej paczki foldery mods/, config/, defaultconfigs/ i kubejs/.',
    '   Jeśli zmieniałeś konfigurację na serwerze, porównaj ją przed nadpisaniem.',
    '4. Uruchom serwer (run.bat albo run.sh). Przy pierwszym starcie przeczytaj EULA Minecrafta',
    '   (https://aka.ms/MinecraftEULA), ustaw eula=true w eula.txt i uruchom serwer ponownie.',
    '   Pamięć RAM ustawisz w user_jvm_args.txt.',
    '',
    `Mody na serwerze: ${plan.mods.length}. Pliki konfiguracji i skryptów: ${plan.files}.`
  ]
  if (plan.excluded.length)
    lines.push(
      '',
      'Pominięte (są tylko u graczy):',
      ...plan.excluded.map((entry) => `- ${entry.title ?? entry.path}: ${entry.reason ?? ''}`)
    )
  if (plan.flagged.length)
    lines.push(
      '',
      'Do sprawdzenia:',
      ...plan.flagged.map((entry) => `- ${entry.title ?? entry.path}: ${entry.reason ?? ''}`)
    )
  if (plan.warnings.length) lines.push('', 'Uwagi:', ...plan.warnings.map((text) => `- ${text}`))
  return lines.join('\r\n') + '\r\n'
}
