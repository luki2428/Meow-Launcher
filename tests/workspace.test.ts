import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import { manifestSchema } from '../src/main/modpack/manifest'
import { licenseNeedsCheck, modDependencies, modInfo } from '../src/main/modpack/ModMetadata'
import { ModpackService } from '../src/main/modpack/ModpackService'
import {
  ModrinthService,
  type ModrinthProject,
  type ModrinthVersion
} from '../src/main/modpack/ModrinthService'
import { PackStudioService } from '../src/main/modpack/PackStudioService'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { SettingsService } from '../src/main/services/SettingsService'
import { DEFAULT_DEVELOPER_PACK } from '../src/shared/developer'
import { neoForgeJar } from './helpers/zip'

log.transports.file.level = false
log.transports.console.level = false

const sha512 = (body: Buffer | string): string => createHash('sha512').update(body).digest('hex')

function temporary(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-workspace-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}

function workspaceFixture(t: { after: (callback: () => void) => void }): {
  settings: SettingsService
  developer: DeveloperPackService
  overrides: string
  put(path: string, content: string | Buffer): void
} {
  const settings = new SettingsService(temporary(t))
  const developer = new DeveloperPackService(settings)
  developer.generate(DEFAULT_DEVELOPER_PACK)
  settings.setDeveloperMode(true)
  const overrides = developer.workspace.overridesDirectory
  const put = (path: string, content: string | Buffer): void => {
    mkdirSync(dirname(join(overrides, path)), { recursive: true })
    writeFileSync(join(overrides, path), content)
  }
  return { settings, developer, overrides, put }
}

/** No test here may reach the network. */
function offline(t: { after: (callback: () => void) => void }): void {
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('network is not allowed in this test')
  }
  t.after(() => {
    globalThis.fetch = original
  })
}

test('overrides follow the pack repository rules and the test game installs them with overwrite.txt', async (t) => {
  offline(t)
  const { settings, developer, overrides, put } = workspaceFixture(t)
  put('README.md', 'skipped like in the repository')
  put('config/.gitkeep', '')
  put('config/a.toml', 'a=1')
  put('kubejs/server_scripts/recipes.js', 'ServerEvents.recipes(() => {})')
  put('mods/legacy.jar', neoForgeJar({ id: 'legacy', license: 'All Rights Reserved' }))
  const workspace = developer.workspace
  const scan = await workspace.scan()
  assert.deepEqual(
    scan.files.map((file) => file.path),
    ['config/a.toml', 'kubejs/server_scripts/recipes.js', 'mods/legacy.jar']
  )
  assert.deepEqual(scan.problems, [])

  put('saves/world/level.dat', 'player data')
  put('config/zółw#1.toml', 'x')
  const broken = await workspace.scan()
  assert.equal(broken.problems.length, 2)
  assert.ok(broken.problems.some((problem) => problem.startsWith('overrides/saves')))
  await assert.rejects(workspace.installFiles(), { code: 'LOCAL_PACK_INVALID' })
  rmSync(join(overrides, 'saves'), { recursive: true })
  rmSync(join(overrides, 'config', 'zółw#1.toml'))

  writeFileSync(workspace.overwriteFile, '# always like the pack\nconfig/*.toml\n')
  const files = await workspace.installFiles()
  assert.deepEqual(
    files.map((file) => [file.path, file.overwrite ?? false]),
    [
      ['config/a.toml', true],
      ['kubejs/server_scripts/recipes.js', false],
      ['mods/legacy.jar', false]
    ]
  )

  const instances = new InstanceService(
    () => settings.getSettings().installationDirectory,
    developer
  )
  const service = new ModpackService(instances)
  const source = developer.source()
  const sync = async (): Promise<void> => {
    const manifest = await service.check({ modpack: source }, () => {})
    assert.ok(manifest)
    await service.synchronize({ modpack: source }, manifest, () => {})
  }
  await sync()
  const game = instances.game('main')
  assert.ok(game.includes(join('instances', 'developer')))
  assert.equal(readFileSync(join(game, 'config', 'a.toml'), 'utf8'), 'a=1')
  assert.ok(existsSync(join(game, 'mods', 'legacy.jar')))
  assert.ok(!existsSync(join(game, 'README.md')))

  // In the test game the workspace wins, overwrite.txt or not: a config a mod rewrote at startup
  // must not hide the next edit of the pack (players keep their edits as before).
  writeFileSync(join(game, 'config', 'a.toml'), 'a=2')
  writeFileSync(join(game, 'kubejs', 'server_scripts', 'recipes.js'), '// edited in game')
  await sync()
  assert.equal(readFileSync(join(game, 'config', 'a.toml'), 'utf8'), 'a=1')
  assert.equal(
    readFileSync(join(game, 'kubejs', 'server_scripts', 'recipes.js'), 'utf8'),
    'ServerEvents.recipes(() => {})'
  )

  // A JAR removed from overrides/ leaves the test game too.
  rmSync(join(overrides, 'mods', 'legacy.jar'))
  await sync()
  assert.ok(!existsSync(join(game, 'mods', 'legacy.jar')))
  assert.equal((await service.inspect(source)).upToDate, true)

  // One path cannot come from both the manifest and overrides/.
  const manifest = developer.read()
  developer.write({
    ...manifest,
    files: [
      {
        path: 'config/a.toml',
        url: 'https://cdn.modrinth.com/data/AAAAAAAA/versions/BBBBBBBB/a.toml',
        sha512: sha512('a=1')
      }
    ]
  })
  await assert.rejects(
    service.check({ modpack: source }, () => {}),
    {
      code: 'LOCAL_PACK_INVALID'
    }
  )
})

