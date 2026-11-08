import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import { UserModsService } from '../src/main/modpack/UserModsService'
import { ModpackStore } from '../src/main/modpack/ModpackStore'
import { modIds } from '../src/main/modpack/ModMetadata'
import { SettingsService } from '../src/main/services/SettingsService'
import { MinecraftService } from '../src/main/minecraft/MinecraftService'
import { createOfflineAccount } from '../src/main/services/OfflineAccount'
import { LauncherError } from '../src/main/shared/LauncherError'
import type { ResolvedVersion } from '@xmcl/core'

// Minimal uncompressed ZIP fixture with a valid CRC, local header and central directory.
function jar(metadata = '{"id":"extra"}', name = 'fabric.mod.json'): Buffer {
  const body = Buffer.from(metadata)
  const filename = Buffer.from(name)
  let crc = 0xffffffff
  for (const byte of body) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  crc = (crc ^ 0xffffffff) >>> 0
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(body.length, 22)
  local.writeUInt16LE(filename.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(body.length, 20)
  central.writeUInt32LE(body.length, 24)
  central.writeUInt16LE(filename.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + filename.length, 12)
  end.writeUInt32LE(local.length + filename.length + body.length, 16)
  return Buffer.concat([local, filename, body, central, filename, end])
}

interface Fixture {
  root: string
  instances: InstanceService
  service: UserModsService
  source: string
  mods: string
  store: ModpackStore
  sync(enabled?: boolean, signal?: AbortSignal): Promise<void>
}

async function fixture(t: { after(callback: () => Promise<void>): void }): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'meow-user-mods-'))
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep))
    await rm(root, { recursive: true, force: true })
  })
  const instances = new InstanceService(root)
  await instances.load('main')
  const service = new UserModsService(instances)
  const source = await service.directory()
  const mods = join(instances.game('main'), 'mods')
  await mkdir(mods)
  const store = new ModpackStore(instances)
  const sync = (enabled = true, signal?: AbortSignal): Promise<void> =>
    service.synchronize(enabled, () => {}, signal)
  return { root, instances, service, source, mods, store, sync }
}

test('copies, updates, disables, re-enables and removes user mods without deleting originals or unrelated files', async (t) => {
  const f = await fixture(t)
  const original = jar()
  await writeFile(join(f.source, 'extra.jar'), original)
  await writeFile(join(f.mods, 'unmanaged.txt'), 'keep')
  await f.sync()
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), original)
  await f.sync()
  const updated = jar('{"id":"extra","version":"2"}')
  await writeFile(join(f.source, 'extra.jar'), updated)
  await f.sync()
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), updated)
  await f.sync(false)
  await assert.rejects(readFile(join(f.mods, 'extra.jar')), { code: 'ENOENT' })
  assert.deepEqual(await readFile(join(f.source, 'extra.jar')), updated)
  await f.sync()
  await rm(join(f.source, 'extra.jar'))
  await f.sync()
  await assert.rejects(readFile(join(f.mods, 'extra.jar')), { code: 'ENOENT' })
  assert.equal(await readFile(join(f.mods, 'unmanaged.txt'), 'utf8'), 'keep')
})

test('checks filename conflicts before removing any existing copies', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.source, 'extra.jar'), jar())
  await f.sync()
  await writeFile(join(f.source, 'official.jar'), jar('{"id":"official"}'))
  await f.store.write({
    version: '1',
    files: [{ path: 'mods/official.jar', sha256: 'a'.repeat(64) }]
  })
  await assert.rejects(f.sync(), { code: 'USER_MOD_CONFLICT' })
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), jar())
})

test('detects duplicate Fabric IDs across official and user mods regardless of filename', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.mods, 'official.jar'), jar())
  await writeFile(join(f.source, 'renamed.jar'), jar())
  await assert.rejects(f.sync(), { code: 'USER_MOD_CONFLICT' })
  await assert.rejects(readFile(join(f.mods, 'renamed.jar')), { code: 'ENOENT' })
})

test('detects duplicate user IDs and reads Forge/NeoForge mods without treating dependencies as provided IDs', async (t) => {
  const f = await fixture(t)
  const toml = '[[mods]]\nmodId = "extra"\n[[dependencies.extra]]\nmodId = "minecraft"\n'
  await writeFile(join(f.source, 'one.jar'), jar(toml, 'META-INF/neoforge.mods.toml'))
  assert.deepEqual(await modIds(join(f.source, 'one.jar')), ['extra'])
  await writeFile(join(f.source, 'two.jar'), jar(toml, 'META-INF/mods.toml'))
  await assert.rejects(f.sync(), { code: 'USER_MOD_CONFLICT' })
})

