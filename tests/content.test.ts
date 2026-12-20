import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { crc32, inflateSync } from 'node:zlib'
import log from 'electron-log/main'
import { GameLogService } from '../src/main/minecraft/GameLogService'
import { PackIndexService, recipeIds } from '../src/main/modpack/PackIndexService'
import { encodePng, enlarge, pixels } from '../src/main/modpack/textures'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { openArchive } from '../src/main/shared/zip'
import { SettingsService } from '../src/main/services/SettingsService'
import { zip } from './helpers/zip'

log.transports.file.level = false
log.transports.console.level = false

function temporary(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-content-'))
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

const json = (value: unknown): string => JSON.stringify(value)

function indexFixture(t: { after: (callback: () => void) => void }): {
  root: string
  game: string
  overrides: string
  index: PackIndexService
} {
  const root = temporary(t)
  const game = join(root, 'game')
  const overrides = join(root, 'overrides-mods')
  put(
    join(game, 'versions', '1.21.1', '1.21.1.jar'),
    zip({
      'assets/minecraft/lang/en_us.json': json({
        'item.minecraft.stick': 'Stick',
        'block.minecraft.stone': 'Stone',
        'item.minecraft.potion.effect.water': 'Water Bottle'
      }),
      'data/minecraft/recipe/stick.json': json({
        type: 'minecraft:crafting_shaped',
        category: 'misc',
        key: { '#': { tag: 'minecraft:planks' } },
        pattern: ['#', '#'],
        result: { count: 4, id: 'minecraft:stick' }
      }),
      'data/minecraft/tags/item/planks.json': json({ values: ['minecraft:oak_planks'] })
    })
  )
  put(
    join(game, 'mods', 'create.jar'),
    zip({
      'assets/create/lang/en_us.json': json({
        'item.create.brass_ingot': 'Brass Ingot',
        'item.create.brass_ingot.tooltip': 'not an item',
        'block.create.brass_block': 'Block of Brass'
      }),
      'assets/create/lang/pl_pl.json': json({ 'item.create.brass_ingot': 'Mosiężna sztabka' }),
      'data/create/recipe/mixing/brass_ingot.json': json({
        type: 'create:mixing',
        ingredients: [{ tag: 'c:ingots/copper' }, { tag: 'c:ingots/zinc' }],
        results: [{ id: 'create:brass_ingot', count: 2 }],
        heat_requirement: 'heated',
        'neoforge:conditions': [{ type: 'neoforge:mod_loaded', modid: 'other' }]
      }),
      'data/create/recipes/legacy_thing.json': json({
        type: 'minecraft:crafting_shapeless',
        ingredients: ['minecraft:stick', 'create:brass_ingot'],
        result: 'create:brass_block'
      }),
      'data/c/tags/item/ingots/brass.json': json({
        values: ['create:brass_ingot', { id: 'other:brass', required: false }]
      })
    })
  )
  put(
    join(overrides, 'extra.jar'),
    zip({ 'assets/extra/lang/en_us.json': json({ 'item.extra.gadget': 'Gadget' }) })
  )
  put(
    join(
      game,
      'libraries',
      'net',
      'neoforged',
      'neoforge',
      '21.1.172',
      'neoforge-21.1.172-universal.jar'
    ),
    zip({ 'data/c/tags/item/ingots/iron.json': json({ values: ['minecraft:iron_ingot'] }) })
  )
  // Large and deflated, like real mod lang files (hundreds of KB).
  const many = Object.fromEntries(
    Array.from({ length: 6000 }, (_, i) => [
      `block.chisel.stone_${i}`,
      `Chiseled Stone Variant ${i}`
    ])
  )
  put(
    join(game, 'mods', 'chisel.jar'),
    zip({ 'assets/chisel/lang/en_us.json': json(many) }, { compress: true })
  )
  const index = new PackIndexService({
    gameDirectory: () => game,
    overrideMods: () => overrides,
    minecraft: () => '1.21.1',
    neoforge: () => '21.1.172',
    manifestMods: () => ['create.jar', 'sodium-neoforge.jar'],
    assertNoLinks: async () => {}
  })
  return { root, game, overrides, index }
}

test('pack index: items with English and Polish names, recipes in both folder layouts, merged tags', async (t) => {
  const { overrides, index } = indexFixture(t)
  const brass = (await index.items({ query: 'brass' })) as {
    items: { id: string; name?: string; pl?: string }[]
    notIndexed?: { count: number; mods: string[] }
  }
  // sodium-neoforge.jar is in the manifest but not installed in the test game yet.
  assert.deepEqual(brass.notIndexed?.mods, ['sodium-neoforge.jar'])
  assert.deepEqual(
    brass.items.map((item) => item.id),
    ['create:brass_block', 'create:brass_ingot']
  )
  assert.deepEqual(brass.items[1], {
    id: 'create:brass_ingot',
    name: 'Brass Ingot',
    pl: 'Mosiężna sztabka'
  })
  const polish = (await index.items({ query: 'mosiężna' })) as { items: { id: string }[] }
  assert.deepEqual(
    polish.items.map((item) => item.id),
    ['create:brass_ingot']
  )
  const stick = (await index.items({ query: 'stick' })) as { items: { id: string }[] }
  assert.equal(stick.items[0].id, 'minecraft:stick')
  const variants = (await index.items({ query: 'variant 5999' })) as {
    total: number
    items: { id: string }[]
  }
  assert.deepEqual(
    variants.items.map((item) => item.id),
    ['chisel:stone_5999']
  )
  const gadget = (await index.items({ query: 'gadget' })) as { items: { id: string }[] }
  assert.deepEqual(
    gadget.items.map((item) => item.id),
    ['extra:gadget']
  )

  const mixing = (await index.recipes({ output: 'create:brass_ingot' })) as {
    recipes: { id: string; type: string; inputs: string[]; json?: string }[]
  }
  assert.equal(mixing.recipes[0].id, 'create:mixing/brass_ingot')
  assert.equal(mixing.recipes[0].type, 'create:mixing')
  assert.deepEqual(mixing.recipes[0].inputs, ['#c:ingots/copper', '#c:ingots/zinc'])
  assert.match(mixing.recipes[0].json ?? '', /heat_requirement/)
  const legacy = (await index.recipes({ id: 'create:legacy_thing' })) as {
    recipes: { outputs: string[]; inputs: string[] }[]
  }
  assert.deepEqual(legacy.recipes[0].outputs, ['create:brass_block'])
  assert.deepEqual(legacy.recipes[0].inputs, ['minecraft:stick', 'create:brass_ingot'])
  const usingStick = (await index.recipes({ uses: 'minecraft:stick' })) as {
    recipes: { id: string }[]
  }
  assert.deepEqual(
    usingStick.recipes.map((recipe) => recipe.id),
    ['create:legacy_thing']
  )
  const planks = (await index.recipes({ uses: '#minecraft:planks' })) as {
    recipes: { id: string }[]
  }
  assert.deepEqual(
    planks.recipes.map((recipe) => recipe.id),
    ['minecraft:stick']
  )
  await assert.rejects(index.recipes({ output: 'a:b', uses: 'c:d' }), { code: 'INVALID_INPUT' })

  const tagged = async (input: { tag?: string; item?: string }): Promise<object> => {
    const { notIndexed, ...rest } = (await index.tags(input)) as Record<string, unknown>
    assert.ok(notIndexed)
    return rest
  }
  assert.deepEqual(await tagged({ tag: 'c:ingots/brass' }), {
    tag: '#c:ingots/brass',
    values: ['create:brass_ingot', 'other:brass']
  })
  assert.deepEqual(await tagged({ tag: '#c:ingots/iron' }), {
    tag: '#c:ingots/iron',
    values: ['minecraft:iron_ingot']
  })
  assert.deepEqual(await tagged({ item: 'create:brass_ingot' }), {
    item: 'create:brass_ingot',
    tags: ['#c:ingots/brass']
  })

  // A changed JAR is read again; an unchanged one comes from the cache.
  put(
    join(overrides, 'extra.jar'),
    zip({
      'assets/extra/lang/en_us.json': json({
        'item.extra.gadget': 'Gadget',
        'item.extra.widget': 'Widget'
      })
    })
  )
  const widget = (await index.items({ query: 'widget' })) as { items: { id: string }[] }
  assert.deepEqual(
    widget.items.map((item) => item.id),
    ['extra:widget']
  )
})

test('pack index asks for a first launch when nothing is installed yet', async (t) => {
  const root = temporary(t)
  const index = new PackIndexService({
    gameDirectory: () => join(root, 'game'),
    overrideMods: () => join(root, 'mods'),
    minecraft: () => '1.21.1',
    neoforge: () => '21.1.172',
    manifestMods: () => ['create.jar', 'sodium-neoforge.jar'],
    assertNoLinks: async () => {}
  })
  await assert.rejects(index.items({ query: 'stone' }), { code: 'INDEX_EMPTY' })
})

test('recipe ids: results apart from ingredients, conditions and patterns ignored', () => {
  assert.deepEqual(
    recipeIds({
      type: 'minecraft:smelting',
      ingredient: { item: 'minecraft:raw_iron' },
      result: { id: 'minecraft:iron_ingot' },
      experience: 0.7
    }),
    {
      type: 'minecraft:smelting',
      outputs: ['minecraft:iron_ingot'],
      inputs: ['minecraft:raw_iron']
    }
  )
  assert.deepEqual(recipeIds('not a recipe'), { type: 'unknown', outputs: [], inputs: [] })
})

test('textures: drawn pixels become a valid RGBA PNG; bad art is refused with a reason', () => {
  const palette = { r: '#ff0000', g: '#00ff0080' }
  const rows = Array.from({ length: 16 }, (_, y) =>
    y === 0 ? 'rg' + '.'.repeat(14) : '.'.repeat(16)
  )
  const image = pixels({ palette, rows })
  assert.deepEqual([...image.rgba.subarray(0, 12)], [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 0, 0])

  const png = encodePng(image)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks: { type: string; data: Buffer }[] = []
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.subarray(at + 4, at + 8).toString('ascii')
    const data = png.subarray(at + 8, at + 8 + length)
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(png.subarray(at + 4, at + 8 + length)))
    chunks.push({ type, data })
    at += 12 + length
  }
  assert.deepEqual(
    chunks.map((chunk) => chunk.type),
    ['IHDR', 'IDAT', 'IEND']
  )
  const header = chunks[0].data
  assert.deepEqual(
    [header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9]],
    [16, 16, 8, 6]
  )
  const raw = inflateSync(chunks[1].data)
  assert.equal(raw.length, (16 * 4 + 1) * 16)
  assert.equal(raw[0], 0)
  assert.deepEqual(raw.subarray(1, 1 + 64), image.rgba.subarray(0, 64))

  const big = enlarge(image, 16)
  assert.equal(big.width, 256)
  assert.deepEqual([...big.rgba.subarray(15 * 4, 16 * 4)], [255, 0, 0, 255])
  assert.deepEqual([...big.rgba.subarray(16 * 4, 17 * 4)], [0, 255, 0, 128])

  const fail = (art: { palette: Record<string, string>; rows: string[] }): void =>
    assert.throws(() => pixels(art), { code: 'TEXTURE_INVALID' })
  fail({ palette, rows: rows.slice(1) })
  fail({ palette, rows: [...rows.slice(1), 'r'.repeat(15)] })
  fail({ palette, rows: [...rows.slice(1), 'x'.repeat(16)] })
  fail({ palette: { r: 'red' }, rows })
  fail({ palette: { '.': '#000000', r: '#ff0000' }, rows })
  fail({ palette: { rr: '#ff0000' }, rows })
})