test('a remote manifest can never name a local file', async (t) => {
  const entry = { path: 'config/a.toml', sha256: 'a'.repeat(64) }
  const manifest = {
    version: '1.0.0',
    minecraft: '1.21.1',
    loader: { type: 'neoforge', version: '21.1.172' },
    files: [entry]
  }
  assert.equal(manifestSchema.safeParse(manifest).success, false)

  const settings = new SettingsService(temporary(t))
  const service = new ModpackService(
    new InstanceService(() => settings.getSettings().installationDirectory)
  )
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async () => new Response(JSON.stringify(manifest))
  await assert.rejects(
    service.fetchManifest({
      manifestUrl: 'https://github.com/example/pack/manifest.json',
      allowedHosts: ['github.com']
    }),
    { code: 'MODPACK_MANIFEST_FAILED' }
  )
})

/** Modrinth knowing a few files by SHA-512, one of them a server-only mod. */
function hashModrinth(
  known: { project: ModrinthProject; version: ModrinthVersion }[]
): Pick<
  ModrinthService,
  'search' | 'project' | 'projects' | 'versions' | 'version' | 'versionsById' | 'versionsByHash'
> {
  const unused = async (): Promise<never> => {
    throw new Error('not used by this test')
  }
  return {
    search: unused,
    project: unused,
    versions: unused,
    version: unused,
    versionsById: unused,
    projects: async (ids) =>
      known.filter((entry) => ids.includes(entry.project.id)).map((entry) => entry.project),
    versionsByHash: async (hashes) => {
      const result = new Map<string, ModrinthVersion>()
      for (const { version } of known)
        for (const file of version.files)
          if (file.hashes.sha512 && hashes.includes(file.hashes.sha512))
            result.set(file.hashes.sha512, version)
      return result
    }
  }
}

function published(
  id: string,
  slug: string,
  body: Buffer,
  options: { client?: ModrinthProject['client_side']; minecraft?: string } = {}
): { project: ModrinthProject; version: ModrinthVersion } {
  const version = `V${id.slice(1)}`
  return {
    project: {
      id,
      slug,
      title: slug.toUpperCase(),
      description: '',
      project_type: 'mod',
      client_side: options.client ?? 'required',
      server_side: 'optional',
      loaders: ['neoforge'],
      game_versions: ['1.21.1'],
      license: { id: 'MIT' }
    },
    version: {
      id: version,
      project_id: id,
      version_number: '2.0.0',
      version_type: 'release',
      date_published: '2026-11-01T00:00:00Z',
      loaders: ['neoforge'],
      game_versions: [options.minecraft ?? '1.21.1'],
      dependencies: [],
      files: [
        {
          url: `https://cdn.modrinth.com/data/${id}/versions/${version}/${slug}-neoforge.jar`,
          filename: `${slug}-neoforge.jar`,
          primary: true,
          size: body.length,
          hashes: { sha512: sha512(body) }
        }
      ]
    }
  }
}

