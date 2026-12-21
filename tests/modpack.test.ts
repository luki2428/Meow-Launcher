import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import { ModpackService } from '../src/main/modpack/ModpackService'
import { manifestSchema, type PackManifest } from '../src/main/modpack/manifest'
import { MinecraftService } from '../src/main/minecraft/MinecraftService'
import { createOfflineAccount } from '../src/main/services/OfflineAccount'
import type { ResolvedVersion } from '@xmcl/core'
import type { InstanceConfig } from '../src/main/shared/validation'
import { LauncherError } from '../src/main/shared/LauncherError'
import type { LauncherProgress } from '../src/shared/game'

log.transports.file.level = false
log.transports.console.level = false
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const sha512 = (text: string): string => createHash('sha512').update(text).digest('hex')
const file = (path: string, body: string): PackManifest['files'][number] => ({
  path,
  url: 'https://pack.example/' + path,
  sha256: sha(body)
})
const manifest = (version: string, files: PackManifest['files']): PackManifest => ({
  version,
  minecraft: '1.21.1',
  loader: { type: 'vanilla' },
  files
})

interface Fixture {
  directory: string
  instances: InstanceService
  config: InstanceConfig
  service: ModpackService
  game: string
  bodies: Map<string, string>
  update(next?: PackManifest, signal?: AbortSignal): Promise<void>
  downloads(): number
}

async function fixture(t: { after(callback: () => Promise<void>): void }): Promise<Fixture> {
  const directory = await mkdtemp(join(tmpdir(), 'meow-modpack-test-'))
  const originalFetch = globalThis.fetch
  t.after(async () => {
    globalThis.fetch = originalFetch
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep))
    await rm(directory, { recursive: true, force: true })
  })
  const instances = new InstanceService(directory)
  const base = await instances.load('main')
  const config = {
    ...base,
    modpack: { manifestUrl: 'https://pack.example/manifest.json', allowedHosts: ['pack.example'] }
  }
  const service = new ModpackService(instances)
  const game = instances.game('main')
  let downloads = 0
  let remote = manifest('1', [file('mods/a.jar', 'a')])
  const bodies = new Map([['mods/a.jar', 'a']])
  globalThis.fetch = async (url) => {
    const path = new URL(String(url)).pathname.slice(1)
    if (path === 'manifest.json') return Response.json(remote)
    downloads++
    const body = bodies.get(path)
    return body === undefined ? new Response('', { status: 404 }) : new Response(body)
  }
  const update = async (next = remote, signal?: AbortSignal): Promise<void> => {
    remote = next
    const checked = await service.check(config, () => {}, signal)
    assert.ok(checked)
    await service.synchronize(config, checked, () => {}, signal)
  }
  return { directory, instances, config, service, game, bodies, update, downloads: () => downloads }
}

test('installs, reuses SHA-256 verified files, repairs corruption even at the same version', async (t) => {
  const f = await fixture(t)
  await f.update()
  assert.equal(await f.service.installedVersion(), '1')
  assert.equal(await readFile(join(f.game, 'mods/a.jar'), 'utf8'), 'a')
  await f.update()
  assert.equal(f.downloads(), 1)
  await writeFile(join(f.game, 'mods/a.jar'), 'corrupt')
  await f.update()
  assert.equal(f.downloads(), 2)
  assert.equal(await readFile(join(f.game, 'mods/a.jar'), 'utf8'), 'a')
})

