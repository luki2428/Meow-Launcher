import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import {
  MAX_CHANGELOG_ENTRIES,
  changelogBody,
  describeChanges,
  fileTitle,
  mergeChangelogs,
  readChangelog,
  textBlobSha,
  upsertChangelog
} from '../src/main/modpack/changelog'
import { gitBlobId } from '../src/main/github/GitHubClient'
import type { ManifestFile, PackManifest } from '../src/main/modpack/manifest'
import { ModpackService } from '../src/main/modpack/ModpackService'

log.transports.file.level = false
log.transports.console.level = false

const mod = (
  project: string,
  version: string,
  extra: Partial<ManifestFile> = {}
): ManifestFile => ({
  path: `mods/${project.toLowerCase()}-${version}.jar`,
  url: `https://cdn.modrinth.com/data/${project}/versions/${version}/${project}.jar`,
  sha512: version
    .padEnd(128, '0')
    .slice(0, 128)
    .replace(/[^a-f0-9]/g, '0'),
  ...extra
})

function pack(files: ManifestFile[], extra: Partial<PackManifest> = {}): PackManifest {
  return {
    version: '0.1.1',
    minecraft: '1.21.1',
    loader: { type: 'neoforge', version: '21.1.268' },
    files,
    ...extra
  } as PackManifest
}

const entry = (
  id: string,
  date: string,
  title = id
): { id: string; date: string; title: string; body: string } => ({
  id,
  date,
  title,
  body: `- ${title}`
})

test('changelog lines name mods, describe optional groups and summarise files for players', () => {
  const kept = mod('AAAAAAAA', '11111111')
  const bumped = mod('BBBBBBBB', '22222222')
  const dropped = mod('CCCCCCCC', '33333333')
  const map = mod('DDDDDDDD', '44444444')
  const shaders = mod('EEEEEEEE', '55555555')
  const draft = describeChanges({
    before: {
      files: [kept, bumped, dropped, shaders],
      minecraft: '1.21.1',
      loader: { type: 'neoforge', version: '21.1.172' }
    },
    after: pack(
      [
        kept,
        { ...mod('BBBBBBBB', '99999999'), path: bumped.path },
        { ...map, optional: 'maps' },
        { ...shaders, optional: 'shaders' }
      ],
      {
        optional: [
          { id: 'maps', name: 'Mapy', description: '', default: false },
          { id: 'shaders', name: 'Shadery', description: '', default: true }
        ]
      }
    ),
    files: {
      added: [
        'overrides/mods/Closed-Mod-1.2.jar',
        'overrides/config/ftbquests/quests/chapters/start.snbt',
        'overrides/kubejs/server_scripts/recipes.js'
      ],
      modified: ['overrides/config/create-client.toml', 'manifest.json'],
      removed: ['overrides/defaultconfigs/old.toml']
    },
    names: new Map([
      ['BBBBBBBB', 'Bumped'],
      ['CCCCCCCC', 'Dropped'],
      ['overrides/mods/Closed-Mod-1.2.jar', 'Closed Mod']
    ])
  })
  assert.equal(draft.title, 'Nowe mody w paczce')
  assert.deepEqual(draft.lines, [
    'NeoForge 21.1.172 → 21.1.268',
    'Nowe mody: Closed Mod',
    'Usunięte mody: Dropped',
    'Nowe mody opcjonalne do włączenia w zakładce Paczka: Mapy',
    'Te mody możesz teraz wyłączyć w zakładce Paczka: Shadery',
    'Zaktualizowane mody: Bumped',
    'Zmiany w questach',
    'Zmiany w skryptach KubeJS',
    'Zmiany w konfiguracji modów (2 pliki)'
  ])
})

test('changelog lines: long lists are cut, unnamed mods use the file name, no change still says something', () => {
  const added = Array.from({ length: 8 }, (_, index) =>
    mod(`${String.fromCharCode(65 + index)}`.repeat(8), '11111111')
  )
  const many = describeChanges({
    before: { files: [] },
    after: pack(added),
    files: { added: [], modified: [], removed: [] },
    names: new Map()
  })
  assert.equal(
    many.lines[0],
    'Nowe mody: aaaaaaaa, bbbbbbbb, cccccccc, dddddddd, eeeeeeee, ffffffff i 2 inne'
  )
  assert.equal(fileTitle('mods/create_radar-5.1.3-1.21.1.jar'), 'create_radar')
  assert.equal(fileTitle('mods/journeymap-neoforge-1.21.1-6.0.11.jar'), 'journeymap')
  assert.equal(fileTitle('overrides/mods/plain.jar'), 'plain')

  const quiet = describeChanges({
    before: { files: added },
    after: pack(added),
    files: { added: [], modified: ['manifest.json'], removed: [] },
    names: new Map()
  })
  assert.deepEqual(quiet, { title: 'Poprawki w paczce', lines: ['Drobne poprawki w paczce'] })
})