test('match_override_mods moves JARs Modrinth has byte for byte into the manifest and keeps the rest', async (t) => {
  const { developer, overrides, put } = workspaceFixture(t)
  const sodium = neoForgeJar({ id: 'sodium', license: 'LGPL-3.0-only' })
  const old = neoForgeJar({ id: 'oldmod', license: 'MIT' })
  const server = neoForgeJar({ id: 'serverutil', license: 'MIT' })
  const closed = neoForgeJar({ id: 'closed', name: 'Closed Mod', license: 'All Rights Reserved' })
  const open = neoForgeJar({ id: 'openmod', license: 'MIT', version: '${file.jarVersion}' })
  put('mods/sodium-0.8.jar', sodium)
  put('mods/oldmod.jar', old)
  put('mods/serverutil.jar', server)
  put('mods/closed.jar', closed)
  put('mods/openmod.jar', open)
  put('config/sodium-options.json', '{}')
  const studio = new PackStudioService(
    developer,
    hashModrinth([
      published('Psodium1', 'sodium', sodium),
      published('Poldmod1', 'oldmod', old, { minecraft: '1.21' }),
      published('Pserver1', 'serverutil', server, { client: 'unsupported' })
    ])
  )
  let changes = 0
  studio.events.on('changed', () => changes++)
  const report = await studio.promoteOverrideMods()
  assert.deepEqual(report.promoted.map((entry) => [entry.file, entry.path]).sort(), [
    ['mods/oldmod.jar', 'mods/oldmod-neoforge.jar'],
    ['mods/sodium-0.8.jar', 'mods/sodium-neoforge.jar']
  ])
  assert.ok(report.promoted.find((entry) => entry.project === 'Poldmod1')?.warning)
  assert.equal(report.promoted.find((entry) => entry.project === 'Psodium1')?.warning, undefined)
  assert.equal(changes, 1)

  const manifest = developer.read()
  const entry = manifest.files.find((file) => file.path === 'mods/sodium-neoforge.jar')
  assert.equal(entry?.sha512, sha512(sodium))
  assert.match(entry?.url ?? '', /^https:\/\/cdn\.modrinth\.com\/data\/Psodium1\//)
  assert.ok(!existsSync(join(overrides, 'mods', 'sodium-0.8.jar')))
  assert.ok(!existsSync(join(overrides, 'mods', 'oldmod.jar')))
  assert.ok(existsSync(join(overrides, 'config', 'sodium-options.json')))

  const kept = new Map(report.kept.map((entry) => [entry.file, entry]))
  assert.deepEqual([...kept.keys()].sort(), [
    'mods/closed.jar',
    'mods/openmod.jar',
    'mods/serverutil.jar'
  ])
  assert.equal(kept.get('mods/closed.jar')?.licenseCheck, true)
  assert.equal(kept.get('mods/closed.jar')?.license, 'All Rights Reserved')
  assert.equal(kept.get('mods/closed.jar')?.name, 'Closed Mod')
  assert.deepEqual(kept.get('mods/closed.jar')?.ids, ['closed'])
  assert.equal(kept.get('mods/openmod.jar')?.licenseCheck, false)
  assert.equal(kept.get('mods/openmod.jar')?.version, undefined)
  assert.match(kept.get('mods/serverutil.jar')?.reason ?? '', /serwerze/)

  // Running it again changes nothing.
  const again = await studio.promoteOverrideMods()
  assert.deepEqual(again.promoted, [])
  assert.equal(again.kept.length, 3)
  assert.equal(changes, 1)
  assert.equal(developer.read().files.length, 2)
})

test('mods.toml dependencies with their sides', async () => {
  const jar = neoForgeJar({
    id: 'chipped',
    dependencies: [
      { modId: 'athena', side: 'CLIENT' },
      { modId: 'jei', side: 'BOTH', type: 'optional' }
    ]
  })
  const root = mkdtempSync(join(tmpdir(), 'meow-deps-'))
  try {
    const path = join(root, 'chipped.jar')
    writeFileSync(path, jar)
    assert.deepEqual(await modDependencies(path), [
      { owner: 'chipped', modId: 'athena', type: 'required', side: 'CLIENT' },
      { owner: 'chipped', modId: 'jei', type: 'optional', side: 'BOTH' }
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('JAR metadata and licence hints', async () => {
  const info = await modInfo(
    neoForgeJar({ id: 'demo', name: 'Demo', version: '1.2.3', license: 'MIT' })
  )
  assert.deepEqual(info, { ids: ['demo'], name: 'Demo', version: '1.2.3', license: 'MIT' })
  assert.deepEqual(await modInfo(Buffer.from('not a zip')), { ids: [] })
  for (const license of ['MIT', 'LGPL-3.0-only', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'MPL-2.0'])
    assert.equal(licenseNeedsCheck(license), false, license)
  for (const license of [undefined, 'All Rights Reserved', 'ARR', 'Custom', 'unlicensed'])
    assert.equal(licenseNeedsCheck(license), true, String(license))
})

test('pack files: the assistant writes configs and scripts only, reads JAR metadata, never escapes overrides/', async (t) => {
  const { developer, overrides, put } = workspaceFixture(t)
  const workspace = developer.workspace
  put('mods/legacy.jar', neoForgeJar({ id: 'legacy', license: 'All Rights Reserved' }))
  assert.deepEqual(await workspace.write('config/demo/settings.toml', 'enabled = true\n'), {
    path: 'config/demo/settings.toml',
    bytes: 15,
    created: true
  })
  assert.equal(
    readFileSync(join(overrides, 'config', 'demo', 'settings.toml'), 'utf8'),
    'enabled = true\n'
  )
  const read = (await workspace.read('config/demo/settings.toml')) as { text: string }
  assert.equal(read.text, 'enabled = true\n')
  const jar = (await workspace.read('mods/legacy.jar')) as {
    mod: { ids: string[]; licenseCheck: boolean }
  }
  assert.deepEqual(jar.mod.ids, ['legacy'])
  assert.equal(jar.mod.licenseCheck, true)

  for (const path of ['mods/evil.jar', 'saves/x.txt', '../x.toml', 'config/../../x.toml'])
    await assert.rejects(workspace.write(path, 'x'), { code: 'INVALID_PATH' }, path)
  await assert.rejects(workspace.write('kubejs/run.exe', 'x'), { code: 'INVALID_PATH' })
  await assert.rejects(workspace.write('config/a.toml', 'a\0b'), { code: 'INVALID_CONTENT' })
  await assert.rejects(workspace.write('config/big.txt', 'x'.repeat(600 * 1024)), {
    code: 'FILE_TOO_LARGE'
  })
  await assert.rejects(workspace.read('config/missing.toml'), { code: 'FILE_NOT_FOUND' })

  const list = (await workspace.list('config')) as { files: { path: string }[] }
  assert.deepEqual(
    list.files.map((file) => file.path),
    ['config/demo/settings.toml']
  )
  await assert.rejects(workspace.list('saves'), { code: 'INVALID_PATH' })
  assert.deepEqual(await workspace.remove('config/demo/settings.toml'), {
    removed: 'config/demo/settings.toml'
  })
  assert.ok(!existsSync(join(overrides, 'config', 'demo', 'settings.toml')))
})

test('Modrinth hash lookup posts SHA-512 digests and keeps only answers that match them', async (t) => {
  const asked =
    '6908e26136de93527135ac8985e2db6908a44f4d6177caae384a435a9cc1ca5f8f9bea8caa074ccee683284c5ee3512d30129011ae990eebacdab7a5ef8715a4'
  const other = 'a'.repeat(128)
  // Shape of a real api.modrinth.com/v2/version_files answer (trimmed).
  const version = {
    id: 'npJ9iftz',
    project_id: 'AANobbMI',
    version_number: 'mc1.21.1-0.8.15-neoforge',
    version_type: 'release',
    date_published: '2026-12-08T16:07:21.200167Z',
    loaders: ['neoforge'],
    game_versions: ['1.21.1'],
    dependencies: [],
    changelog: 'ignored',
    files: [
      {
        url: 'https://cdn.modrinth.com/data/AANobbMI/versions/npJ9iftz/sodium-neoforge-0.8.15%2Bmc1.21.1.jar',
        filename: 'sodium-neoforge-0.8.15+mc1.21.1.jar',
        primary: true,
        size: 1298426,
        hashes: { sha1: '68c5a80d9b4d9a11ff585862cc2ad4b5d44f1d2e', sha512: asked },
        file_type: null
      }
    ]
  }
  const requests: { url: string; init?: RequestInit }[] = []
  let answer: () => Response = () =>
    new Response(JSON.stringify({ [asked]: version, [other]: version, ['b'.repeat(128)]: version }))
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init })
    return answer()
  }
  const modrinth = new ModrinthService('MeowLauncher/test')
  const result = await modrinth.versionsByHash([asked.toUpperCase(), other])
  assert.deepEqual([...result.keys()], [asked])
  assert.equal(result.get(asked)?.project_id, 'AANobbMI')
  assert.equal(requests[0].url, 'https://api.modrinth.com/v2/version_files')
  assert.equal(requests[0].init?.method, 'POST')
  assert.equal(requests[0].init?.redirect, 'manual')
  assert.deepEqual(JSON.parse(String(requests[0].init?.body)), {
    hashes: [asked, other],
    algorithm: 'sha512'
  })
  answer = () => new Response('', { status: 302, headers: { location: 'https://evil.example/' } })
  await assert.rejects(modrinth.versionsByHash([asked]), { code: 'MODRINTH_FAILED' })
  answer = () => new Response('{"not":"versions"}')
  await assert.rejects(modrinth.versionsByHash([asked]), { code: 'MODRINTH_FAILED' })
  await assert.rejects(modrinth.versionsByHash(['not-a-digest']))
})
