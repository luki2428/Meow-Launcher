import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import type { ModrinthProject } from '../src/main/modpack/ModrinthService'
import { readable, ReferencePackService } from '../src/main/modpack/ReferencePackService'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { SettingsService } from '../src/main/services/SettingsService'
import { neoForgeJar, zip } from './helpers/zip'

log.transports.file.level = false
log.transports.console.level = false

function temporary(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-references-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}

function referencesFixture(t: { after: (callback: () => void) => void }): {
  root: string
  references: string
  service: ReferencePackService
  put(path: string, content: string | Buffer): void
} {
  const root = temporary(t)
  const settings = new SettingsService(root)
  const developer = new DeveloperPackService(settings)
  const references = developer.workspace.referencesDirectory
  const service = new ReferencePackService(developer.workspace, developer, {
    projects: async (ids) =>
      ids.map((id) => ({ id, title: `Title ${id}` }) as unknown as ModrinthProject)
  })
  const put = (path: string, content: string | Buffer): void => {
    mkdirSync(dirname(join(references, path)), { recursive: true })
    writeFileSync(join(references, path), content)
  }
  return { root, references, service, put }
}

const curseManifest = JSON.stringify({
  manifestType: 'minecraftModpack',
  manifestVersion: 1,
  name: 'CF Pack',
  version: '1.0',
  minecraft: { version: '1.21.1', modLoaders: [{ id: 'neoforge-21.1.172', primary: true }] },
  files: [{ projectID: 238222, fileID: 5000000, required: true }],
  overrides: 'overrides'
})

