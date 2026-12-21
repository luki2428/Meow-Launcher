import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import log from 'electron-log/main'
import type { CommunityEntry } from '../../shared/community'
import type { LauncherProgress } from '../../shared/game'
import type { OptionalModGroup, PackInfo } from '../../shared/state'
import type { InstanceService } from '../minecraft/InstanceService'
import { LauncherError } from '../shared/LauncherError'
import { downloadVerified, fetchJson, trustedUrl } from '../shared/network'
import type { InstanceConfig } from '../shared/validation'
import {
  enabledGroups,
  manifestSchema,
  matches,
  selectedFiles,
  type ManagedFile,
  type ManifestFile,
  type PackManifest,
  type PackState
} from './manifest'
import { CHANGELOG_PATH, MAX_CHANGELOG_ENTRIES, readChangelog, sortChangelog } from './changelog'
import { ModpackStore } from './ModpackStore'
import { CurseForgeService } from './CurseForgeService'
import type { LocalFile } from './PackWorkspace'

type Report = (progress: LauncherProgress) => void
export type PackSource = NonNullable<InstanceConfig['modpack']>
/** Developer mode: the manifest is read from disk, its files still only from fixed hosts. */
export interface LocalPackSource {
  readonly allowedHosts: readonly string[]
  read(): PackManifest
  /**
   * Files of the workspace's overrides/, installed next to the manifest files. They are copied
   * from disk and verified like downloads; a remote source never has them.
   */
  local?(): Promise<LocalFile[]>
  /** Where on disk the local file with this pack path is. */
  localPath?(path: string): string
}
export type AnyPackSource = PackSource | LocalPackSource
const isLocal = (source: AnyPackSource): source is LocalPackSource => 'read' in source

/** The installed pack, recorded by the last successful synchronisation. */
export interface SavedPack {
  info: PackInfo
  java?: InstanceConfig['java']
}

/** Read-only comparison of the remote manifest with what is installed. */
export interface PackInspection {
  installed: string | null
  latest: string
  upToDate: boolean
  /** Files that would be downloaded, judged from the saved state (no hashing). */
  files: number
  bytes: number
  info: PackInfo
  optional: OptionalModGroup[]
}

const key = (file: { path: string }): string => file.path.toLowerCase()
// Local edits survive outside mods/, unless the manifest marks the file with overwrite.
const preservesEdits = (file: { path: string; overwrite?: boolean }): boolean =>
  !file.path.startsWith('mods/') && !file.overwrite
/**
 * A local copy that differs from the pack is kept only as an edit of a file the launcher
 * installed. One it never installed is replaced: a mod writes its default config on first
 * start, and keeping that copy would hide a config the pack adds later for good.
 */
const keepsLocalCopy = (
  file: ManifestFile,
  old: ManagedFile | undefined,
  actual: string
): boolean => preservesEdits(file) && old !== undefined && actual !== old.sha256
const countMods = (files: readonly { path: string }[]): number =>
  files.filter((file) => file.path.startsWith('mods/') && file.path.endsWith('.jar')).length
const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value))

export class ModpackService {
  readonly store: ModpackStore
  constructor(
    private readonly instances: InstanceService,
    private readonly optionalChoices: () => Readonly<Record<string, boolean>> = () => ({})
  ) {
    this.store = new ModpackStore(instances)
  }

  async installedVersion(): Promise<string | null> {
    try {
      const state = await this.store.read()
      return state.pending ? null : state.version
    } catch {
      return null
    }
  }

  /** Pack that can start without the pack source, or null when none is fully installed. */
  async saved(): Promise<SavedPack | null> {
    let state: PackState
    try {
      state = await this.store.read()
    } catch {
      return null
    }
    if (state.pending || !state.version || !state.minecraft || !state.loader) return null
    return {
      info: {
        name: state.name ?? null,
        version: state.version,
        minecraft: state.minecraft,
        loader: state.loader,
        modCount: countMods(state.files)
      },
      java: state.java
    }
  }

