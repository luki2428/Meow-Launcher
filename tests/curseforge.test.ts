import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CurseForgeService } from '../src/main/modpack/CurseForgeService'
import { manifestSchema } from '../src/main/modpack/manifest'

const reference = { projectId: 12, fileId: 34 }
const project = { id: 12, gameId: 432, allowModDistribution: true }
const file = {
  id: 34,
  modId: 12,
  gameId: 432,
  isAvailable: true,
  downloadUrl: 'https://edge.forgecdn.net/files/mod.jar'
}

test('CurseForge authenticates requests and resolves pinned Minecraft files', async (t) => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    requests.push(String(url))
    assert.equal(new Headers(options.headers).get('x-api-key'), 'test-key')
    return Response.json({ data: requests.length === 1 ? project : file })
  })
  const result = await new CurseForgeService(() => 'test-key').resolve(reference)
  assert.equal(result.url, file.downloadUrl)
  assert.equal(result.headers['x-api-key'], 'test-key')
  assert.deepEqual(requests, [
    'https://api.curseforge.com/v1/mods/12',
    'https://api.curseforge.com/v1/mods/12/files/34'
  ])
})

test('CurseForge rejects missing key without network access', async () => {
  await assert.rejects(new CurseForgeService(() => undefined).resolve(reference), {
    code: 'CURSEFORGE_KEY_MISSING'
  })
})

test('CurseForge respects author restrictions and validates remote metadata', async (t) => {
  for (const [remoteProject, remoteFile, code] of [
    [{ ...project, allowModDistribution: false }, file, 'CURSEFORGE_UNAVAILABLE'],
    [project, { ...file, downloadUrl: null }, 'CURSEFORGE_UNAVAILABLE'],
    [project, { ...file, isAvailable: false }, 'CURSEFORGE_UNAVAILABLE'],
    [project, { ...file, id: 99 }, 'CURSEFORGE_REQUEST_FAILED'],
    [{ ...project, gameId: 1 }, file, 'CURSEFORGE_REQUEST_FAILED'],
    [project, { ...file, downloadUrl: 'https://evil.example/mod.jar' }, 'CURSEFORGE_REQUEST_FAILED']
  ] as const) {
    let calls = 0
    const mock = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ data: ++calls === 1 ? remoteProject : remoteFile })
    )
    await assert.rejects(new CurseForgeService(() => 'test-key').resolve(reference), { code })
    if (remoteProject.allowModDistribution === false) assert.equal(calls, 1)
    mock.mock.restore()
  }
})

test('authenticated API redirects cannot leak the key to another host', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })
  })
  await assert.rejects(new CurseForgeService(() => 'test-key').resolve(reference), {
    code: 'CURSEFORGE_REQUEST_FAILED'
  })
  assert.equal(calls, 1)
})

test('manifest requires exactly one source and keeps SHA-256 mandatory', () => {
  const entry = { path: 'mods/a.jar', sha256: 'a'.repeat(64), curseforge: reference }
  const parse = (value: unknown): boolean =>
    manifestSchema.safeParse({
      version: '1',
      minecraft: '1.21.1',
      loader: { type: 'vanilla' },
      files: [value]
    }).success
  assert.equal(parse(entry), true)
  assert.equal(parse({ ...entry, url: 'https://example.com/a' }), false)
  assert.equal(parse({ ...entry, curseforge: undefined }), false)
  assert.equal(parse({ ...entry, sha256: undefined }), false)
  assert.equal(parse({ ...entry, curseforge: { projectId: -1, fileId: 34 } }), false)
})