test('CurseForge installation verifies SHA-256, reuses files and confines CDN credentials', async (t) => {
  const f = await fixture(t)
  const oldKey = process.env.CURSEFORGE_API_KEY
  process.env.CURSEFORGE_API_KEY = 'test-key'
  t.after(() => {
    if (oldKey === undefined) delete process.env.CURSEFORGE_API_KEY
    else process.env.CURSEFORGE_API_KEY = oldKey
  })
  const remote = manifest('cf-1', [
    { path: 'mods/cf.jar', sha256: sha('mod'), curseforge: { projectId: 12, fileId: 34 } }
  ])
  let calls = 0
  let corrupt = false
  let redirect = false
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input))
    if (url.hostname === 'pack.example') {
      assert.equal(new Headers(options?.headers).has('x-api-key'), false)
      return Response.json(remote)
    }
    calls++
    assert.equal(new Headers(options?.headers).get('x-api-key'), 'test-key')
    if (url.pathname === '/v1/mods/12')
      return Response.json({ data: { id: 12, gameId: 432, allowModDistribution: true } })
    if (url.pathname === '/v1/mods/12/files/34')
      return Response.json({
        data: {
          id: 34,
          modId: 12,
          gameId: 432,
          isAvailable: true,
          downloadUrl: 'https://edge.forgecdn.net/files/mod.jar'
        }
      })
    assert.equal(url.hostname, 'edge.forgecdn.net')
    if (redirect)
      return new Response(null, {
        status: 302,
        headers: { location: 'https://pack.example/stolen-key' }
      })
    return new Response(corrupt ? 'bad' : 'mod')
  }
  await f.update(remote)
  assert.equal(await readFile(join(f.game, 'mods/cf.jar'), 'utf8'), 'mod')
  assert.equal(calls, 3)
  await f.update(remote)
  assert.equal(calls, 3)
  await writeFile(join(f.game, 'mods/cf.jar'), 'local')
  corrupt = true
  await assert.rejects(f.update(remote), { code: 'CHECKSUM_MISMATCH' })
  assert.equal(await readFile(join(f.game, 'mods/cf.jar'), 'utf8'), 'local')
  redirect = true
  await assert.rejects(f.update(remote), { code: 'INVALID_URL' })
})

test('updates changed files and removes only previously managed obsolete files', async (t) => {
  const f = await fixture(t)
  await f.update()
  await writeFile(join(f.game, 'mods/user.jar'), 'user')
  await mkdir(join(f.game, 'saves'))
  await writeFile(join(f.game, 'saves/world'), 'world')
  await writeFile(join(f.game, 'options.txt'), 'options')
  f.bodies.set('mods/b.jar', 'b')
  await f.update(manifest('2', [file('mods/b.jar', 'b')]))
  await assert.rejects(readFile(join(f.game, 'mods/a.jar')), { code: 'ENOENT' })
  assert.equal(await readFile(join(f.game, 'mods/b.jar'), 'utf8'), 'b')
  assert.equal(await readFile(join(f.game, 'mods/user.jar'), 'utf8'), 'user')
  assert.equal(await readFile(join(f.game, 'saves/world'), 'utf8'), 'world')
  assert.equal(await readFile(join(f.game, 'options.txt'), 'utf8'), 'options')
  assert.equal(await f.service.installedVersion(), '2')
})

test('failed download leaves installed files and version intact, retry succeeds', async (t) => {
  const f = await fixture(t)
  await f.update()
  f.bodies.set('mods/a.jar', 'new-a')
  f.bodies.set('mods/b.jar', 'bad')
  const next = manifest('2', [file('mods/a.jar', 'new-a'), file('mods/b.jar', 'b')])
  await assert.rejects(f.update(next), { code: 'CHECKSUM_MISMATCH' })
  assert.equal(await f.service.installedVersion(), '1')
  assert.equal(await readFile(join(f.game, 'mods/a.jar'), 'utf8'), 'a')
  f.bodies.set('mods/b.jar', 'b')
  await f.update(next)
  assert.equal(await f.service.installedVersion(), '2')
  assert.equal(await readFile(join(f.game, 'mods/a.jar'), 'utf8'), 'new-a')
})

test('preserves modified configs, updates unchanged defaults, replaces configs it never installed', async (t) => {
  const f = await fixture(t)
  f.bodies.set('config/default.json', 'original')
  await f.update(manifest('1', [file('config/default.json', 'original')]))
  f.bodies.set('config/default.json', 'updated')
  await f.update(manifest('2', [file('config/default.json', 'updated')]))
  assert.equal(await readFile(join(f.game, 'config/default.json'), 'utf8'), 'updated')
  await writeFile(join(f.game, 'config/default.json'), 'custom')
  await writeFile(join(f.game, 'config/preexisting.json'), 'written by the mod')
  f.bodies.set('config/default.json', 'third')
  f.bodies.set('config/preexisting.json', 'remote')
  await f.update(
    manifest('3', [file('config/default.json', 'third'), file('config/preexisting.json', 'remote')])
  )
  assert.equal(await readFile(join(f.game, 'config/default.json'), 'utf8'), 'custom')
  assert.equal(await readFile(join(f.game, 'config/preexisting.json'), 'utf8'), 'remote')
  await f.update(manifest('4', []))
  assert.equal(await readFile(join(f.game, 'config/default.json'), 'utf8'), 'custom')
  await assert.rejects(readFile(join(f.game, 'config/preexisting.json')), { code: 'ENOENT' })
})