  async fetchManifest(source: AnyPackSource, signal?: AbortSignal): Promise<PackManifest> {
    if (isLocal(source)) {
      const manifest = source.read()
      for (const file of manifest.files) {
        if (!file.url) continue
        try {
          trustedUrl(file.url, source.allowedHosts)
        } catch (error) {
          throw new LauncherError(
            'LOCAL_PACK_INVALID',
            `Lokalny manifest zawiera niezaufany adres pliku ${file.path}.`,
            error
          )
        }
      }
      const local = (await source.local?.()) ?? []
      if (local.length === 0) return manifest
      const taken = new Set(manifest.files.map(key))
      for (const file of local) {
        if (taken.has(key(file)))
          throw new LauncherError(
            'LOCAL_PACK_INVALID',
            `Plik ${file.path} jest jednocześnie w manifeście i w overrides/. Zostaw jedną kopię.`
          )
        taken.add(key(file))
      }
      // Entries without url or curseforge exist only here: a parsed manifest must name one.
      return {
        ...manifest,
        files: [
          ...manifest.files,
          ...local.map((file) => ({
            path: file.path,
            sha256: file.sha256,
            size: file.size,
            ...(file.overwrite ? { overwrite: true } : {})
          }))
        ]
      }
    }
    try {
      const manifest = manifestSchema.parse(
        await fetchJson(source.manifestUrl, source.allowedHosts, signal)
      )
      // Validate all URLs before touching any game files, including unchanged entries.
      for (const file of manifest.files) {
        if (file.url) trustedUrl(file.url, source.allowedHosts)
      }
      return manifest
    } catch (error) {
      signal?.throwIfAborted()
      throw new LauncherError(
        'MODPACK_MANIFEST_FAILED',
        'Nie udało się sprawdzić aktualizacji paczki. Sprawdź połączenie i konfigurację manifestu.',
        error
      )
    }
  }

  /**
   * The pack's changelog.json, published next to the manifest (for a GitHub release, an asset of
   * the same release). Invalid entries are dropped; a missing file throws like any download.
   * Developer mode has none: its pack is not released yet.
   */
  async changelog(source: AnyPackSource, signal?: AbortSignal): Promise<CommunityEntry[]> {
    if (isLocal(source)) return []
    const url = new URL(CHANGELOG_PATH, source.manifestUrl).href
    const entries = readChangelog(await fetchJson(url, source.allowedHosts, signal))
    return sortChangelog(entries).slice(0, MAX_CHANGELOG_ENTRIES)
  }

  async check(
    config: { modpack?: AnyPackSource },
    report: Report,
    signal?: AbortSignal
  ): Promise<PackManifest | null> {
    if (!config.modpack) return null
    report({ stage: 'checking', message: 'Sprawdzanie aktualizacji paczki…' })
    log.info('Modpack: checking manifest')
    return this.fetchManifest(config.modpack, signal)
  }

  async inspect(source: AnyPackSource, signal?: AbortSignal): Promise<PackInspection> {
    const manifest = await this.fetchManifest(source, signal)
    const state = await this.store.read()
    const enabled = enabledGroups(manifest, this.optionalChoices())
    const wanted = selectedFiles(manifest, enabled)
    const known = new Map(state.files.map((file) => [key(file), file]))
    let files = 0
    let bytes = 0
    for (const file of wanted) {
      const old = known.get(key(file))
      const same =
        old !== undefined && (file.sha256 ? old.sha256 === file.sha256 : old.sha512 === file.sha512)
      if (same) continue
      files++
      bytes += file.size ?? 0
    }
    const choices = this.optionalChoices()
    return {
      installed: state.pending ? null : state.version,
      latest: manifest.version,
      upToDate:
        !state.pending &&
        state.version === manifest.version &&
        sameSet(state.optional ?? [], enabled),
      files,
      bytes,
      info: {
        name: manifest.name ?? null,
        version: manifest.version,
        minecraft: manifest.minecraft,
        loader: manifest.loader,
        modCount: countMods(wanted)
      },
      optional: (manifest.optional ?? []).map((group) => ({
        id: group.id,
        name: group.name,
        description: group.description,
        default: group.default,
        enabled: choices[group.id] ?? group.default,
        size: manifest.files
          .filter((file) => file.optional === group.id)
          .reduce((sum, file) => sum + (file.size ?? 0), 0)
      }))
    }
  }