test('reference packs: folders, CurseForge and Modrinth archives are described and read in place', async (t) => {
  const { service, put } = referencesFixture(t)
  put(
    'Folder Pack/minecraftinstance.json',
    JSON.stringify({
      name: 'Folder Pack',
      gameVersion: '1.21.1',
      baseModLoader: { name: 'neoforge-21.1.172', minecraftVersion: '1.21.1' },
      installedAddons: [{ addonID: 1, name: 'JEI', installedFile: { fileName: 'jei.jar' } }]
    })
  )
  put('Folder Pack/config/jei/jei-client.ini', '[appearance]\nmaxColumns = 9\n')
  put('Folder Pack/kubejs/server_scripts/recipes.js', 'ServerEvents.recipes(event => {})\n')
  put('Folder Pack/mods/amod.jar', neoForgeJar({ id: 'amod', name: 'A Mod', license: 'MIT' }))
  put('Folder Pack/saves/world/level.dat', 'private world')
  put('Folder Pack/options.txt', 'lang:pl_pl')
  put(
    'export.zip',
    zip({
      'manifest.json': curseManifest,
      'modlist.html':
        '<ul>\n<li><a href="https://www.curseforge.com/minecraft/mc-mods/jei">Just Enough Items (by mezz)</a></li>\n</ul>',
      'overrides/config/speed.toml': 'speed = 3\n',
      'overrides/options.txt': 'not readable'
    })
  )
  put(
    'pack.mrpack',
    zip({
      'modrinth.index.json': JSON.stringify({
        formatVersion: 1,
        game: 'minecraft',
        versionId: '2.0.0',
        name: 'MR Pack',
        dependencies: { minecraft: '1.21.1', neoforge: '21.1.200' },
        files: [
          {
            path: 'mods/sodium.jar',
            hashes: {},
            env: { client: 'required', server: 'unsupported' },
            downloads: ['https://cdn.modrinth.com/data/AANobbMI/versions/npJ9iftz/sodium.jar'],
            fileSize: 1
          }
        ]
      }),
      'overrides/kubejs/startup_scripts/items.js': 'StartupEvents.registry("item", e => {})\n'
    })
  )
  put(
    'nested.zip',
    zip(
      {
        'Inner/manifest.json': curseManifest,
        'Inner/overrides/config/nested.toml': 'nested = true\n' + '# padding\n'.repeat(20000)
      },
      { compress: true }
    )
  )
  put('notes.txt', 'ignored')

  const list = (await service.list()) as {
    packs: { id: string; format: string; minecraft?: string; loader?: { type: string } }[]
  }
  assert.deepEqual(
    list.packs.map((pack) => [pack.id, pack.format, pack.minecraft, pack.loader?.type]),
    [
      ['export.zip', 'curseforge', '1.21.1', 'neoforge'],
      ['Folder Pack', 'curseforge-instance', '1.21.1', 'neoforge'],
      ['nested.zip', 'curseforge', '1.21.1', 'neoforge'],
      ['pack.mrpack', 'modrinth', '1.21.1', 'neoforge']
    ]
  )

  const modrinth = (await service.summary('pack.mrpack')) as {
    name: string
    mods: { project?: string; title?: string; side?: string }[]
    files: Record<string, number>
  }
  assert.equal(modrinth.name, 'MR Pack')
  assert.deepEqual(modrinth.mods[0], {
    path: 'mods/sodium.jar',
    project: 'AANobbMI',
    title: 'Title AANobbMI',
    side: 'client'
  })
  assert.equal(modrinth.files.kubejs, 1)

  const curse = (await service.summary('export.zip')) as { mods: object[] }
  assert.deepEqual(curse.mods, [
    { curseforge: { projectId: 238222, fileId: 5000000 } },
    { modlist: ['Just Enough Items (by mezz)'] }
  ])

  const folder = (await service.summary('Folder Pack')) as {
    mods: { path?: string; ids?: string[]; name?: string }[]
    files: Record<string, number>
  }
  assert.ok(folder.mods.some((mod) => mod.path === 'mods/amod.jar' && mod.name === 'A Mod'))
  assert.equal(folder.files.config, 1)

  const files = (await service.files('Folder Pack')) as { files: { path: string }[] }
  const paths = files.files.map((file) => file.path).sort()
  assert.deepEqual(paths, [
    'config/jei/jei-client.ini',
    'kubejs/server_scripts/recipes.js',
    'minecraftinstance.json',
    'mods/amod.jar'
  ])

  const ini = (await service.read('Folder Pack', 'config/jei/jei-client.ini')) as { text: string }
  assert.match(ini.text, /maxColumns = 9/)
  const jar = (await service.read('Folder Pack', 'mods/amod.jar')) as { mod: { ids: string[] } }
  assert.deepEqual(jar.mod.ids, ['amod'])
  const speed = (await service.read('export.zip', 'overrides/config/speed.toml')) as {
    text: string
  }
  assert.equal(speed.text, 'speed = 3\n')
  const nested = (await service.read('nested.zip', 'overrides/config/nested.toml')) as {
    text: string
  }
  assert.match(nested.text, /^nested = true\n# padding/)

  for (const [pack, path] of [
    ['Folder Pack', 'saves/world/level.dat'],
    ['Folder Pack', 'options.txt'],
    ['Folder Pack', '../export.zip'],
    ['Folder Pack', 'config/../options.txt'],
    ['export.zip', 'overrides/options.txt']
  ])
    await assert.rejects(service.read(pack, path), { code: 'INVALID_PATH' }, `${pack}: ${path}`)
  await assert.rejects(service.read('missing', 'manifest.json'), { code: 'REFERENCE_NOT_FOUND' })
  await assert.rejects(service.read('notes.txt', 'manifest.json'), { code: 'REFERENCE_NOT_FOUND' })

  const search = (await service.search({ query: 'SPEED' })) as {
    matches: { pack: string; path: string; line: number }[]
  }
  assert.deepEqual(search.matches, [
    { pack: 'export.zip', path: 'overrides/config/speed.toml', line: 1, text: 'speed = 3' }
  ])
  const scoped = (await service.search({ query: 'recipes', pack: 'Folder Pack' })) as {
    matches: { path: string }[]
  }
  assert.deepEqual(
    scoped.matches.map((match) => match.path),
    ['kubejs/server_scripts/recipes.js']
  )
})

test('reference packs never follow links out of references/', async (t) => {
  const { root, references, service, put } = referencesFixture(t)
  const outside = join(root, 'outside')
  mkdirSync(join(outside, 'config'), { recursive: true })
  writeFileSync(join(outside, 'config', 'secret.toml'), 'token = "secret"')
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  put('Pack/config/visible.toml', 'visible = true')
  await symlink(join(outside, 'config'), join(references, 'Pack', 'config', 'linked'), 'junction')
  await symlink(outside, join(references, 'Linked'), 'junction')

  const list = (await service.list()) as { packs: { id: string }[] }
  assert.deepEqual(
    list.packs.map((pack) => pack.id),
    ['Pack']
  )
  const files = (await service.files('Pack')) as { files: { path: string }[] }
  assert.deepEqual(
    files.files.map((file) => file.path),
    ['config/visible.toml']
  )
  await assert.rejects(service.read('Pack', 'config/linked/secret.toml'), { code: 'INVALID_PATH' })
  await assert.rejects(service.read('Linked', 'config/secret.toml'), {
    code: 'REFERENCE_NOT_FOUND'
  })
  const search = (await service.search({ query: 'secret' })) as { matches: unknown[] }
  assert.deepEqual(search.matches, [])
})

test('readable paths: pack descriptions and game folders only', () => {
  for (const path of [
    'manifest.json',
    'modrinth.index.json',
    'config/a.toml',
    'overrides/kubejs/server_scripts/a.js',
    '.minecraft/config/a.toml',
    'minecraft/mods/a.jar',
    'client-overrides/config/b.json',
    'scripts/recipes.zs'
  ])
    assert.equal(readable(path), true, path)
  for (const path of [
    'options.txt',
    'saves/world/level.dat',
    'overrides/options.txt',
    'logs/latest.log',
    '../config/a.toml',
    'config/../options.txt',
    'config\\a.toml',
    'C:/config/a.toml',
    'config',
    'overrides/config'
  ])
    assert.equal(readable(path), false, path)
})