test('an installed pack picks up configs the player already had when an update shipped them', async (t) => {
  const f = await fixture(t)
  // Version 1 ships no config; the game creates the defaults on first start.
  await f.update(manifest('1', [file('mods/a.jar', 'a')]))
  await mkdir(join(f.game, 'config'), { recursive: true })
  await writeFile(join(f.game, 'config/menus.txt'), 'default')
  f.bodies.set('config/menus.txt', 'pack menu')
  const second = manifest('2', [file('mods/a.jar', 'a'), file('config/menus.txt', 'pack menu')])
  await f.update(second)
  assert.equal(await readFile(join(f.game, 'config/menus.txt'), 'utf8'), 'pack menu')
  // From now on it is a managed file: a later edit is the player's and stays.
  await writeFile(join(f.game, 'config/menus.txt'), 'player menu')
  await f.update(second)
  assert.equal(await readFile(join(f.game, 'config/menus.txt'), 'utf8'), 'player menu')
  const inspection = await f.service.inspect(f.config.modpack!)
  assert.equal(inspection.upToDate, true)
  assert.equal(inspection.files, 0)
})

test('overwrite restores the pack version of a config on every check; other configs keep edits', async (t) => {
  const f = await fixture(t)
  const forced = (path: string, body: string): PackManifest['files'][number] => ({
    ...file(path, body),
    overwrite: true
  })
  f.bodies.set('config/forced.toml', 'pack')
  f.bodies.set('config/kept.toml', 'pack')
  const files = [forced('config/forced.toml', 'pack'), file('config/kept.toml', 'pack')]
  await f.update(manifest('1', files))
  // Same version: a mod rewriting its config on start, a player editing another one.
  await writeFile(join(f.game, 'config/forced.toml'), 'rewritten by the mod')
  await writeFile(join(f.game, 'config/kept.toml'), 'player edit')
  await f.update(manifest('1', files))
  assert.equal(await readFile(join(f.game, 'config/forced.toml'), 'utf8'), 'pack')
  assert.equal(await readFile(join(f.game, 'config/kept.toml'), 'utf8'), 'player edit')
  // A file the player had before the pack claimed the path is replaced as well.
  await mkdir(join(f.game, 'kubejs'), { recursive: true })
  await writeFile(join(f.game, 'kubejs/startup.js'), 'local')
  f.bodies.set('kubejs/startup.js', 'pack script')
  await f.update(manifest('2', [...files, forced('kubejs/startup.js', 'pack script')]))
  assert.equal(await readFile(join(f.game, 'kubejs/startup.js'), 'utf8'), 'pack script')
})

test('rejects traversal, user data paths, Windows aliases, duplicates and file/directory conflicts', () => {
  for (const path of [
    '../evil',
    'mods/../../evil',
    'mods\\evil',
    'mods/a:ads',
    'mods/NUL.jar',
    'mods/x./a',
    'mods//a',
    'mods/./a',
    'saves/a',
    'resourcepacks/a',
    'shaderpacks/a',
    'screenshots/a',
    'options.txt',
    'versions/a'
  ]) {
    assert.equal(manifestSchema.safeParse(manifest('1', [file(path, 'a')])).success, false, path)
  }
  for (const paths of [
    ['mods/a.jar', 'mods/A.jar'],
    ['config/a', 'config/a/b']
  ]) {
    assert.equal(
      manifestSchema.safeParse(
        manifest(
          '1',
          paths.map((path) => file(path, 'a'))
        )
      ).success,
      false
    )
  }
})

test('rejects untrusted download URLs and redirects; network failure prevents launch readiness', async (t) => {
  const f = await fixture(t)
  await assert.rejects(
    f.update(manifest('2', [{ ...file('mods/a.jar', 'a'), url: 'https://evil.example/a' }])),
    { code: 'MODPACK_MANIFEST_FAILED' }
  )
  assert.equal(f.downloads(), 0)
  globalThis.fetch = async () =>
    new Response('', { status: 302, headers: { location: 'http://pack.example/manifest.json' } })
  await assert.rejects(
    f.service.check(f.config, () => {}),
    { code: 'MODPACK_MANIFEST_FAILED' }
  )
  globalThis.fetch = async () => {
    throw new Error('offline')
  }
  await assert.rejects(
    f.service.check(f.config, () => {}),
    { code: 'MODPACK_MANIFEST_FAILED' }
  )
  assert.equal(await f.service.installedVersion(), null)
})

