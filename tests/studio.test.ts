import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import { McpServerService } from '../src/main/mcp/McpServerService'
import { McpTokenStore } from '../src/main/mcp/McpTokenStore'
import type { GameControl } from '../src/main/mcp/gameTools'
import { INSTRUCTIONS, registerLauncherTools } from '../src/main/mcp/launcherTools'
import { GameLogService, gameFiles } from '../src/main/minecraft/GameLogService'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import { ModpackService } from '../src/main/modpack/ModpackService'
import type {
  ModrinthProject,
  ModrinthService,
  ModrinthVersion
} from '../src/main/modpack/ModrinthService'
import { PackIndexService } from '../src/main/modpack/PackIndexService'
import { PackStudioService } from '../src/main/modpack/PackStudioService'
import { ReferencePackService } from '../src/main/modpack/ReferencePackService'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { SettingsService } from '../src/main/services/SettingsService'
import { DEFAULT_DEVELOPER_PACK } from '../src/shared/developer'

log.transports.file.level = false
log.transports.console.level = false

const sha512 = (text: string): string => createHash('sha512').update(text).digest('hex')

function fixture(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-studio-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}

/** A tiny Modrinth: project id → project, plus one NeoForge 1.21.1 version each. */
function fakeModrinth(): {
  modrinth: Pick<
    ModrinthService,
    'search' | 'project' | 'projects' | 'versions' | 'version' | 'versionsById' | 'versionsByHash'
  >
  bodies: Map<string, string>
} {
  const projects: ModrinthProject[] = []
  const versions: ModrinthVersion[] = []
  const bodies = new Map<string, string>()
  const mod = (
    id: string,
    slug: string,
    options: {
      client?: ModrinthProject['client_side']
      requires?: string[]
      incompatible?: string[]
      minecraft?: string
    } = {}
  ): void => {
    projects.push({
      id,
      slug,
      title: slug.toUpperCase(),
      description: `${slug} mod`,
      project_type: 'mod',
      client_side: options.client ?? 'required',
      server_side: 'optional',
      loaders: ['neoforge'],
      game_versions: ['1.21.1'],
      license: { id: 'MIT' }
    })
    const version = `V${id.slice(1)}`
    const body = `${slug}-jar`
    const url = `https://cdn.modrinth.com/data/${id}/versions/${version}/${slug} [1.21.1].jar`
    bodies.set(decodeURIComponent(new URL(url).pathname), body)
    versions.push({
      id: version,
      project_id: id,
      version_number: '1.0.0',
      version_type: 'release',
      date_published: '2026-11-01T00:00:00Z',
      loaders: ['neoforge'],
      game_versions: [options.minecraft ?? '1.21.1'],
      dependencies: [
        ...(options.requires ?? []).map((project) => ({
          project_id: project,
          version_id: null,
          dependency_type: 'required' as const
        })),
        ...(options.incompatible ?? []).map((project) => ({
          project_id: project,
          version_id: null,
          dependency_type: 'incompatible' as const
        }))
      ],
      files: [
        {
          url,
          filename: `${slug} [1.21.1].jar`,
          primary: true,
          size: Buffer.byteLength(body),
          hashes: { sha512: sha512(body) }
        }
      ]
    })
  }
  mod('Paaaaaaa', 'alpha', { requires: ['Pbbbbbbb'] })
  mod('Pbbbbbbb', 'beta', { requires: ['Pccccccc'] })
  mod('Pccccccc', 'gamma')
  mod('Pddddddd', 'server-only', { client: 'unsupported' })
  mod('Peeeeeee', 'old', { minecraft: '1.20.1' })
  mod('Pfffffff', 'rival', { incompatible: ['Paaaaaaa'] })
  const find = (ref: string): ModrinthProject => {
    const project = projects.find((entry) => entry.id === ref || entry.slug === ref)
    if (!project) throw new Error(`unknown ${ref}`)
    return project
  }
  return {
    bodies,
    modrinth: {
      search: async (query) => ({
        total_hits: 1,
        hits: projects
          .filter((project) => project.slug.includes(query))
          .map((project) => ({
            project_id: project.id,
            slug: project.slug,
            title: project.title,
            description: project.description,
            downloads: 1,
            client_side: project.client_side,
            server_side: project.server_side,
            categories: ['neoforge']
          }))
      }),
      project: async (ref) => find(ref),
      projects: async (ids) => ids.map(find),
      versions: async (ref, filter) =>
        versions.filter(
          (version) =>
            version.project_id === find(ref).id && version.game_versions.includes(filter.minecraft)
        ),
      version: async (id) => versions.find((version) => version.id === id)!,
      versionsById: async (ids) => versions.filter((version) => ids.includes(version.id)),
      versionsByHash: async () => new Map()
    }
  }
}