test('textures are written only under kubejs/assets/<namespace>/textures', async (t) => {
  const settings = new SettingsService(temporary(t))
  const developer = new DeveloperPackService(settings)
  const workspace = developer.workspace
  const png = encodePng(pixels({ palette: { r: '#ff0000' }, rows: Array(16).fill('r'.repeat(16)) }))
  assert.deepEqual(
    await workspace.writeTexture('kubejs/assets/kubejs/textures/item/ruby.png', png),
    {
      path: 'kubejs/assets/kubejs/textures/item/ruby.png',
      bytes: png.length,
      created: true
    }
  )
  const saved = readFileSync(
    join(workspace.overridesDirectory, 'kubejs', 'assets', 'kubejs', 'textures', 'item', 'ruby.png')
  )
  assert.deepEqual(saved, png)
  for (const path of [
    'kubejs/textures/item/ruby.png',
    'config/ruby.png',
    'mods/ruby.png',
    'kubejs/assets/kubejs/textures/item/ruby.txt',
    'kubejs/assets/kubejs/textures/item/Ruby.png',
    'kubejs/assets/../textures/item/ruby.png',
    'kubejs/assets/kubejs/textures/../../../../mods/x.png'
  ])
    await assert.rejects(workspace.writeTexture(path, png), { code: 'INVALID_PATH' }, path)
})

