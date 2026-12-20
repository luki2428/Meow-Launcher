import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import type { ManifestFile } from '../src/main/modpack/manifest'
import { ModpackService } from '../src/main/modpack/ModpackService'
import type { ModrinthProject, ModrinthVersion } from '../src/main/modpack/ModrinthService'
import { PackStudioService } from '../src/main/modpack/PackStudioService'
import { ServerPackService } from '../src/main/modpack/ServerPackService'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { SettingsService } from '../src/main/services/SettingsService'
import { openArchive } from '../src/main/shared/zip'
import { DEFAULT_DEVELOPER_PACK, type ServerPackSync } from '../src/shared/developer'
import { neoForgeJar } from './helpers/zip'

log.transports.file.level = false
log.transports.console.level = false

const sha512 = (body: string): string => createHash('sha512').update(body).digest('hex')

function temporary(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-server-pack-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}

function put(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

interface Mod {
  id: string
  slug: string
  title: string
  environment?: string
  serverSide?: ModrinthProject['server_side']
  requires?: string[]
  optional?: string
}

function fixture(
  t: { after: (callback: () => void) => void },
  list: Mod[]
): {
  developer: DeveloperPackService
  settings: SettingsService
  service: ServerPackService
  game: string
  downloads: string[]
  body: (slug: string) => string
  state: { preparing: boolean; sync: ServerPackSync | null }
} {
  const settings = new SettingsService(temporary(t))
  const developer = new DeveloperPackService(settings)
  developer.generate(DEFAULT_DEVELOPER_PACK)
  settings.setDeveloperMode(true)
  const body = (slug: string): string => `${slug}-jar-bytes`
  const versions: ModrinthVersion[] = []
  const projects: ModrinthProject[] = []
  const files: ManifestFile[] = []
  for (const mod of list) {
    const version = `V${mod.id.slice(1)}`
    projects.push({
      id: mod.id,
      slug: mod.slug,
      title: mod.title,
      description: '',
      project_type: 'mod',
      client_side: 'required',
      server_side: mod.serverSide ?? 'optional',
      loaders: ['neoforge'],
      game_versions: ['1.21.1'],
      license: { id: 'MIT' }
    })
    versions.push({
      id: version,
      project_id: mod.id,
      version_number: '1.0.0',
      version_type: 'release',
      date_published: '2026-11-01T00:00:00Z',
      loaders: ['neoforge'],
      game_versions: ['1.21.1'],
      dependencies: (mod.requires ?? []).map((project) => ({
        project_id: project,
        version_id: null,
        dependency_type: 'required' as const
      })),
      files: [],
      ...(mod.environment ? { environment: mod.environment } : {})
    })
    files.push({
      path: `mods/${mod.slug}.jar`,
      url: `https://cdn.modrinth.com/data/${mod.id}/versions/${version}/${mod.slug}.jar`,
      sha512: sha512(body(mod.slug)),
      size: body(mod.slug).length,
      ...(mod.optional ? { optional: mod.optional } : {})
    })
  }
  const groups = [...new Set(list.flatMap((mod) => mod.optional ?? []))]
  developer.write({
    ...developer.read(),
    name: 'Meow Pack',
    version: '0.4.2',
    ...(groups.length
      ? { optional: groups.map((id) => ({ id, name: id, description: '', default: false })) }
      : {}),
    files
  })
  const instances = new InstanceService(
    () => settings.getSettings().installationDirectory,
    developer
  )
  const game = instances.game('main')
  const downloads: string[] = []
  const state: { preparing: boolean; sync: ServerPackSync | null } = {
    preparing: false,
    sync: {
      repo: 'luki2428/meow-pack',
      branch: 'main',
      commit: 'abc1234'.padEnd(40, '0'),
      matches: true
    }
  }
  const unused = async (): Promise<never> => {
    throw new Error('not used')
  }
  const modrinth = {
    versionsById: async (ids: readonly string[]) =>
      versions.filter((version) => ids.includes(version.id)),
    projects: async (ids: readonly string[]) =>
      projects.filter((project) => ids.includes(project.id))
  }
  const service = new ServerPackService({
    developer,
    workspace: developer.workspace,
    modpack: new ModpackService(instances),
    modrinth,
    studio: new PackStudioService(developer, {
      ...modrinth,
      search: unused,
      project: unused,
      versions: unused,
      version: unused,
      versionsByHash: unused
    }),
    gameDirectory: () => game,
    assertNoLinks: (path) => instances.assertNoLinks(path),
    download: async (file, destination) => {
      downloads.push(file.path)
      const slug = file.path.slice('mods/'.length, -'.jar'.length)
      writeFileSync(destination, body(slug))
    },
    sync: async () => state.sync,
    preparing: () => state.preparing,
    launcherVersion: '1.0.0-test'
  })
  return { developer, settings, service, game, downloads, body, state }
}

test('server pack: client-only mods stay out, the rest is copied or downloaded, with instructions', async (t) => {
  const { developer, service, game, downloads, body } = fixture(t, [
    { id: 'Pcreate1', slug: 'create', title: 'Create', environment: 'client_and_server' },
    { id: 'Psodium1', slug: 'sodium', title: 'Sodium', environment: 'client_only' },
    { id: 'Psingle1', slug: 'single', title: 'Single', environment: 'singleplayer_only' },
    { id: 'Pjeimod1', slug: 'jei', title: 'JEI', environment: 'client_or_server_prefers_both' },
    { id: 'Poldapi1', slug: 'oldapi', title: 'Old API', serverSide: 'unsupported' },
    { id: 'Pnoinfo1', slug: 'noinfo', title: 'No Info' },
    {
      id: 'Pextras1',
      slug: 'extras',
      title: 'Extras',
      environment: 'client_and_server',
      optional: 'fun'
    }
  ])
  const overrides = developer.workspace.overridesDirectory
  put(join(overrides, 'config', 'create-server.toml'), 'speed = 3\n')
  put(join(overrides, 'kubejs', 'server_scripts', 'recipes.js'), 'ServerEvents.recipes(() => {})\n')
  put(join(overrides, 'mods', 'custom.jar'), 'custom-bytes')
  // The test game already has Create (verified) and a damaged JEI.
  put(join(game, 'mods', 'create.jar'), body('create'))
  put(join(game, 'mods', 'jei.jar'), 'damaged')

  const plan = await service.plan()
  assert.deepEqual(plan.mods.map((entry) => entry.path).sort(), [
    'mods/create.jar',
    'mods/custom.jar',
    'mods/jei.jar',
    'mods/noinfo.jar'
  ])
  assert.deepEqual(plan.excluded.map((entry) => entry.path).sort(), [
    'mods/extras.jar',
    'mods/oldapi.jar',
    'mods/single.jar',
    'mods/sodium.jar'
  ])
  assert.deepEqual(plan.flagged.map((entry) => entry.path).sort(), [
    'mods/custom.jar',
    'mods/noinfo.jar'
  ])
  assert.equal(plan.files, 2)
  assert.deepEqual(plan.problems, [])
  assert.ok(plan.warnings.some((warning) => warning.includes('Single')))
  assert.ok(plan.warnings.some((warning) => warning.includes('+mods/extras.jar')))
  assert.match(plan.file, /exports[\\/]meow-pack-serwer-0\.4\.2\.zip$/)

  // An optional mod the server needs is added by server-pack.txt.
  writeFileSync(developer.workspace.serverRulesFile, '# serwer\n+mods/extras.jar\n')
  const result = await service.build()
  assert.equal(result.file, plan.file)
  assert.equal(result.mods, 5)
  assert.deepEqual(downloads.sort(), ['mods/extras.jar', 'mods/jei.jar', 'mods/noinfo.jar'])

  const archive = await openArchive(result.file)
  try {
    const names = archive.entries.map((entry) => entry.fileName).sort()
    assert.deepEqual(names, [
      'CZYTAJ-MNIE.txt',
      'config/create-server.toml',
      'kubejs/server_scripts/recipes.js',
      'meow-server-pack.json',
      'mods/create.jar',
      'mods/custom.jar',
      'mods/extras.jar',
      'mods/jei.jar',
      'mods/noinfo.jar'
    ])
    const read = async (name: string): Promise<string> =>
      (
        await archive.read(
          archive.entries.find((entry) => entry.fileName === name)!,
          1 << 20
        )
      ).toString('utf8')
    assert.equal(await read('mods/create.jar'), body('create'))
    assert.equal(await read('mods/jei.jar'), body('jei'))
    const readme = await read('CZYTAJ-MNIE.txt')
    assert.match(readme, /Meow Pack 0\.4\.2/)
    assert.match(readme, /NeoForge 21\.1\.172/)
    assert.match(readme, /--installServer/)
    assert.match(readme, /Usuń wszystko z folderu mods\//)
    assert.match(readme, /eula=true/)
    assert.match(readme, /Sodium: Działa tylko u gracza/)
    assert.match(readme, /Pliki zgodne z luki2428\/meow-pack \(main\) @ abc1234/)
    assert.match(readme, /wgraj potem z powrotem/)
    const meta = JSON.parse(await read('meow-server-pack.json'))
    assert.equal(meta.version, '0.4.2')
    assert.ok(meta.excluded.includes('mods/sodium.jar'))
    for (const name of names) assert.doesNotMatch(name, /eula|server\.properties|run\.(bat|sh)/)
  } finally {
    await archive.close()
  }
})

test('server pack refuses a server mod that needs a left-out one, outside developer mode and while preparing', async (t) => {
  const { service, settings, state, developer, game } = fixture(t, [
    { id: 'Pclient1', slug: 'clientlib', title: 'Client Lib', environment: 'client_only' },
    {
      id: 'Pserver1',
      slug: 'machines',
      title: 'Machines',
      environment: 'client_and_server',
      requires: ['Pclient1']
    }
  ])
  // Without the JARs installed the side of the dependency is unknown: ask for a test launch.
  const plan = await service.plan()
  assert.equal(plan.problems.length, 1)
  assert.match(plan.problems[0], /Machines wymaga moda Client Lib.*Uruchom raz grę testową/)
  await assert.rejects(service.build(), { code: 'SERVER_PACK_BLOCKED' })

  // The dependent's own mods.toml decides: a CLIENT-side dependency is not needed on the server.
  put(join(game, 'mods', 'clientlib.jar'), neoForgeJar({ id: 'clientlib' }))
  put(
    join(game, 'mods', 'machines.jar'),
    neoForgeJar({ id: 'machines', dependencies: [{ modId: 'clientlib', side: 'CLIENT' }] })
  )
  assert.deepEqual((await service.plan()).problems, [])
  put(
    join(game, 'mods', 'machines.jar'),
    neoForgeJar({ id: 'machines', dependencies: [{ modId: 'clientlib', side: 'BOTH' }] })
  )
  const both = await service.plan()
  assert.equal(both.problems.length, 1)
  assert.match(both.problems[0], /Machines wymaga moda Client Lib także na serwerze/)

  writeFileSync(developer.workspace.serverRulesFile, 'mods/clientlib.jar\n')
  await assert.rejects(service.plan(), { code: 'WORKSPACE_INVALID' })
  writeFileSync(developer.workspace.serverRulesFile, '+mods/clientlib.jar\n')
  const fixed = await service.plan()
  assert.deepEqual(fixed.problems, [])
  assert.ok(fixed.flagged.some((entry) => entry.path === 'mods/clientlib.jar'))

  state.sync = { ...state.sync!, matches: false }
  assert.ok((await service.plan()).warnings.some((warning) => warning.includes('opublikuj')))
  state.sync = null
  assert.ok(
    (await service.plan()).warnings.some((warning) => warning.includes('nie była jeszcze pobrana'))
  )
  state.preparing = true
  await assert.rejects(service.plan(), { code: 'GAME_BUSY' })
  state.preparing = false
  settings.setDeveloperMode(false)
  await assert.rejects(service.build(), { code: 'DEVELOPER_ONLY' })
})

test('server pack: undeclared dependencies warn, rules cover every file, a stale rule stops the build', async (t) => {
  const { service, developer, game } = fixture(t, [
    { id: 'Pclient1', slug: 'clientlib', title: 'Client Lib', environment: 'client_only' },
    {
      id: 'Pserver1',
      slug: 'machines',
      title: 'Machines',
      environment: 'client_and_server',
      requires: ['Pclient1']
    }
  ])
  // Installed, but the dependent's mods.toml does not require it: a warning, not a block.
  put(join(game, 'mods', 'clientlib.jar'), neoForgeJar({ id: 'clientlib' }))
  put(join(game, 'mods', 'machines.jar'), neoForgeJar({ id: 'machines' }))
  const undeclared = await service.plan()
  assert.deepEqual(undeclared.problems, [])
  assert.ok(
    undeclared.warnings.some((warning) => /Machines wymaga moda Client Lib, ale plik/.test(warning))
  )
  // A dependency JAR without a readable mod id is treated the same way.
  put(join(game, 'mods', 'clientlib.jar'), 'not a jar')
  assert.deepEqual((await service.plan()).problems, [])

  const overrides = developer.workspace.overridesDirectory
  put(join(overrides, 'kubejs', 'client_scripts', 'tooltips.js'), 'ItemEvents.tooltip(() => {})\n')
  put(join(overrides, 'config', 'server.toml'), 'a = 1\n')
  writeFileSync(developer.workspace.serverRulesFile, '-kubejs/client_scripts/**\n')
  const ruled = await service.plan()
  assert.equal(ruled.files, 1)
  assert.ok(ruled.excluded.some((entry) => entry.path === 'kubejs/client_scripts/tooltips.js'))

  writeFileSync(developer.workspace.serverRulesFile, '+mods/clientlib-1.0.jar\n')
  const stale = await service.plan()
  assert.ok(stale.problems.some((problem) => problem.includes('nie pasuje do żadnego pliku')))
  await assert.rejects(service.build(), { code: 'SERVER_PACK_BLOCKED' })
})