function studioFixture(t: { after: (callback: () => void) => void }): {
  settings: SettingsService
  developer: DeveloperPackService
  studio: PackStudioService
  bodies: Map<string, string>
} {
  const settings = new SettingsService(fixture(t))
  const developer = new DeveloperPackService(settings)
  developer.generate(DEFAULT_DEVELOPER_PACK)
  settings.setDeveloperMode(true)
  const { modrinth, bodies } = fakeModrinth()
  return { settings, developer, studio: new PackStudioService(developer, modrinth), bodies }
}

test('add_mod resolves Modrinth files itself, pulls required dependencies and refuses server-only mods', async (t) => {
  const { developer, studio } = studioFixture(t)
  let changes = 0
  studio.events.on('changed', () => changes++)
  const result = (await studio.addMod({ project: 'alpha', dependencies: true })) as {
    added: { path: string }[]
  }
  assert.deepEqual(
    result.added.map((entry) => entry.path),
    ['mods/alpha _1.21.1_.jar', 'mods/beta _1.21.1_.jar', 'mods/gamma _1.21.1_.jar']
  )
  const manifest = developer.read()
  assert.equal(manifest.files.length, 3)
  for (const file of manifest.files) {
    assert.match(file.url!, /^https:\/\/cdn\.modrinth\.com\/data\//)
    assert.match(file.sha512!, /^[a-f0-9]{128}$/)
    assert.ok(file.size! > 0)
  }
  assert.equal(changes, 1)

  await assert.rejects(studio.addMod({ project: 'server-only', dependencies: true }), {
    code: 'MOD_REFUSED'
  })
  await assert.rejects(studio.addMod({ project: 'old', dependencies: true }), {
    code: 'MOD_REFUSED'
  })
  await assert.rejects(
    studio.addMod({ project: 'gamma', optional: 'missing-group', dependencies: true }),
    { code: 'UNKNOWN_GROUP' }
  )
  assert.equal(developer.read().files.length, 3)
})

test('parallel edits are serialised and none is lost', async (t) => {
  const { developer, studio } = studioFixture(t)
  await Promise.all([
    studio.addMod({ project: 'gamma', dependencies: false }),
    studio.addMod({ project: 'rival', dependencies: false }),
    studio.setInfo({ name: 'Meow Pack', version: '1.2.0' })
  ])
  const manifest = developer.read()
  assert.equal(manifest.files.length, 2)
  assert.equal(manifest.name, 'Meow Pack')
  assert.equal(manifest.version, '1.2.0')
})

test('validate_pack reports missing and incompatible mods; groups and removal keep the manifest valid', async (t) => {
  const { developer, studio } = studioFixture(t)
  await studio.addMod({ project: 'alpha', dependencies: false })
  await studio.addMod({ project: 'rival', dependencies: false })
  const report = (await studio.validate()) as { ok: boolean; problems: { problem: string }[] }
  assert.equal(report.ok, false)
  assert.ok(report.problems.some((entry) => entry.problem.includes('BETA')))
  assert.ok(report.problems.some((entry) => entry.problem.startsWith('Niezgodny')))

  await studio.setOptionalGroup({ id: 'extras', name: 'Dodatki', description: '', default: false })
  await studio.setModGroup({ mod: 'rival', group: 'extras' })
  await assert.rejects(studio.removeOptionalGroup({ id: 'extras' }), { code: 'GROUP_NOT_EMPTY' })
  await studio.removeMod({ mod: 'rival' })
  await studio.removeOptionalGroup({ id: 'extras' })
  await assert.rejects(studio.removeMod({ mod: 'mods/none.jar' }), { code: 'MOD_NOT_FOUND' })
  const manifest = developer.read()
  assert.equal(manifest.optional, undefined)
  assert.deepEqual(
    manifest.files.map((file) => file.path),
    ['mods/alpha _1.21.1_.jar']
  )
  await assert.rejects(studio.setInfo({ neoforge: '20.4.1' }))
  await assert.rejects(studio.setInfo({ version: '../x' }))
  assert.equal(developer.read().loader.type, 'neoforge')
})

test('vanilla packs and untrusted file hosts are refused before anything is written', async (t) => {
  const { developer, studio } = studioFixture(t)
  developer.generate({ loader: 'vanilla', loaderVersion: '' })
  await assert.rejects(studio.addMod({ project: 'gamma', dependencies: true }), {
    code: 'PACK_NO_LOADER'
  })
  const valid = developer.read()
  assert.throws(
    () =>
      developer.write({
        ...valid,
        files: [
          { path: 'mods/evil.jar', url: 'https://evil.example/evil.jar', sha512: sha512('x') }
        ]
      }),
    { code: 'LOCAL_PACK_INVALID' }
  )
  assert.deepEqual(developer.read(), valid)
})

test('developer mode installs the local manifest files with SHA-512 verification', async (t) => {
  const { settings, developer, studio, bodies } = studioFixture(t)
  await studio.addMod({ project: 'gamma', dependencies: false })
  const instances = new InstanceService(
    () => settings.getSettings().installationDirectory,
    developer
  )
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  const requested: string[] = []
  globalThis.fetch = async (url) => {
    const target = new URL(String(url))
    requested.push(target.hostname)
    const body = bodies.get(decodeURIComponent(target.pathname))
    return body === undefined ? new Response('', { status: 404 }) : new Response(body)
  }
  const service = new ModpackService(instances)
  const source = developer.source()
  const manifest = await service.check({ modpack: source }, () => {})
  assert.ok(manifest)
  await service.synchronize({ modpack: source }, manifest, () => {})
  assert.equal(
    readFileSync(join(instances.game('main'), 'mods', 'gamma _1.21.1_.jar'), 'utf8'),
    'gamma-jar'
  )
  assert.ok(instances.game('main').includes(join('instances', 'developer')))
  assert.deepEqual(requested, ['cdn.modrinth.com'])
  assert.equal((await service.inspect(source)).upToDate, true)
})

function call(
  port: number,
  options: { headers?: Record<string, string>; body?: unknown; method?: string; path?: string }
): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const body = options.body === undefined ? undefined : JSON.stringify(options.body)
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: options.path ?? '/mcp',
        method: options.method ?? 'POST',
        headers: {
          host: `127.0.0.1:${port}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...options.headers
        }
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (text += chunk))
        res.on('end', () => done({ status: res.statusCode ?? 0, text }))
      }
    )
    req.on('error', fail)
    req.end(body)
  })
}

/** JSON-RPC result from a JSON or single-event SSE response. */
function rpc(text: string): { result?: Record<string, unknown>; error?: unknown } {
  const data = text.trim().startsWith('{')
    ? text
    : text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5))
        .join('')
  return JSON.parse(data)
}

test('MCP server: developer mode only, loopback with bearer token, no browsers, strict tool inputs', async (t) => {
  const { settings, developer, studio } = studioFixture(t)
  const launches: string[] = []
  const game: GameControl = {
    snapshot: () => ({ state: 'idle' }),
    play: async () => void launches.push('play'),
    stop: () => undefined,
    cancel: () => undefined,
    subscribe: () => () => undefined,
    lastStart: () => undefined
  }
  const gameRoot = mkdtempSync(join(tmpdir(), 'meow-mcp-game-'))
  t.after(() => rmSync(gameRoot, { recursive: true, force: true }))
  const logs = new GameLogService({ gameDirectory: () => gameRoot, assertNoLinks: async () => {} })
  const store = new Map<string, string | null>()
  const tokens = new McpTokenStore(
    { get: (key) => store.get(key) ?? null, set: (key, value) => void store.set(key, value) },
    {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`enc:${value}`),
      decryptString: (value) => value.toString().slice(4)
    }
  )
  const server = new McpServerService({
    version: 'test',
    tokens,
    port: 0,
    instructions: INSTRUCTIONS,
    allowed: () => settings.getSettings().developerMode,
    register: (mcp, onCall) =>
      registerLauncherTools(mcp, onCall, {
        allowed: () => settings.getSettings().developerMode,
        studio,
        workspace: developer.workspace,
        index: new PackIndexService({
          gameDirectory: () => gameRoot,
          overrideMods: () => join(developer.workspace.overridesDirectory, 'mods'),
          minecraft: () => '1.21.1',
          neoforge: () => null,
          manifestMods: () => [],
          assertNoLinks: async () => {}
        }),
        references: new ReferencePackService(developer.workspace, developer),
        game,
        logs,
        gameFiles: gameFiles({ gameDirectory: () => gameRoot, assertNoLinks: async () => {} }),
        changes: async () => ({ base: null }),
        serverPack: async () => ({ mods: [] }),
        preparing: () => false
      })
  })
  t.after(() => void server.stop())

  settings.setDeveloperMode(false)
  await assert.rejects(server.start(), { code: 'MCP_DEVELOPER_ONLY' })
  settings.setDeveloperMode(true)
  await server.start()
  const status = server.status()
  assert.equal(status.running, true)
  const port = Number(new URL(status.url).port)
  const token = tokens.token()
  assert.ok(!JSON.stringify(status).includes(token))
  assert.ok(String(store.get('mcpToken')).length > 0)
  assert.notEqual(store.get('mcpToken'), token)
  assert.ok(server.clientConfig('claude').includes(`Bearer ${token}`))
  assert.ok(server.clientConfig('codex').startsWith('[mcp_servers.meow-launcher]'))

  const auth = { authorization: `Bearer ${token}` }
  const initialize = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' }
    }
  }
  assert.equal((await call(port, { body: initialize })).status, 401)
  assert.equal(
    (await call(port, { body: initialize, headers: { authorization: 'Bearer wrong' } })).status,
    401
  )
  assert.equal(
    (await call(port, { body: initialize, headers: { ...auth, host: 'evil.example:80' } })).status,
    403
  )
  assert.equal(
    (await call(port, { body: initialize, headers: { ...auth, origin: 'https://evil.example' } }))
      .status,
    403
  )
  assert.equal((await call(port, { body: initialize, headers: auth, path: '/other' })).status, 404)
  assert.equal(
    (await call(port, { body: { padding: 'x'.repeat(2 * 1024 * 1024) }, headers: auth })).status,
    413
  )

  const ok = await call(port, { body: initialize, headers: auth })
  assert.equal(ok.status, 200)
  assert.equal((rpc(ok.text).result?.serverInfo as { name: string }).name, 'meow-launcher')
  const session = { ...auth, 'mcp-protocol-version': '2025-06-18' }
  const list = rpc(
    (await call(port, { body: { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers: session }))
      .text
  )
  const names = (list.result?.tools as { name: string }[]).map((tool) => tool.name)
  for (const name of [
    'add_mod',
    'validate_pack',
    'launch_game',
    'read_game_log',
    'stop_game',
    'match_override_mods',
    'write_pack_file',
    'read_reference_file',
    'get_pack_changes',
    'find_items',
    'find_recipes',
    'get_tags',
    'draw_texture',
    'get_server_pack_plan'
  ])
    assert.ok(names.includes(name), name)
  // No generic command, URL or publishing tools; file tools are the scoped pack ones only.
  assert.ok(!names.some((name) => /exec|url|command|shell|publish|push|token/i.test(name)))
  assert.deepEqual(names.filter((name) => /file/i.test(name)).sort(), [
    'delete_pack_file',
    'list_game_files',
    'list_pack_files',
    'list_reference_files',
    'read_game_file',
    'read_pack_file',
    'read_reference_file',
    'search_reference_files',
    'write_pack_file'
  ])
  const annotations = (name: string): Record<string, boolean> =>
    (list.result?.tools as { name: string; annotations: Record<string, boolean> }[]).find(
      (tool) => tool.name === name
    )!.annotations
  assert.equal(annotations('stop_game').destructiveHint, true)
  assert.equal(annotations('read_game_log').readOnlyHint, true)
  assert.equal(annotations('search_mods').openWorldHint, true)
  assert.equal(annotations('launch_game').openWorldHint, false)
  assert.equal(annotations('delete_pack_file').destructiveHint, true)
  assert.equal(annotations('read_reference_file').readOnlyHint, true)
  assert.equal(annotations('write_pack_file').readOnlyHint, false)

  const rejected = rpc(
    (
      await call(port, {
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'add_mod', arguments: { project: 'gamma', url: 'https://evil.example' } }
        },
        headers: session
      })
    ).text
  )
  assert.equal(rejected.result?.isError, true)

  const pack = rpc(
    (
      await call(port, {
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'get_pack', arguments: {} }
        },
        headers: session
      })
    ).text
  )
  assert.notEqual(pack.result?.isError, true)
  assert.equal(server.status().lastCall?.tool, 'get_pack')

  const tool = async (
    id: number,
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<{ isError?: boolean; content: { text: string }[] }> =>
    rpc(
      (
        await call(port, {
          body: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
          headers: session
        })
      ).text
    ).result as { isError?: boolean; content: { text: string }[] }
  const gameLog = await tool(5, 'read_game_log', { level: 'error' })
  assert.notEqual(gameLog.isError, true)
  assert.match(gameLog.content[0].text, /Brak logs\/latest\.log/)
  assert.equal((await tool(6, 'get_game_status', { waitSeconds: 46 })).isError, true)
  assert.equal((await tool(7, 'read_game_log', { path: '../../secret.txt' })).isError, true)
  const written = await tool(20, 'write_pack_file', {
    path: 'config/demo.toml',
    content: 'enabled = true'
  })
  assert.notEqual(written.isError, true)
  const escaped = await tool(21, 'write_pack_file', { path: '../manifest.json', content: '{}' })
  assert.equal(escaped.isError, true)
  const jar = await tool(22, 'write_pack_file', { path: 'mods/evil.jar', content: 'x' })
  assert.equal(jar.isError, true)
  const config = await tool(23, 'read_pack_file', { path: 'config/demo.toml' })
  assert.match(config.content[0].text, /enabled = true/)
  const references = await tool(24, 'list_reference_packs')
  assert.notEqual(references.isError, true)
  const texture = (await tool(25, 'draw_texture', {
    path: 'kubejs/assets/kubejs/textures/item/ruby.png',
    palette: { r: '#9b111e' },
    rows: Array(16).fill('r'.repeat(16))
  })) as unknown as { isError?: boolean; content: { type: string; mimeType?: string }[] }
  assert.notEqual(texture.isError, true)
  assert.deepEqual(
    texture.content.map((part) => part.type),
    ['text', 'image']
  )
  assert.equal(texture.content[1].mimeType, 'image/png')
  const items = await tool(26, 'find_items', { query: 'ruby' })
  assert.equal(items.isError, true)
  assert.match(items.content[0].text, /uruchom raz grę testową/)
  const launched = await tool(8, 'launch_game')
  assert.notEqual(launched.isError, true)
  assert.deepEqual(launches, ['play'])
  settings.setDeveloperMode(false)
  const refused = await tool(9, 'launch_game')
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /Tryb twórcy/)
  assert.deepEqual(launches, ['play'])
  settings.setDeveloperMode(true)

  const previous = tokens.token()
  server.rotateToken()
  assert.notEqual(tokens.token(), previous)
  assert.equal((await call(port, { body: initialize, headers: auth })).status, 401)

  await server.stop()
  assert.equal(server.status().running, false)
})