test('refuses directory junctions instead of writing outside the game', async (t) => {
  const f = await fixture(t)
  const outside = join(f.directory, 'outside')
  await mkdir(outside)
  await symlink(outside, join(f.game, 'mods'), 'junction')
  await assert.rejects(f.update(), { code: 'INVALID_PATH' })
  await assert.rejects(readFile(join(outside, 'a.jar')), { code: 'ENOENT' })
})

test('recovers ownership after interrupted commit when the remote manifest changes', async (t) => {
  const f = await fixture(t)
  await f.update()
  await f.service.store.write({
    version: '1',
    files: [{ path: 'mods/a.jar', sha256: sha('a') }],
    pending: [{ path: 'mods/interrupted.jar', sha256: sha('partial') }]
  })
  await writeFile(join(f.game, 'mods/interrupted.jar'), 'partial')
  assert.equal(await f.service.installedVersion(), null)
  await f.update(manifest('3', []))
  await assert.rejects(readFile(join(f.game, 'mods/interrupted.jar')), { code: 'ENOENT' })
  await assert.rejects(readFile(join(f.game, 'mods/a.jar')), { code: 'ENOENT' })
  assert.equal(await f.service.installedVersion(), '3')
})

test('failed final state write leaves a recoverable journal instead of claiming success', async (t) => {
  const f = await fixture(t)
  await f.update()
  const write = f.service.store.write.bind(f.service.store)
  f.service.store.write = async (state) => {
    if (!state.pending) throw new Error('disk full')
    await write(state)
  }
  f.bodies.set('mods/b.jar', 'b')
  await assert.rejects(f.update(manifest('2', [file('mods/b.jar', 'b')])), {
    code: 'MODPACK_UPDATE_FAILED'
  })
  assert.equal(await f.service.installedVersion(), null)
  assert.equal(await readFile(join(f.game, 'mods/b.jar'), 'utf8'), 'b')
  f.service.store.write = write
  await f.update(manifest('3', []))
  assert.equal(await f.service.installedVersion(), '3')
  await assert.rejects(readFile(join(f.game, 'mods/b.jar')), { code: 'ENOENT' })
})

test('cancelling download keeps the old version and removes temporary data', async (t) => {
  const f = await fixture(t)
  await f.update()
  const controller = new AbortController()
  globalThis.fetch = async () => {
    controller.abort()
    return new Response('new')
  }
  await assert.rejects(
    f.service.synchronize(
      f.config,
      manifest('2', [file('mods/a.jar', 'new')]),
      () => {},
      controller.signal
    ),
    { code: 'MODPACK_CANCELLED' }
  )
  assert.equal(await readFile(join(f.game, 'mods/a.jar'), 'utf8'), 'a')
  assert.equal(await f.service.installedVersion(), '1')
  await assert.rejects(readFile(join(f.instances.root('main'), 'modpack-staging/0.download.tmp')), {
    code: 'ENOENT'
  })
})

test('launch updates the pack before Java/game and uses manifest versions; failure blocks launch', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.instances.root('main'), 'instance.json'), JSON.stringify(f.config))
  const account = createOfflineAccount('Steve')
  let launched = 0
  const calls: string[] = []
  const service = new MinecraftService(
    f.instances,
    {
      getValidMinecraftSession: async () => ({ account, accessToken: '0' })
    },
    {
      ensureRuntime: async (config) => {
        calls.push('java')
        assert.equal(config.minecraft, '1.21.2')
        assert.equal(await f.service.installedVersion(), '2')
        return 'java.exe'
      }
    },
    {
      ensureMinecraftInstalled: async () => ({}) as ResolvedVersion,
      ensureLoaderInstalled: async () => '1.21.2'
    },
    {
      launch: async () => {
        launched++
      }
    },
    { running: false },
    {
      check: async () => ({ ...manifest('2', [file('mods/a.jar', 'a')]), minecraft: '1.21.2' }),
      synchronize: async (...args) => {
        calls.push('modpack')
        await f.service.synchronize(...args)
      }
    }
  )
  const options = { accountId: account.id, instanceId: 'main', minMemoryMb: 512, maxMemoryMb: 1024 }
  await service.launch(options)
  assert.deepEqual(calls, ['modpack', 'java'])
  assert.equal(launched, 1)
  await writeFile(join(f.game, 'mods/a.jar'), 'bad')
  f.bodies.set('mods/a.jar', 'wrong')
  await assert.rejects(service.launch(options), { code: 'CHECKSUM_MISMATCH' })
  assert.equal(launched, 1)
  assert.equal(service.getState().state, 'error')
})