test('KubeJS logs: fixed files, its own level format, redacted like the game log', async (t) => {
  const game = temporary(t)
  put(
    join(game, 'logs', 'kubejs', 'server.log'),
    [
      '[12:00:01] [INIT] KubeJS 2101.7.2',
      '[12:00:02] [INFO] Loaded 3/3 KubeJS server scripts',
      '[12:00:02] [WARN] recipes.js#3: Deprecated method',
      "[12:00:03] [ERROR] ! recipes.js#5: Item 'create:brass' not found --accessToken abc123",
      '[12:00:03] [ERROR] ! \tat recipes.js:5'
    ].join('\n')
  )
  const logs = new GameLogService({ gameDirectory: () => game, assertNoLinks: async () => {} })
  const errors = await logs.latestLog({ file: 'kubejs_server', level: 'error', lines: 50 })
  assert.match(errors, /^logs\/kubejs\/server\.log/)
  assert.match(errors, /Item 'create:brass' not found/)
  assert.match(errors, /at recipes\.js:5/)
  assert.doesNotMatch(errors, /Deprecated|Loaded|abc123/)
  const warnings = await logs.latestLog({ file: 'kubejs_server', level: 'warn', lines: 50 })
  assert.match(warnings, /Deprecated method/)
  assert.doesNotMatch(warnings, /Loaded 3\/3/)
  assert.match(
    await logs.latestLog({ file: 'kubejs_client', level: 'all', lines: 10 }),
    /Brak logs\/kubejs\/client\.log/
  )
})

