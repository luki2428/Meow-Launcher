import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type {
  PackFileChanges,
  PackRepoStatus,
  PublishPlan,
  PublishResult,
  PullResult
} from '../../shared/developer'
import {
  branchSchema,
  gitShaSchema,
  repoSchema,
  type GitHubClient,
  type TreeChange,
  type TreeEntry
} from '../github/GitHubClient'
import type { GitHubTokenStore } from '../github/GitHubTokenStore'
import { developerManifestSchema } from '../services/DeveloperPackService'
import { LauncherError } from '../shared/LauncherError'
import {
  CHANGELOG_PATH,
  MAX_CHANGELOG_NOTE,
  changelogBody,
  changelogJson,
  describeChanges,
  localDay,
  textBlobSha,
  upsertChangelog,
  type ChangelogDraft
} from './changelog'
import type { ManifestFile, PackManifest } from './manifest'
import { modrinthIds, type PackStudioService } from './PackStudioService'
import { gitBlobSha, jarSummary, type PackWorkspace } from './PackWorkspace'

/** The repository the launcher's pack is released from, unless the developer picks another. */
export const DEFAULT_PACK_REPO = { repo: 'luki2428/meow-pack', branch: 'main' } as const

const RELEASE = /^\d+\.\d+\.\d+$/
const MAX_STATE = 8 * 1024 * 1024
const MAX_MANIFEST = 4 * 1024 * 1024
const MAX_CHANGELOG = 1024 * 1024
/** GitHub refuses files over 100 MB; stay clear of the limit. */
const MAX_UPLOAD = 95 * 1024 * 1024
/** Text files up to this size go inside the tree request instead of as separate blobs. */
const MAX_INLINE_FILE = 512 * 1024
const MAX_INLINE_TOTAL = 8 * 1024 * 1024
/** GitHub allows about 500 content-creating requests an hour. */
const MAX_BLOBS = 400

const stateSchema = z
  .object({
    repo: repoSchema,
    branch: branchSchema,
    base: z
      .object({
        commit: gitShaSchema,
        at: z.number().int().nonnegative(),
        files: z.record(z.string().min(1).max(4096), gitShaSchema),
        /** manifest.json at that commit, for the list of changed mods. */
        manifest: z.unknown().optional()
      })
      .strict()
      .nullable()
  })
  .strict()
type SyncState = z.infer<typeof stateSchema>

/** Repository files the workspace owns. README, scripts and workflows are never touched. */
export const managedPath = (path: string): boolean =>
  path === 'manifest.json' || path === 'overwrite.txt' || path.startsWith('overrides/')

/** A managed repository path that is safe to write into the workspace on any system. */
function safeRepoPath(path: string): boolean {
  const parts = path.split('/')
  return (
    managedPath(path) &&
    path.length <= 400 &&
    (parts[0] !== 'overrides' || parts.length >= 2) &&
    parts.every(
      (part) =>
        part !== '' &&
        part !== '.' &&
        part !== '..' &&
        !/[\\:*?"<>|]/.test(part) &&
        ![...part].some((character) => character.charCodeAt(0) < 32) &&
        !/[. ]$/.test(part) &&
        !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)
    )
  )
}

function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((value) => value.split('.').map(Number))
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

const release = (value: unknown): string | null =>
  typeof value === 'string' && RELEASE.test(value) ? value : null

function highest(...versions: (string | null)[]): string | null {
  return versions
    .filter((value): value is string => value !== null)
    .reduce<string | null>(
      (top, value) => (!top || compareVersions(value, top) > 0 ? value : top),
      null
    )
}

const bump = (version: string): string => {
  const [major, minor, patch] = version.split('.').map(Number)
  return `${major}.${minor}.${patch + 1}`
}

/** The files and version of a manifest, read leniently (the remote one may be older). */
function looseManifest(value: unknown): {
  version: string | null
  files: ManifestFile[]
  minecraft?: unknown
  loader?: unknown
} {
  const data = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const files = Array.isArray(data.files)
    ? data.files.filter(
        (file): file is ManifestFile =>
          Boolean(file) && typeof (file as ManifestFile).path === 'string'
      )
    : []
  return {
    version: typeof data.version === 'string' ? data.version : null,
    files,
    minecraft: data.minecraft,
    loader: data.loader
  }
}