  async synchronize(
    config: { modpack?: AnyPackSource },
    manifest: PackManifest,
    report: Report,
    signal?: AbortSignal
  ): Promise<void> {
    if (!config.modpack) throw new Error('Missing modpack source')
    const source = config.modpack
    const previous = await this.store.read()
    const enabled = enabledGroups(manifest, this.optionalChoices())
    const wanted = manifest.files
      .map((file, index) => ({ file, index }))
      .filter(({ file }) => !file.optional || enabled.includes(file.optional))
    report({
      stage: 'checking',
      message:
        previous.version === manifest.version && !previous.pending
          ? `Weryfikacja paczki ${manifest.version}…`
          : `Aktualizacja paczki: ${previous.version ?? 'brak'} → ${manifest.version}…`
    })
    const known = new Map(previous.files.map((file) => [key(file), file]))
    // Recover ownership after an interrupted commit, even if the remote manifest changed.
    for (const file of previous.pending ?? []) {
      const actual = await this.store.hash(await this.store.target(file.path))
      if (!known.has(key(file)) || actual === file.sha256) known.set(key(file), file)
    }
    const current = new Set(wanted.map(({ file }) => key(file)))
    // Kept in manifest order; each slot is filled once its file is checked or downloaded.
    const entries: (ManagedFile | undefined)[] = []
    const record = (
      file: ManifestFile,
      digests: { sha256: string; sha512: string }
    ): ManagedFile =>
      file.sha512
        ? { path: file.path, sha256: digests.sha256, sha512: digests.sha512 }
        : { path: file.path, sha256: digests.sha256 }
    const queue: { file: ManifestFile; index: number; slot: number }[] = []
    const staged: { file: ManifestFile; path: string }[] = []
    const staging = await this.store.checked(join(this.instances.root('main'), 'modpack-staging'))
    await mkdir(staging, { recursive: true })
    let preserved = 0
    try {
      // Pass 1: hash what is on disk, so the download total is known before anything starts.
      for (const [slot, { file, index }] of wanted.entries()) {
        signal?.throwIfAborted()
        report({
          stage: 'verifying',
          message: `Sprawdzanie ${file.path}`,
          currentFile: file.path,
          progress: Math.floor((slot / Math.max(1, wanted.length)) * 100),
          filesDone: slot,
          filesTotal: wanted.length
        })
        const actual = await this.store.hashes(await this.store.target(file.path))
        const old = known.get(key(file))
        if (actual !== null && !matches(actual, file) && keepsLocalCopy(file, old, actual.sha256)) {
          preserved++
          // Keep the original baseline: the local copy stays the player's edit.
          entries[slot] = old
          continue
        }
        if (actual && matches(actual, file)) entries[slot] = record(file, actual)
        else queue.push({ file, index, slot })
      }

      // Pass 2: download into staging; nothing in the game folder changes yet.
      const sized = queue.every(({ file }) => file.size !== undefined)
      const bytesTotal = queue.reduce((sum, { file }) => sum + (file.size ?? 0), 0)
      let bytesDone = 0
      for (const [done, { file, index, slot }] of queue.entries()) {
        signal?.throwIfAborted()
        const path = await this.store.checked(join(staging, `${index}.download`))
        await this.store.checked(path + '.tmp')
        staged.push({ file, path })
        if (!file.url && !file.curseforge) {
          // Only a local source produces such entries (its overrides/); copy and verify.
          const from = isLocal(source) ? source.localPath?.(file.path) : undefined
          if (!from || !file.sha256)
            throw new LauncherError('MODPACK_UPDATE_FAILED', `Brak źródła pliku ${file.path}.`)
          log.info('Modpack: copying', file.path)
          report({
            stage: 'downloading',
            message: `Kopiowanie ${file.path}`,
            currentFile: file.path,
            progress: Math.floor((done / queue.length) * 100),
            filesDone: done,
            filesTotal: queue.length
          })
          entries[slot] = record(
            file,
            await this.store.copyVerified(from, path, file.sha256, file.size)
          )
          bytesDone += file.size ?? 0
          continue
        }
        log.info('Modpack: downloading', file.path)
        const origin = file.curseforge
          ? await new CurseForgeService().resolve(file.curseforge, signal)
          : { url: file.url!, hosts: source.allowedHosts, headers: undefined }
        const digests = await downloadVerified(
          origin.url,
          origin.hosts,
          path,
          { sha256: file.sha256, sha512: file.sha512 },
          file.size,
          (_percent, bytesPerSecond, received) =>
            report({
              stage: 'downloading',
              message: `Pobieranie ${file.path}`,
              currentFile: file.path,
              progress:
                sized && bytesTotal > 0
                  ? Math.min(100, Math.floor(((bytesDone + received) / bytesTotal) * 100))
                  : Math.floor((done / queue.length) * 100),
              bytesPerSecond,
              filesDone: done,
              filesTotal: queue.length,
              bytesDone: bytesDone + received,
              bytesTotal: sized ? bytesTotal : undefined
            }),
          signal,
          origin.headers
        )
        bytesDone += file.size ?? 0
        entries[slot] = record(file, digests)
      }
      signal?.throwIfAborted()
      const managed = entries.filter((entry): entry is ManagedFile => entry !== undefined)
      // All downloads are verified before replacement/deletion starts. A journal prevents
      // partially committed files becoming untracked if the app or machine stops here.
      report({ stage: 'installing', message: `Instalowanie paczki ${manifest.version}…` })
      await this.store.write({ ...previous, files: [...known.values()], pending: managed })
      for (const { file, path } of staged) {
        const target = await this.store.target(file.path)
        await mkdir(dirname(target), { recursive: true })
        await rename(await this.store.checked(path), target)
      }
      for (const file of known.values()) {
        if (current.has(key(file))) continue
        const target = await this.store.target(file.path)
        const actual = await this.store.hash(target)
        if (preservesEdits(file) && actual !== null && actual !== file.sha256) continue
        await rm(target, { force: true })
      }
      await this.store.write({
        version: manifest.version,
        files: managed,
        name: manifest.name,
        minecraft: manifest.minecraft,
        loader: manifest.loader,
        java: manifest.java,
        optional: enabled
      })
      log.info(
        'Modpack: ready',
        manifest.version,
        'downloaded',
        staged.length,
        'preserved',
        preserved
      )
      report({
        stage: 'installing',
        progress: 100,
        message: `Paczka ${manifest.version} jest aktualna.${preserved ? ` Zachowano lokalne konfiguracje: ${preserved}.` : ''}`
      })
    } catch (error) {
      if (signal?.aborted)
        throw new LauncherError('MODPACK_CANCELLED', 'Aktualizacja paczki została anulowana.')
      if (error instanceof LauncherError) throw error
      throw new LauncherError(
        'MODPACK_UPDATE_FAILED',
        'Nie udało się zaktualizować paczki. Sprawdź połączenie, uprawnienia i miejsce na dysku; następnie spróbuj ponownie.',
        error
      )
    } finally {
      for (const { path } of staged) {
        // Only remove the individual staging files created by this operation.
        await rm(await this.store.checked(path), { force: true }).catch(() => {})
      }
    }
  }
}