test('manifest needs a digest per file and only known, unique optional groups', () => {
  const base = { version: '1', minecraft: '1.21.1', loader: { type: 'vanilla' } }
  const url = 'https://pack.example/a.jar'
  for (const invalid of [
    { ...base, files: [{ path: 'mods/a.jar', url }] },
    { ...base, files: [{ path: 'mods/a.jar', url, sha512: 'ab' }] },
    { ...base, files: [{ path: 'mods/a.jar', url, sha256: sha('a'), optional: 'ghost' }] },
    {
      ...base,
      optional: [
        { id: 'x', name: 'X' },
        { id: 'x', name: 'Y' }
      ],
      files: []
    },
    { ...base, optional: [{ id: 'Bad Id', name: 'X' }], files: [] }
  ])
    assert.equal(manifestSchema.safeParse(invalid).success, false)
  const parsed = manifestSchema.parse({
    ...base,
    optional: [{ id: 'x', name: 'X' }],
    files: [{ path: 'mods/a.jar', url, sha512: sha512('a').toUpperCase(), optional: 'x' }]
  })
  assert.equal(parsed.optional?.[0].default, false)
  assert.equal(parsed.files[0].sha512, sha512('a'))
})

test('sha512-only files install, are recorded with both digests and reverified', async (t) => {
  const f = await fixture(t)
  f.bodies.set('mods/m.jar', 'modrinth')
  const remote = manifest('1', [
    { path: 'mods/m.jar', url: 'https://pack.example/mods/m.jar', sha512: sha512('modrinth') }
  ])
  await f.service.synchronize(f.config, remote, () => {})
  assert.equal(await readFile(join(f.game, 'mods/m.jar'), 'utf8'), 'modrinth')
  const state = await f.service.store.read()
  assert.deepEqual(state.files, [
    { path: 'mods/m.jar', sha256: sha('modrinth'), sha512: sha512('modrinth') }
  ])
  await f.service.synchronize(f.config, remote, () => {})
  assert.equal(f.downloads(), 1)
  await writeFile(join(f.game, 'mods/m.jar'), 'local')
  f.bodies.set('mods/m.jar', 'tampered')
  await assert.rejects(
    f.service.synchronize(f.config, remote, () => {}),
    {
      code: 'CHECKSUM_MISMATCH'
    }
  )
  assert.equal(await readFile(join(f.game, 'mods/m.jar'), 'utf8'), 'local')
})

test('download progress reports whole-pack counters', async (t) => {
  const f = await fixture(t)
  f.bodies.set('mods/b.jar', 'bbbb')
  const reports: LauncherProgress[] = []
  await f.service.synchronize(
    f.config,
    manifest('1', [
      { ...file('mods/a.jar', 'a'), size: 1 },
      { ...file('mods/b.jar', 'bbbb'), size: 4 }
    ]),
    (progress) => reports.push(progress)
  )
  const downloads = reports.filter((report) => report.stage === 'downloading')
  assert.equal(downloads.at(-1)?.bytesTotal, 5)
  assert.equal(downloads.at(-1)?.bytesDone, 5)
  assert.equal(downloads.at(-1)?.filesTotal, 2)
  assert.equal(downloads.at(-1)?.progress, 100)
})