/** Manifest mods added, removed or switched to another file. Mods are matched by project. */
export function modChanges(
  before: readonly ManifestFile[],
  after: readonly ManifestFile[]
): { added: string[]; removed: string[]; updated: string[] } {
  const key = (file: ManifestFile): string => modrinthIds(file)?.project ?? file.path.toLowerCase()
  const old = new Map(before.map((file) => [key(file), file]))
  const now = new Map(after.map((file) => [key(file), file]))
  const updated: string[] = []
  for (const [id, file] of now) {
    const previous = old.get(id)
    if (
      previous &&
      (previous.path !== file.path ||
        previous.url !== file.url ||
        previous.sha512 !== file.sha512 ||
        previous.sha256 !== file.sha256)
    )
      updated.push(previous.path === file.path ? file.path : `${previous.path} → ${file.path}`)
  }
  return {
    added: [...now].filter(([id]) => !old.has(id)).map(([, file]) => file.path),
    removed: [...old].filter(([id]) => !now.has(id)).map(([, file]) => file.path),
    updated
  }
}

interface LocalFile {
  absolute: string
  sha: string
  size: number
}

function diff(
  before: ReadonlyMap<string, string>,
  local: ReadonlyMap<string, LocalFile>
): PackFileChanges {
  return {
    added: [...local.keys()].filter((path) => !before.has(path)).sort(),
    modified: [...local]
      .filter(([path, file]) => before.has(path) && before.get(path) !== file.sha)
      .map(([path]) => path)
      .sort(),
    removed: [...before.keys()].filter((path) => !local.has(path)).sort()
  }
}

interface Snapshot {
  state: SyncState
  repo: string
  branch: string
  head: string
  tree: string
  /** Managed files of the branch: path → blob. */
  remote: Map<string, TreeEntry>
  /** changelog.json of the branch: written by publish, never part of the workspace. */
  changelog: TreeEntry | null
}

export interface PackRepoDependencies {
  developer: {
    readonly enabled: boolean
    read(): PackManifest
    write(manifest: unknown): PackManifest
    assertLocalPath(path: string): void
  }
  workspace: Pick<
    PackWorkspace,
    'directory' | 'stateDirectory' | 'repoFiles' | 'scan' | 'overwriteRules' | 'cachedDigest'
  >
  studio: Pick<PackStudioService, 'exclusive' | 'notifyChanged' | 'titles'>
  github: Pick<
    GitHubClient,
    | 'repository'
    | 'head'
    | 'commitTree'
    | 'tree'
    | 'blob'
    | 'downloadBlob'
    | 'createBlob'
    | 'createTree'
    | 'createCommit'
    | 'updateBranch'
    | 'latestRelease'
  >
  tokens: Pick<GitHubTokenStore, 'get' | 'set' | 'clear' | 'configured' | 'persistent'>
  /** Waits between blob uploads; tests pass one that returns at once. */
  pause?: (ms: number) => Promise<void>
  /** The changelog date of a publish; tests pass a fixed one. */
  now?: () => Date
}

/**
 * Keeps the developer workspace in step with the pack repository on GitHub. Pull replaces the
 * workspace with the branch (local changes are copied aside first). Publish makes one commit of
 * manifest.json, overwrite.txt and overrides/ on top of the branch, as a fast-forward only; the
 * repository's own workflow then checks the pack and releases it to players. Publishing is only
 * started by the developer in the launcher window, never by the AI assistant.
 */
export class PackRepoService {
  constructor(private readonly deps: PackRepoDependencies) {}

  private get statePath(): string {
    return join(this.deps.workspace.stateDirectory, 'sync.json')
  }

  private async state(): Promise<SyncState> {
    const path = this.statePath
    this.deps.developer.assertLocalPath(path)
    try {
      if ((await lstat(path)).size > MAX_STATE) throw new Error('State too large')
      return stateSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { ...DEFAULT_PACK_REPO, base: null }
      throw new LauncherError(
        'REPO_STATE_INVALID',
        'Plik developer/.meow/sync.json jest uszkodzony. Usuń go i pobierz paczkę z GitHuba ponownie.'
      )
    }
  }