test('preserves an official file that takes ownership of a previous user mod path', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.source, 'extra.jar'), jar())
  await f.sync()
  const official = jar('{"id":"extra","version":"official"}')
  await writeFile(join(f.mods, 'extra.jar'), official)
  await f.store.write({
    version: '2',
    files: [{ path: 'mods/extra.jar', sha256: createHash('sha256').update(official).digest('hex') }]
  })
  await f.sync(false)
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), official)
  await assert.rejects(f.sync(), { code: 'USER_MOD_CONFLICT' })
})

test('preserves manually edited copies and explains why disabling cannot remove them', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.source, 'extra.jar'), jar())
  await f.sync()
  await writeFile(join(f.mods, 'extra.jar'), 'manual edit')
  await assert.rejects(f.sync(false), { code: 'USER_MOD_COPY_CHANGED' })
  assert.equal(await readFile(join(f.mods, 'extra.jar'), 'utf8'), 'manual edit')
})

test('recovers journal entries for an interrupted install and refuses malformed registries', async (t) => {
  const f = await fixture(t)
  const body = jar()
  const state = [{ name: 'extra.jar', sha256: createHash('sha256').update(body).digest('hex') }]
  const path = join(f.instances.root('main'), 'user-mods-state.json')
  await writeFile(path, JSON.stringify(state))
  await writeFile(join(f.source, 'extra.jar'), body)
  await f.sync()
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), body)
  await writeFile(path, '[{"name":"../escape.jar","sha256":"invalid"}]')
  await assert.rejects(f.sync(false), { code: 'USER_MOD_STATE_INVALID' })
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), body)
})

test('rejects invalid JARs and vanilla additions while allowing disabled addons', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.source, 'broken.jar'), 'not a zip')
  await assert.rejects(f.sync(), { code: 'USER_MOD_SYNC_FAILED' })
  await assert.rejects(
    f.service.synchronize(true, () => {}, undefined, false),
    { code: 'USER_MOD_LOADER_REQUIRED' }
  )
  await f.service.synchronize(false, () => {}, undefined, false)
})

test('cancellation preserves active copies and original addons', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.source, 'extra.jar'), jar())
  await f.sync()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(f.sync(false, controller.signal), { name: 'AbortError' })
  assert.deepEqual(await readFile(join(f.mods, 'extra.jar')), jar())
})

test('rejects linked user mod directories before reading or writing outside the instance', async (t) => {
  const f = await fixture(t)
  await rm(f.source, { recursive: true })
  const outside = join(f.root, 'outside')
  await mkdir(outside)
  await symlink(outside, f.source, 'junction')
  await assert.rejects(f.sync(), { code: 'INVALID_PATH' })
})

test('persists addon preferences and migrates old settings with addons enabled', async (t) => {
  const f = await fixture(t)
  const settings = new SettingsService(f.root)
  assert.equal(settings.getSettings().userModsEnabled, true)
  const { ram, installationDirectory, windowWidth, windowHeight, fullscreen } =
    settings.getSettings()
  assert.equal(
    settings.savePreferences({
      ram,
      installationDirectory,
      windowWidth,
      windowHeight,
      fullscreen,
      userModsEnabled: false
    }).ok,
    true
  )
  assert.equal(new SettingsService(f.root).getSettings().userModsEnabled, false)
  await writeFile(join(f.root, 'settings.json'), JSON.stringify({ ram }))
  assert.equal(new SettingsService(f.root).getSettings().userModsEnabled, true)
})

test('launch synchronizes addons before starting the process and prevents launch on conflict', async (t) => {
  const f = await fixture(t)
  const account = createOfflineAccount('Steve')
  const calls: string[] = []
  let enabled = false
  let conflict = false
  const service = new MinecraftService(
    f.instances,
    { getValidMinecraftSession: async () => ({ account, accessToken: '0' }) },
    { ensureRuntime: async () => 'java.exe' },
    {
      ensureMinecraftInstalled: async () => ({}) as ResolvedVersion,
      ensureLoaderInstalled: async () => '1.21.1'
    },
    {
      launch: async () => {
        calls.push('launch')
      }
    },
    { running: false },
    undefined,
    {
      directory: () => f.service.directory(),
      synchronize: async (value, _report, signal, supportsMods) => {
        assert.equal(value, enabled)
        assert.equal(supportsMods, false)
        assert.equal(signal?.aborted, false)
        calls.push('addons')
        if (conflict) throw new LauncherError('USER_MOD_CONFLICT', 'Conflict')
      }
    },
    () => enabled
  )
  const options = { instanceId: 'main', accountId: account.id, minMemoryMb: 512, maxMemoryMb: 1024 }
  await service.launch(options)
  assert.deepEqual(calls, ['addons', 'launch'])
  calls.length = 0
  enabled = true
  conflict = true
  await assert.rejects(service.launch(options), { code: 'USER_MOD_CONFLICT' })
  assert.deepEqual(calls, ['addons'])
  assert.equal(service.getState().state, 'error')
})