test('optional groups follow user choices, are removed when switched off and drive the check', async (t) => {
  const f = await fixture(t)
  const choices: Record<string, boolean> = {}
  const service = new ModpackService(f.instances, () => choices)
  f.bodies.set('mods/shader.jar', 'shader')
  f.bodies.set('mods/map.jar', 'map')
  const remote: PackManifest = {
    ...manifest('1', [
      file('mods/a.jar', 'a'),
      { ...file('mods/shader.jar', 'shader'), size: 6, optional: 'shaders' },
      { ...file('mods/map.jar', 'map'), size: 3, optional: 'minimap' }
    ]),
    name: 'Meow Pack',
    optional: [
      { id: 'shaders', name: 'Shadery', description: '', default: false },
      { id: 'minimap', name: 'Minimapa', description: '', default: true }
    ]
  }
  const base = globalThis.fetch
  globalThis.fetch = async (url, init) =>
    new URL(String(url)).pathname === '/manifest.json' ? Response.json(remote) : base(url, init)
  const source = f.config.modpack!

  const before = await service.inspect(source)
  assert.equal(before.upToDate, false)
  assert.equal(before.installed, null)
  assert.equal(before.files, 2)
  assert.equal(before.bytes, 3)
  assert.equal(before.info.modCount, 2)
  assert.deepEqual(
    before.optional.map((group) => [group.id, group.enabled, group.size]),
    [
      ['shaders', false, 6],
      ['minimap', true, 3]
    ]
  )
  assert.equal(f.downloads(), 0)

  await service.synchronize(f.config, remote, () => {})
  assert.equal(await readFile(join(f.game, 'mods/map.jar'), 'utf8'), 'map')
  await assert.rejects(readFile(join(f.game, 'mods/shader.jar')), { code: 'ENOENT' })
  assert.equal((await service.inspect(source)).upToDate, true)

  choices.shaders = true
  choices.minimap = false
  const toggled = await service.inspect(source)
  assert.equal(toggled.upToDate, false)
  assert.equal(toggled.files, 1)
  await service.synchronize(f.config, remote, () => {})
  assert.equal(await readFile(join(f.game, 'mods/shader.jar'), 'utf8'), 'shader')
  await assert.rejects(readFile(join(f.game, 'mods/map.jar')), { code: 'ENOENT' })
  assert.equal((await service.inspect(source)).upToDate, true)

  const saved = await service.saved()
  assert.equal(saved?.info.name, 'Meow Pack')
  assert.equal(saved?.info.version, '1')
  assert.equal(saved?.info.modCount, 2)
})

test('offline play starts the installed pack without contacting the pack source', async (t) => {
  const f = await fixture(t)
  await f.update({
    ...manifest('5', [file('mods/a.jar', 'a')]),
    minecraft: '1.21.4',
    loader: { type: 'fabric', version: '0.16.10' }
  })
  const account = createOfflineAccount('Steve')
  const options = { accountId: account.id, instanceId: 'main', minMemoryMb: 512, maxMemoryMb: 1024 }
  const runtimes: string[] = []
  const build = (
    modpack: ConstructorParameters<typeof MinecraftService>[6],
    packSource?: () => Promise<NonNullable<InstanceConfig['modpack']> | null>
  ): MinecraftService =>
    new MinecraftService(
      f.instances,
      { getValidMinecraftSession: async () => ({ account, accessToken: '0' }) },
      {
        ensureRuntime: async (config) => {
          runtimes.push(`${config.minecraft}/${config.loader.type}`)
          return 'java.exe'
        }
      },
      {
        ensureMinecraftInstalled: async () => ({}) as ResolvedVersion,
        ensureLoaderInstalled: async () => 'version'
      },
      { launch: async () => {} },
      { running: false },
      modpack,
      undefined,
      undefined,
      { packSource }
    )
  const offline = build({
    check: async () => assert.fail('offline play must not fetch the manifest'),
    synchronize: async () => assert.fail('offline play must not synchronise'),
    saved: () => f.service.saved()
  })
  await offline.launch({ ...options, offlinePack: true })
  assert.deepEqual(runtimes, ['1.21.4/fabric'])

  const missing = build({
    check: async () => null,
    synchronize: async () => {},
    saved: async () => null
  })
  await assert.rejects(missing.launch({ ...options, offlinePack: true }), {
    code: 'PACK_OFFLINE_UNAVAILABLE'
  })

  // instance.json names no pack, so the remote source is used.
  let checked: unknown
  const remote = build(
    {
      check: async (config) => {
        checked = config.modpack
        return null
      },
      synchronize: async () => {}
    },
    async () => f.config.modpack!
  )
  await remote.launch(options)
  assert.deepEqual(checked, f.config.modpack)

  const unreachable = build({ check: async () => null, synchronize: async () => {} }, async () => {
    throw new LauncherError('PACK_SOURCE_UNAVAILABLE', 'Brak konfiguracji.')
  })
  await assert.rejects(unreachable.launch(options), { code: 'PACK_SOURCE_UNAVAILABLE' })
  assert.equal(unreachable.getState().state, 'error')
})