  private async saveState(state: SyncState): Promise<void> {
    const path = this.statePath
    this.deps.developer.assertLocalPath(path)
    this.deps.developer.assertLocalPath(path + '.tmp')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path + '.tmp', JSON.stringify(stateSchema.parse(state)) + '\n', 'utf8')
    await rename(path + '.tmp', path)
  }

  private assertDeveloper(): void {
    if (!this.deps.developer.enabled)
      throw new LauncherError('DEVELOPER_ONLY', 'Najpierw włącz tryb twórcy paczki.')
  }

  /**
   * Repository view of the workspace with git blob ids, so it compares with a tree directly.
   * Pull and publish hash every file afresh; the status line may reuse unchanged digests.
   */
  private async localFiles(cached = false): Promise<Map<string, LocalFile>> {
    const result = new Map<string, LocalFile>()
    for (const [path, absolute] of await this.deps.workspace.repoFiles())
      result.set(path, {
        absolute,
        sha: cached
          ? await this.deps.workspace.cachedDigest(absolute, 'git')
          : await gitBlobSha(absolute),
        size: (await lstat(absolute)).size
      })
    return result
  }

  async status(): Promise<PackRepoStatus> {
    const state = await this.state()
    const local = await this.localFiles(true)
    const changes = diff(new Map(Object.entries(state.base?.files ?? {})), local)
    return {
      repo: state.repo,
      branch: state.branch,
      token: { configured: this.deps.tokens.configured, persistent: this.deps.tokens.persistent },
      base: state.base
        ? {
            commit: state.base.commit,
            at: state.base.at,
            version: looseManifest(state.base.manifest).version
          }
        : null,
      local: {
        added: changes.added.length,
        modified: changes.modified.length,
        removed: changes.removed.length
      }
    }
  }

  /** Commit of the last pull or publish, for links to GitHub. */
  async target(): Promise<{ repo: string; commit: string | null }> {
    const state = await this.state()
    return { repo: state.repo, commit: state.base?.commit ?? null }
  }

  /** Picks the repository and branch. Another repository starts without a common commit. */
  async setRepo(input: { repo: string; branch: string }): Promise<PackRepoStatus> {
    const repo = repoSchema.parse(input.repo.trim())
    const branch = branchSchema.parse(input.branch.trim())
    const state = await this.state()
    const same = state.repo.toLowerCase() === repo.toLowerCase() && state.branch === branch
    await this.saveState({ repo, branch, base: same ? state.base : null })
    return this.status()
  }

  /** Saves the token after checking it can reach the repository; a failed check keeps the old one. */
  async setToken(token: string): Promise<PackRepoStatus> {
    const previous = this.deps.tokens.get()
    this.deps.tokens.set(token)
    try {
      const info = await this.deps.github.repository((await this.state()).repo)
      if (info.push === false)
        throw new LauncherError(
          'GITHUB_FORBIDDEN',
          `Konto tego tokenu nie może zapisywać w repozytorium ${info.name}.`
        )
    } catch (error) {
      if (previous) this.deps.tokens.set(previous)
      else this.deps.tokens.clear()
      throw error
    }
    return this.status()
  }

  async clearToken(): Promise<PackRepoStatus> {
    this.deps.tokens.clear()
    return this.status()
  }

  /** Local changes since the last pull or publish, for the assistant. No network. */
  async changes(): Promise<object> {
    const state = await this.state()
    const manifest = this.deps.developer.read()
    if (!state.base)
      return {
        base: null,
        version: manifest.version,
        hint: 'Brak punktu odniesienia: paczka nie była jeszcze pobrana z GitHuba ani opublikowana z launchera.'
      }
    const files = diff(new Map(Object.entries(state.base.files)), await this.localFiles(true))
    const base = looseManifest(state.base.manifest)
    const without = (paths: string[]): string[] => paths.filter((path) => path !== 'manifest.json')
    return {
      base: {
        commit: state.base.commit.slice(0, 7),
        at: new Date(state.base.at).toISOString(),
        version: base.version
      },
      version: manifest.version,
      mods: modChanges(base.files, manifest.files),
      files: {
        added: without(files.added),
        modified: without(files.modified),
        removed: without(files.removed)
      }
    }
  }

  private async snapshot(): Promise<Snapshot> {
    const state = await this.state()
    const { repo, branch } = state
    const head = await this.deps.github.head(repo, branch)
    const tree = await this.deps.github.commitTree(repo, head)
    const remote = new Map<string, TreeEntry>()
    let changelog: TreeEntry | null = null
    for (const entry of await this.deps.github.tree(repo, tree)) {
      if (entry.type !== 'blob') continue
      if (managedPath(entry.path)) remote.set(entry.path, entry)
      else if (entry.path === CHANGELOG_PATH) changelog = entry
    }
    return { state, repo, branch, head, tree, remote, changelog }
  }

  /** The branch's changelog entries; a missing or broken file starts a new list. */
  private async remoteChangelog(snapshot: Snapshot): Promise<unknown> {
    const entry = snapshot.changelog
    if (!entry || (entry.size ?? 0) > MAX_CHANGELOG) return []
    try {
      const content = await this.deps.github.blob(snapshot.repo, entry.sha, MAX_CHANGELOG)
      return JSON.parse(content.toString('utf8')) as unknown
    } catch (error) {
      if (error instanceof LauncherError && error.code !== 'GITHUB_CHECKSUM') throw error
      return []
    }
  }

  /** The generated part of the changelog entry, with mod names from Modrinth when it answers. */
  private async changelogDraft(input: {
    remoteManifest: ReturnType<typeof looseManifest>
    manifest: PackManifest
    changes: PackFileChanges
    jars: PublishPlan['jars']
  }): Promise<ChangelogDraft> {
    const { remoteManifest, manifest, changes, jars } = input
    // Names are needed only for mods that changed, not for the whole pack.
    const sign = (file: ManifestFile): string =>
      [file.path, file.url, file.sha512, file.sha256, file.optional].join('|')
    const [before, after] = [remoteManifest.files, manifest.files].map(
      (files) => new Set(files.map(sign))
    )
    const projects = [
      ...remoteManifest.files.filter((file) => !after.has(sign(file))),
      ...manifest.files.filter((file) => !before.has(sign(file)))
    ].flatMap((file) => modrinthIds(file)?.project ?? [])
    const names = new Map(await this.deps.studio.titles(projects))
    for (const jar of jars) if (jar.name) names.set(jar.path, jar.name)
    return describeChanges({ before: remoteManifest, after: manifest, files: changes, names })
  }

  private async remoteManifest(snapshot: Snapshot): Promise<unknown> {
    const entry = snapshot.remote.get('manifest.json')
    if (!entry) return null
    const content = await this.deps.github.blob(snapshot.repo, entry.sha, MAX_MANIFEST)
    try {
      return JSON.parse(content.toString('utf8')) as unknown
    } catch {
      return null
    }
  }

  /** Replaces the workspace with the branch. Local changes need force and are copied aside. */
  async pull(force = false): Promise<PullResult> {
    this.assertDeveloper()
    return this.deps.studio.exclusive(async () => {
      const snapshot = await this.snapshot()
      const { repo, branch, head, remote, state } = snapshot
      for (const [path, entry] of remote)
        if (
          !['100644', '100755'].includes(entry.mode) ||
          !safeRepoPath(path) ||
          entry.size === undefined
        )
          throw new LauncherError(
            'REPO_INVALID',
            `Plik ${path} w repozytorium ma nieobsługiwany typ albo nazwę.`
          )
      if (!remote.has('manifest.json'))
        throw new LauncherError('REPO_INVALID', 'W repozytorium nie ma pliku manifest.json.')
      const parsed = developerManifestSchema.safeParse(await this.remoteManifest(snapshot))
      if (!parsed.success)
        throw new LauncherError(
          'REPO_INVALID',
          `manifest.json w repozytorium nie pasuje do trybu twórcy: ${parsed.error.issues[0]?.message ?? 'niepoprawny plik'}.`
        )
      const local = await this.localFiles()
      const base = state.base?.files ?? {}
      // Lost by the pull: local content that is neither on the branch nor in the last sync.
      const atRisk = [...local]
        .filter(([path, file]) => remote.get(path)?.sha !== file.sha && base[path] !== file.sha)
        .map(([path]) => path)
      if (atRisk.length && !force)
        throw new LauncherError(
          'LOCAL_CHANGES',
          `Masz lokalne zmiany, których nie ma na GitHubie (plików: ${atRisk.length}). Pobranie je zastąpi, a kopia trafi do developer/.meow/backups.`
        )
      const workspace = this.deps.workspace
      const staging = join(workspace.stateDirectory, 'pull')
      this.deps.developer.assertLocalPath(staging)
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      try {
        const writes: { path: string; temporary: string }[] = []
        for (const [path, entry] of remote) {
          if (local.get(path)?.sha === entry.sha) continue
          const temporary = join(staging, String(writes.length))
          await this.deps.github.downloadBlob(repo, entry.sha, temporary, entry.size!)
          writes.push({ path, temporary })
        }
        let backup: string | null = null
        if (atRisk.length) {
          backup = join(workspace.stateDirectory, 'backups', stamp())
          for (const path of atRisk) {
            const target = join(backup, ...path.split('/'))
            this.deps.developer.assertLocalPath(target)
            await mkdir(dirname(target), { recursive: true })
            await copyFile(local.get(path)!.absolute, target)
          }
        }
        for (const { path, temporary } of writes) {
          const target = join(workspace.directory, ...path.split('/'))
          this.deps.developer.assertLocalPath(target)
          await mkdir(dirname(target), { recursive: true })
          await rename(temporary, target)
        }
        // Case-insensitive file systems: never delete a file that was just written.
        const kept = new Set([...remote.keys()].map((path) => path.toLowerCase()))
        let removed = 0
        for (const [path, file] of local) {
          if (kept.has(path.toLowerCase())) continue
          await rm(file.absolute, { force: true })
          removed++
        }
        await this.saveState({
          repo,
          branch,
          base: {
            commit: head,
            at: Date.now(),
            files: Object.fromEntries([...remote].map(([path, entry]) => [path, entry.sha])),
            manifest: parsed.data
          }
        })
        this.deps.studio.notifyChanged()
        return {
          commit: head,
          version: parsed.data.version,
          downloaded: writes.length,
          removed,
          backup
        }
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
  }

  /** What publishing would do now: changed files, mods, JAR licences and blocking problems. */
  async prepare(): Promise<PublishPlan> {
    this.assertDeveloper()
    return this.plan(await this.snapshot())
  }

  private async plan(snapshot: Snapshot): Promise<PublishPlan> {
    const { state, repo, branch, head, remote } = snapshot
    const manifest = this.deps.developer.read()
    const local = await this.localFiles()
    const changes = diff(new Map([...remote].map(([path, entry]) => [path, entry.sha])), local)
    const remoteManifest = looseManifest(await this.remoteManifest(snapshot))
    const tag = await this.deps.github.latestRelease(repo)
    const remoteVersion = release(remoteManifest.version)
    const latest = release(tag?.replace(/^v/, ''))
    const floor = highest(remoteVersion, latest)
    const current = release(manifest.version)
    const suggested = floor
      ? current && compareVersions(current, floor) > 0
        ? current
        : bump(floor)
      : (current ?? '0.1.0')

    const problems = new Set<string>()
    const scan = await this.deps.workspace.scan()
    for (const problem of scan.problems) problems.add(problem)
    const rules = await this.deps.workspace.overwriteRules()
    for (const rule of rules)
      if (!scan.files.some((file) => rule.regex.test(file.path)))
        problems.add(`overwrite.txt: "${rule.pattern}" nie pasuje do żadnego pliku w overrides/`)
    // The repository's build refuses one path from two sources and file/folder clashes.
    const seen = new Set<string>()
    for (const path of [...manifest.files, ...scan.files].map((file) => file.path)) {
      const lower = path.toLowerCase()
      if (seen.has(lower))
        problems.add(`Plik ${path} jest jednocześnie w manifeście i w overrides/.`)
      seen.add(lower)
    }
    for (const path of seen) {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++)
        if (seen.has(parts.slice(0, i).join('/')))
          problems.add(`Plik i katalog o tej samej nazwie: ${parts.slice(0, i).join('/')}`)
    }
    const uploads = [...changes.added, ...changes.modified]
    let blobs = 0
    for (const path of uploads) {
      const file = local.get(path)!
      if (file.size > MAX_UPLOAD)
        problems.add(
          `${path}: ${Math.round(file.size / 1024 / 1024)} MB, a GitHub przyjmuje pliki do 95 MB`
        )
      else if ((await inlineText(file)) === null) blobs++
    }
    if (blobs > MAX_BLOBS)
      problems.add(
        `Zbyt wiele plików binarnych naraz (${blobs}). GitHub pozwala na około ${MAX_BLOBS} na godzinę: opublikuj je w kilku częściach.`
      )
    if (!local.has('manifest.json')) problems.add('Brakuje manifest.json.')

    const jars: PublishPlan['jars'] = []
    for (const path of uploads.filter((entry) => /^overrides\/mods\/[^/]+\.jar$/i.test(entry))) {
      const info = await jarSummary(local.get(path)!.absolute)
      jars.push({ path, name: info.name, license: info.license, licenseCheck: info.licenseCheck })
    }
    // KubeJS scripts are code that runs on every player's machine: list them on their own.
    const scripts = uploads.filter((path) =>
      /^overrides\/kubejs\/.+\.(?:js|mjs|cjs|ts)$/i.test(path)
    )
    const warnings: string[] = []
    const unprotected = scan.files.filter(
      (file) =>
        /^kubejs\/.+\.(?:js|mjs|cjs|ts)$/i.test(file.path) &&
        !rules.some((rule) => rule.regex.test(file.path))
    )
    if (unprotected.length)
      warnings.push(
        `Skrypty KubeJS bez reguły w overwrite.txt (${unprotected.length}): gracz, który zmieni skrypt u siebie, przestanie dostawać jego aktualizacje. Dodaj do overwrite.txt linię kubejs/**.`
      )
    if (
      [...uploads, ...changes.removed].some((path) =>
        /^overrides\/kubejs\/(?:startup_scripts|server_scripts|data)\//.test(path)
      )
    )
      warnings.push(
        'Receptury (server_scripts, data) i nowe itemy (startup_scripts) działają na serwerze tylko wtedy, gdy serwer ma KubeJS i te same pliki kubejs/. Wgraj je też na serwer (Paczka serwera w tej sekcji), inaczej gracze nie wejdą albo receptury nie zadziałają.'
      )
    // Never synced: every pack file on GitHub that differs from the local one gets replaced.
    const base = state.base?.files ?? {}
    const overwritten = [...remote]
      .filter(([path, entry]) => base[path] !== entry.sha && local.get(path)?.sha !== entry.sha)
      .map(([path]) => path)
      .sort()
    return {
      repo,
      branch,
      head,
      local: fingerprint(local),
      synced: state.base !== null,
      version: { current: manifest.version, remote: remoteVersion, release: latest, suggested },
      changes,
      mods: modChanges(remoteManifest.files, manifest.files),
      jars,
      scripts,
      overwritten,
      changelog: await this.changelogDraft({ remoteManifest, manifest, changes, jars }),
      warnings,
      problems: [...problems]
    }
  }

  /**
   * Sets the version, then commits the workspace on top of the branch the plan was made against,
   * with the version's entry added to changelog.json. Refuses when the branch or the local files
   * changed since the plan, the pack has problems or the version is not newer. Text files travel
   * inside the tree request, binary ones as blobs one at a time (GitHub limits content creation),
   * and the new tree is checked before the commit, so a failure on the way leaves the branch
   * untouched.
   */
  async publish(input: {
    version: string
    head: string
    local: string
    /** Changelog title; empty uses the suggested one. */
    title?: string
    /** The developer's words, placed before the generated changelog lines. */
    note?: string
  }): Promise<PublishResult> {
    this.assertDeveloper()
    const version = z
      .string()
      .regex(RELEASE, 'Wersja musi mieć postać X.Y.Z, np. 1.2.0')
      .parse(input.version)
    const expected = gitShaSchema.parse(input.head)
    const reviewed = gitShaSchema.parse(input.local)
    const title = z
      .string()
      .max(200)
      .parse(input.title ?? '')
      .trim()
    const note = z
      .string()
      .max(MAX_CHANGELOG_NOTE)
      .parse(input.note ?? '')
    return this.deps.studio.exclusive(async () => {
      const snapshot = await this.snapshot()
      const { repo, branch, head, tree, remote } = snapshot
      if (head !== expected)
        throw new LauncherError(
          'REMOTE_CHANGED',
          'Na GitHubie pojawiły się zmiany od przygotowania publikacji. Przygotuj ją ponownie.'
        )
      const plan = await this.plan(snapshot)
      if (plan.local !== reviewed)
        throw new LauncherError(
          'LOCAL_CHANGED',
          'Pliki paczki zmieniły się od przygotowania publikacji. Przygotuj ją ponownie i sprawdź zmiany.'
        )
      if (plan.problems.length)
        throw new LauncherError('PUBLISH_BLOCKED', `Popraw paczkę: ${plan.problems[0]}`)
      const floor = highest(plan.version.remote, plan.version.release)
      if (floor && compareVersions(version, floor) <= 0)
        throw new LauncherError('VERSION_TOO_LOW', `Wersja musi być wyższa niż ${floor}.`)
      const manifest = this.deps.developer.read()
      // A new version number alone is not a new pack: players would download nothing.
      const { changes: before } = plan
      const remoteManifest = await this.remoteManifest(snapshot)
      const meaningful =
        before.added.length > 0 ||
        before.removed.length > 0 ||
        before.modified.some((path) => path !== 'manifest.json') ||
        (before.modified.includes('manifest.json') &&
          canonical({ ...looseObject(remoteManifest), version: null }) !==
            canonical({ ...manifest, version: null }))
      if (!meaningful)
        throw new LauncherError(
          'NOTHING_TO_PUBLISH',
          'Paczka na GitHubie jest taka sama jak lokalna.'
        )
      if (manifest.version !== version) this.deps.developer.write({ ...manifest, version })

      const local = await this.localFiles()
      const changes = diff(new Map([...remote].map(([path, entry]) => [path, entry.sha])), local)
      const known = new Set([...remote.values()].map((entry) => entry.sha))
      const entries: TreeChange[] = []
      let inline = 0
      let uploaded = 0
      for (const path of [...changes.added, ...changes.modified]) {
        const file = local.get(path)!
        if (known.has(file.sha)) {
          entries.push({ path, sha: file.sha })
          continue
        }
        const text = inline + file.size <= MAX_INLINE_TOTAL ? await inlineText(file) : null
        if (text !== null) {
          inline += file.size
          entries.push({ path, content: text })
          continue
        }
        // GitHub asks for at least a second between content-creating requests.
        if (uploaded++ > 0) await this.pause(1000)
        entries.push({ path, sha: await this.deps.github.createBlob(repo, file.absolute) })
      }
      for (const path of changes.removed) entries.push({ path, sha: null })
      // Players read this entry in the launcher once the workflow releases the version.
      const changelog = changelogJson(
        upsertChangelog(await this.remoteChangelog(snapshot), {
          id: version,
          date: localDay(this.deps.now?.() ?? new Date()),
          title: title || plan.changelog.title,
          body: changelogBody(note, plan.changelog.lines)
        })
      )
      entries.push({ path: CHANGELOG_PATH, content: changelog })
      const newTree = await this.deps.github.createTree(repo, tree, entries)
      const created = new Map(
        (await this.deps.github.tree(repo, newTree))
          .filter((entry) => entry.type === 'blob')
          .map((entry) => [entry.path, entry.sha])
      )
      if (
        [...changes.added, ...changes.modified].some(
          (path) => created.get(path) !== local.get(path)!.sha
        ) ||
        changes.removed.some((path) => created.has(path)) ||
        created.get(CHANGELOG_PATH) !== textBlobSha(changelog)
      )
        throw new LauncherError(
          'GITHUB_CHECKSUM',
          'GitHub zapisał inne pliki niż wysłane. Nic nie zostało opublikowane.'
        )
      const commit = await this.deps.github.createCommit(repo, `Paczka ${version}`, newTree, head)
      await this.deps.github.updateBranch(repo, branch, commit)
      await this.saveState({
        repo,
        branch,
        base: {
          commit,
          at: Date.now(),
          files: Object.fromEntries([...local].map(([path, file]) => [path, file.sha])),
          manifest: this.deps.developer.read()
        }
      })
      this.deps.studio.notifyChanged()
      return { commit, version }
    })
  }

  private pause(ms: number): Promise<void> {
    return this.deps.pause ? this.deps.pause(ms) : new Promise((done) => setTimeout(done, ms))
  }
}

/** Identifies the local pack files (paths and contents) a plan was made from. */
function fingerprint(local: ReadonlyMap<string, LocalFile>): string {
  const hash = createHash('sha1')
  for (const path of [...local.keys()].sort()) hash.update(`${path}\0${local.get(path)!.sha}\n`)
  return hash.digest('hex')
}

/** Text GitHub can store from the tree request itself: small, valid UTF-8, no NUL; else null. */
async function inlineText(file: LocalFile): Promise<string | null> {
  if (file.size > MAX_INLINE_FILE) return null
  const buffer = await readFile(file.absolute)
  if (buffer.includes(0)) return null
  const text = buffer.toString('utf8')
  return Buffer.from(text, 'utf8').equals(buffer) ? text : null
}

const looseObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** JSON with object keys sorted, so two manifests compare by content, not key order. */
function canonical(value: unknown): string {
  const sort = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(sort)
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.entries(item as Record<string, unknown>)
              .filter(([, entry]) => entry !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, entry]) => [key, sort(entry)])
          )
        : item
  return JSON.stringify(sort(value))
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}