test('ZIP reader: entries checked by size and CRC; forged sizes never become allocations', async (t) => {
  const root = temporary(t)
  const path = join(root, 'pack.zip')
  const text = 'speed = 3\n'.repeat(5000)
  put(path, zip({ 'config/a.toml': text, 'config/b.toml': 'b = 1\n' }, { compress: true }))
  const archive = await openArchive(path)
  try {
    const [a, b] = archive.entries
    assert.equal((await archive.read(a, 1024 * 1024)).toString('utf8'), text)
    assert.equal((await archive.read(b, 1024)).toString('utf8'), 'b = 1\n')
    await assert.rejects(archive.read(a, 100), /too large/)
  } finally {
    await archive.close()
  }

  // A central directory claiming a 1.5 GB deflated entry, and an entry with a wrong CRC: both are
  // refused (by the listing or by the read) before anything is allocated or returned.
  const deflated = zip({ 'config/a.toml': 'a = 1\n' }, { compress: true })
  const huge = Buffer.from(deflated)
  huge.writeUInt32LE(1_500_000_000, huge.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 20)
  put(join(root, 'huge.zip'), huge)
  const stored = zip({ 'config/a.toml': 'a = 1\n' })
  const bad = Buffer.from(stored)
  bad.writeUInt32LE(0x12345678, bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 16)
  put(join(root, 'bad.zip'), bad)
  for (const name of ['huge.zip', 'bad.zip'])
    await assert.rejects(async () => {
      const forged = await openArchive(join(root, name))
      try {
        await forged.read(forged.entries[0], 1024 * 1024)
      } finally {
        await forged.close()
      }
    }, name)
})