test('changelog lines: a mod moved between overrides/mods and the manifest is not new for players', () => {
  const promoted = { ...mod('AAAAAAAA', '11111111'), path: 'mods/Radar-1.0.jar' }
  const demoted = { ...mod('BBBBBBBB', '22222222'), path: 'mods/closed-2.0.jar' }
  const draft = describeChanges({
    before: { files: [demoted] },
    after: pack([promoted]),
    files: {
      added: ['overrides/mods/closed-2.0.jar'],
      modified: [],
      removed: ['overrides/mods/Radar-1.0.jar']
    },
    names: new Map([['AAAAAAAA', 'Create: Radars']])
  })
  assert.deepEqual(draft, { title: 'Poprawki w paczce', lines: ['Drobne poprawki w paczce'] })
})

test('changelog body: the note first, every line a list item, the note capped', () => {
  assert.equal(
    changelogBody('  Nowy rozdział questów \n\n- Sprawdź mapy\n', ['Nowe mody: A']),
    '- Nowy rozdział questów\n- Sprawdź mapy\n- Nowe mody: A'
  )
  assert.equal(changelogBody('', ['Zmiany w questach']), '- Zmiany w questach')
  assert.ok(changelogBody('x'.repeat(20_000), []).length < 4100)
})

test('changelog file: one entry per version, newest first, invalid entries dropped, length capped', () => {
  const existing = [
    entry('0.1.0', '2026-12-01'),
    { id: 'broken' },
    entry('0.1.1', '2026-12-20', 'Old title')
  ]
  assert.equal(readChangelog(existing).length, 2)
  assert.deepEqual(readChangelog({ not: 'a list' }), [])

  // A retried publish of 0.1.1 replaces its entry; same-day releases sort by version.
  const updated = upsertChangelog(existing, entry('0.1.1', '2026-12-21', 'New title'))
  assert.deepEqual(
    updated.map((item) => [item.id, item.title]),
    [
      ['0.1.1', 'New title'],
      ['0.1.0', '0.1.0']
    ]
  )
  const sameDay = upsertChangelog(
    [entry('0.1.9', '2026-12-21'), entry('0.1.10', '2026-12-21')],
    entry('0.1.11', '2026-12-21')
  )
  assert.deepEqual(
    sameDay.map((item) => item.id),
    ['0.1.11', '0.1.10', '0.1.9']
  )

  const long = Array.from({ length: 40 }, (_, index) =>
    entry(`0.0.${index}`, `2026-01-${String((index % 28) + 1).padStart(2, '0')}`)
  )
  assert.equal(upsertChangelog(long, entry('1.0.0', '2026-12-21')).length, MAX_CHANGELOG_ENTRIES)

  const text = '[\n  {"zażółć": true}\n]\n'
  assert.equal(textBlobSha(text), gitBlobId(Buffer.from(text, 'utf8')))
})

test('the pack changelog comes before the launcher-config one and wins a shared id', () => {
  const merged = mergeChangelogs(
    [entry('0.1.2', '2026-12-21', 'Pack'), entry('shared', '2026-10-01', 'From pack')],
    [entry('installation-community', '2026-09-30'), entry('shared', '2026-10-01', 'From config')]
  )
  assert.deepEqual(
    merged.map((item) => [item.id, item.title]),
    [
      ['0.1.2', 'Pack'],
      ['shared', 'From pack'],
      ['installation-community', 'installation-community']
    ]
  )
})

test('the pack changelog is read next to the manifest, through the same allowed hosts', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'meow-changelog-'))
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep))
    rmSync(directory, { recursive: true, force: true })
  })
  const requested: string[] = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    requested.push(url)
    if (url.startsWith('https://github.com/'))
      return new Response(null, {
        status: 302,
        headers: { location: 'https://release-assets.githubusercontent.com/changelog' }
      })
    return Response.json([
      entry('0.1.1', '2026-12-21'),
      { id: 'broken' },
      entry('0.1.2', '2026-12-22')
    ])
  }
  const service = new ModpackService(new InstanceService(directory))
  const source = {
    manifestUrl: 'https://github.com/owner/pack/releases/latest/download/manifest.json',
    allowedHosts: ['github.com', 'release-assets.githubusercontent.com']
  }
  const entries = await service.changelog(source)
  assert.deepEqual(requested, [
    'https://github.com/owner/pack/releases/latest/download/changelog.json',
    'https://release-assets.githubusercontent.com/changelog'
  ])
  assert.deepEqual(
    entries.map((item) => item.id),
    ['0.1.2', '0.1.1']
  )

  // A redirect off the allowed hosts and a missing file both fail; the caller keeps its list.
  await assert.rejects(service.changelog({ ...source, allowedHosts: ['github.com'] }))
  globalThis.fetch = async () => new Response('Not Found', { status: 404 })
  await assert.rejects(service.changelog(source), { code: 'DOWNLOAD_FAILED' })
  // Developer mode reads its pack from disk and has no released changelog.
  assert.deepEqual(await service.changelog({ allowedHosts: [], read: () => pack([]) }), [])
})
