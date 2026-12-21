import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import log from 'electron-log/main'
import {
  GitHubClient,
  gitBlobId,
  type TreeChange,
  type TreeEntry
} from '../src/main/github/GitHubClient'
import { GitHubTokenStore } from '../src/main/github/GitHubTokenStore'
import { PackRepoService } from '../src/main/modpack/PackRepoService'
import { PackStudioService } from '../src/main/modpack/PackStudioService'
import { DeveloperPackService } from '../src/main/services/DeveloperPackService'
import { SettingsService } from '../src/main/services/SettingsService'
import { LauncherError } from '../src/main/shared/LauncherError'
import { DEFAULT_DEVELOPER_PACK } from '../src/shared/developer'
import { neoForgeJar } from './helpers/zip'

log.transports.file.level = false
log.transports.console.level = false

const TOKEN = 'github_pat_' + 'A1b2'.repeat(10)

function temporary(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-repo-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}

const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex')

/** An in-memory GitHub repository with the Git database endpoints PackRepoService uses. */
class FakeGitHub {
  blobs = new Map<string, Buffer>()
  trees = new Map<string, Map<string, string>>()
  commits = new Map<string, { tree: string; parent: string | null; message: string }>()
  head = ''
  release: string | null = null
  uploads = 0
  treeRequests: TreeChange[][] = []
  /** Simulates GitHub storing different bytes than were sent. */
  mangle = false

  constructor(files: Record<string, string | Buffer>) {
    this.commit(files, 'init')
  }

  private put(content: Buffer): string {
    const sha = gitBlobId(content)
    this.blobs.set(sha, content)
    return sha
  }

  private saveTree(entries: Map<string, string>): string {
    const sha = sha1(JSON.stringify([...entries].sort()))
    this.trees.set(sha, entries)
    return sha
  }

  /** Someone else pushes a commit with these files changed (null deletes). */
  commit(files: Record<string, string | Buffer | null>, message: string): string {
    const base = this.head ? this.trees.get(this.commits.get(this.head)!.tree)! : new Map()
    const entries = new Map(base)
    for (const [path, content] of Object.entries(files)) {
      if (content === null) entries.delete(path)
      else entries.set(path, this.put(Buffer.isBuffer(content) ? content : Buffer.from(content)))
    }
    const tree = this.saveTree(entries)
    const sha = sha1(`${tree}:${this.head}:${message}`)
    this.commits.set(sha, { tree, parent: this.head || null, message })
    this.head = sha
    return sha
  }

  /** Files on the branch now, as text. */
  files(): Record<string, string> {
    const entries = this.trees.get(this.commits.get(this.head)!.tree)!
    return Object.fromEntries(
      [...entries].map(([path, sha]) => [path, this.blobs.get(sha)!.toString('utf8')])
    )
  }

  client(): Pick<
    GitHubClient,
    | 'repository'
    | 'head'
    | 'commitTree'
    | 'tree'
    | 'blob'
    | 'downloadBlob'
    | 'createBlob'
    | 'createTree'
    | 'createCommit'
    | 'updateBranch'
    | 'latestRelease'
  > {
    return {
      repository: async (repo) => ({ name: repo, private: false, push: true }),
      head: async () => this.head,
      commitTree: async (_repo, commit) => this.commits.get(commit)!.tree,
      tree: async (_repo, sha): Promise<TreeEntry[]> =>
        [...this.trees.get(sha)!].map(([path, blob]) => ({
          path,
          mode: '100644',
          type: 'blob',
          sha: blob,
          size: this.blobs.get(blob)!.length
        })),
      blob: async (_repo, sha) => this.blobs.get(sha)!,
      downloadBlob: async (_repo, sha, destination) => {
        await writeFile(destination, this.blobs.get(sha)!)
      },
      createBlob: async (_repo, path) => {
        this.uploads++
        return this.put(await readFile(path))
      },
      createTree: async (_repo, base, changes: TreeChange[]) => {
        this.treeRequests.push(changes)
        const entries = new Map(this.trees.get(base)!)
        for (const change of changes) {
          if ('content' in change) {
            const content = this.mangle ? change.content + ' ' : change.content
            entries.set(change.path, this.put(Buffer.from(content, 'utf8')))
          } else if (change.sha === null) {
            if (!entries.has(change.path)) throw new Error('deleting a missing file')
            entries.delete(change.path)
          } else {
            if (!this.blobs.has(change.sha)) throw new Error('unknown blob')
            entries.set(change.path, change.sha)
          }
        }
        return this.saveTree(entries)
      },
      createCommit: async (_repo, message, tree, parent) => {
        const sha = sha1(`${tree}:${parent}:${message}`)
        this.commits.set(sha, { tree, parent, message })
        return sha
      },
      updateBranch: async (_repo, _branch, commit) => {
        if (this.commits.get(commit)?.parent !== this.head)
          throw new LauncherError('GITHUB_REJECTED', 'not a fast-forward')
        this.head = commit
      },
      latestRelease: async () => this.release
    }
  }
}

function memoryTokens(persistent: boolean): {
  tokens: GitHubTokenStore
  saved: () => string | null
} {
  let value: string | null = null
  const tokens = new GitHubTokenStore(
    {
      get: () => value,
      set: (_key, next) => {
        value = next
      }
    },
    {
      isEncryptionAvailable: () => persistent,
      encryptString: (text) => Buffer.from(`enc:${text}`),
      decryptString: (buffer) => buffer.toString().replace(/^enc:/, '')
    }
  )
  return { tokens, saved: () => value }
}

function remoteManifest(version: string, files: object[] = []): string {
  return (
    JSON.stringify(
      {
        version,
        minecraft: '1.21.1',
        java: { majorVersion: 21, architecture: 'x64' },
        loader: { type: 'neoforge', version: '21.1.172' },
        files
      },
      null,
      2
    ) + '\n'
  )
}

function repoFixture(t: { after: (callback: () => void) => void }): {
  developer: DeveloperPackService
  github: FakeGitHub
  repo: PackRepoService
  tokens: GitHubTokenStore
  put(path: string, content: string | Buffer): void
  pauses: number[]
} {
  const settings = new SettingsService(temporary(t))
  const developer = new DeveloperPackService(settings)
  developer.generate(DEFAULT_DEVELOPER_PACK)
  settings.setDeveloperMode(true)
  const github = new FakeGitHub({
    'README.md': '# Meow Pack',
    'scripts/build.mjs': '// build',
    'manifest.json': remoteManifest('0.1.0'),
    'overwrite.txt': '',
    'overrides/README.md': 'overrides',
    'overrides/config/a.toml': 'a=1'
  })
  github.release = 'v0.1.0'
  const { tokens } = memoryTokens(true)
  const unused = async (): Promise<never> => {
    throw new Error('Modrinth is not used here')
  }
  const studio = new PackStudioService(developer, {
    search: unused,
    project: unused,
    projects: unused,
    versions: unused,
    version: unused,
    versionsById: unused,
    versionsByHash: unused
  })
  const pauses: number[] = []
  const repo = new PackRepoService({
    developer,
    workspace: developer.workspace,
    studio,
    github: github.client(),
    tokens,
    pause: async (ms) => void pauses.push(ms),
    now: () => new Date(2026, 11, 21, 12)
  })
  const put = (path: string, content: string | Buffer): void => {
    const target = join(developer.workspace.directory, ...path.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return { developer, github, repo, tokens, put, pauses }
}

test('pull replaces the workspace with the branch, keeping a copy of local changes', async (t) => {
  const { developer, github, repo, tokens } = repoFixture(t)
  assert.equal((await repo.status()).token.configured, false)
  assert.equal((await repo.status()).repo, 'luki2428/meow-pack')
  await assert.rejects(repo.setToken('not-a-token'), { code: 'GITHUB_TOKEN_FORMAT' })
  await repo.setToken(TOKEN)
  assert.equal(tokens.get(), TOKEN)

  // The generated local manifest differs from the repository's and was never synced.
  await assert.rejects(repo.pull(), { code: 'LOCAL_CHANGES' })
  const pulled = await repo.pull(true)
  assert.equal(pulled.commit, github.head)
  assert.equal(pulled.version, '0.1.0')
  assert.ok(pulled.backup)
  assert.ok(existsSync(join(pulled.backup!, 'manifest.json')))
  const workspace = developer.workspace
  assert.equal(developer.read().version, '0.1.0')
  assert.equal(readFileSync(join(workspace.overridesDirectory, 'config', 'a.toml'), 'utf8'), 'a=1')
  // Repository files the workspace does not own stay on GitHub only.
  assert.ok(!existsSync(join(workspace.directory, 'README.md')))
  assert.ok(!existsSync(join(workspace.directory, 'scripts')))
  const status = await repo.status()
  assert.equal(status.base?.commit, github.head)
  assert.equal(status.base?.version, '0.1.0')
  assert.deepEqual(status.local, { added: 0, modified: 0, removed: 0 })

  // A clean workspace follows new commits without asking; removed files go away.
  github.commit({ 'overrides/config/b.toml': 'b=1', 'overrides/config/a.toml': null }, 'web')
  const again = await repo.pull()
  assert.equal(again.backup, null)
  assert.equal(again.removed, 1)
  assert.ok(existsSync(join(workspace.overridesDirectory, 'config', 'b.toml')))
  assert.ok(!existsSync(join(workspace.overridesDirectory, 'config', 'a.toml')))
  assert.deepEqual(readdirSync(join(workspace.stateDirectory)).sort(), ['backups', 'sync.json'])
})

test('publish makes one fast-forward commit of the pack files and keeps the rest of the repository', async (t) => {
  const { developer, github, repo, put } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  const base = github.head

  put('overrides/config/a.toml', 'a=2')
  put('overrides/config/b.toml', 'b=1')
  put('overrides/mods/closed.jar', neoForgeJar({ id: 'closed', license: 'All Rights Reserved' }))
  const changes = (await repo.changes()) as {
    files: { added: string[]; modified: string[]; removed: string[] }
  }
  assert.deepEqual(changes.files, {
    added: ['overrides/config/b.toml', 'overrides/mods/closed.jar'],
    modified: ['overrides/config/a.toml'],
    removed: []
  })

  const plan = await repo.prepare()
  assert.equal(plan.head, base)
  assert.deepEqual(plan.version, {
    current: '0.1.0',
    remote: '0.1.0',
    release: '0.1.0',
    suggested: '0.1.1'
  })
  assert.deepEqual(plan.problems, [])
  assert.deepEqual(plan.overwritten, [])
  assert.deepEqual(
    plan.jars.map((jar) => [jar.path, jar.licenseCheck]),
    [['overrides/mods/closed.jar', true]]
  )

  // Someone pushed in the meantime: the plan is stale and GitHub's new file would be replaced.
  github.commit({ 'overrides/config/c.toml': 'c=1' }, 'web edit')
  await assert.rejects(repo.publish({ version: '0.1.1', head: plan.head, local: plan.local }), {
    code: 'REMOTE_CHANGED'
  })
  const fresh = await repo.prepare()
  assert.deepEqual(fresh.overwritten, ['overrides/config/c.toml'])
  assert.deepEqual(fresh.changes.removed, ['overrides/config/c.toml'])
  await assert.rejects(repo.publish({ version: '0.1.0', head: fresh.head, local: fresh.local }), {
    code: 'VERSION_TOO_LOW'
  })
  await assert.rejects(repo.publish({ version: 'local-dev', head: fresh.head, local: fresh.local }))

  const result = await repo.publish({ version: '0.1.1', head: fresh.head, local: fresh.local })
  assert.equal(github.head, result.commit)
  assert.equal(github.commits.get(result.commit)?.parent, fresh.head)
  assert.equal(github.commits.get(result.commit)?.message, 'Paczka 0.1.1')
  const files = github.files()
  assert.equal(files['README.md'], '# Meow Pack')
  assert.equal(files['scripts/build.mjs'], '// build')
  assert.equal(files['overrides/config/a.toml'], 'a=2')
  assert.equal(files['overrides/config/b.toml'], 'b=1')
  assert.equal(files['overrides/config/c.toml'], undefined)
  assert.ok(files['overrides/mods/closed.jar'])
  assert.equal(JSON.parse(files['manifest.json']).version, '0.1.1')
  assert.equal(developer.read().version, '0.1.1')
  assert.deepEqual((await repo.status()).local, { added: 0, modified: 0, removed: 0 })

  // Only the version would change: nothing new for players, so nothing is published.
  github.release = 'v0.1.1'
  const idle = await repo.prepare()
  assert.equal(idle.version.suggested, '0.1.2')
  await assert.rejects(repo.publish({ version: '0.1.2', head: idle.head, local: idle.local }), {
    code: 'NOTHING_TO_PUBLISH'
  })
  assert.equal(developer.read().version, '0.1.1')
})

test('publish ships exactly the reviewed files: text inside the tree, binaries paced, the tree checked', async (t) => {
  const { github, repo, put, pauses } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  put('overrides/config/one.toml', 'one = 1\r\n')
  put('overrides/config/two.json', '\ufeff{"zażółć": true}\n')
  put('overrides/mods/first.jar', neoForgeJar({ id: 'first', license: 'MIT' }))
  put('overrides/mods/second.jar', neoForgeJar({ id: 'second', license: 'MIT' }))
  const plan = await repo.prepare()

  // Edited after the review (for example by the assistant): the plan no longer holds.
  put('overrides/config/one.toml', 'one = 2\r\n')
  await assert.rejects(repo.publish({ version: '0.1.1', head: plan.head, local: plan.local }), {
    code: 'LOCAL_CHANGED'
  })
  assert.equal(github.uploads, 0)

  const fresh = await repo.prepare()
  await repo.publish({ version: '0.1.1', head: fresh.head, local: fresh.local })
  assert.equal(github.uploads, 2)
  assert.deepEqual(pauses, [1000])
  const request = github.treeRequests.at(-1)!
  const entry = (path: string): TreeChange | undefined =>
    request.find((change) => change.path === path)
  assert.ok(entry('overrides/config/one.toml') && 'content' in entry('overrides/config/one.toml')!)
  assert.ok(entry('overrides/config/two.json') && 'content' in entry('overrides/config/two.json')!)
  assert.ok(entry('overrides/mods/first.jar') && 'sha' in entry('overrides/mods/first.jar')!)
  const files = github.files()
  assert.equal(files['overrides/config/one.toml'], 'one = 2\r\n')
  assert.equal(files['overrides/config/two.json'], '\ufeff{"zażółć": true}\n')

  // GitHub storing other bytes than sent stops before the commit.
  github.mangle = true
  put('overrides/config/three.toml', 'three = 3\n')
  const head = github.head
  const third = await repo.prepare()
  await assert.rejects(repo.publish({ version: '0.1.2', head: third.head, local: third.local }), {
    code: 'GITHUB_CHECKSUM'
  })
  assert.equal(github.head, head)
})

test('publish adds the version to changelog.json: the note first, then what changed for players', async (t) => {
  const { developer, github, repo, put } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  // An older entry and a broken one, already on GitHub. The workspace never gets the file.
  github.commit(
    {
      'changelog.json': JSON.stringify([
        { id: '0.1.0', date: '2026-12-01', title: 'Start', body: '- Pierwsza wersja' },
        { id: 'broken' }
      ])
    },
    'web'
  )
  put('overrides/config/ftbquests/quests/chapters/start.snbt', '{}\n')
  put('overrides/mods/closed-1.2.jar', neoForgeJar({ id: 'closed', name: 'Closed Mod' }))
  const manifest = developer.read()
  developer.write({
    ...manifest,
    optional: [{ id: 'maps', name: 'Mapy', description: '', default: false }],
    files: [
      ...manifest.files,
      {
        path: 'mods/map.jar',
        url: 'https://cdn.modrinth.com/data/AAAAAAAA/versions/BBBBBBBB/map.jar',
        sha512: 'a'.repeat(128),
        optional: 'maps'
      }
    ]
  })

  const plan = await repo.prepare()
  assert.deepEqual(plan.changelog, {
    title: 'Nowe mody w paczce',
    lines: [
      'Nowe mody: Closed Mod',
      'Nowe mody opcjonalne do włączenia w zakładce Paczka: Mapy',
      'Zmiany w questach'
    ]
  })
  await repo.publish({
    version: '0.1.1',
    head: plan.head,
    local: plan.local,
    note: 'Nowy rozdział questów\n- Sprawdź mapy'
  })
  const first = JSON.parse(github.files()['changelog.json'])
  assert.deepEqual(first, [
    {
      id: '0.1.1',
      date: '2026-12-21',
      title: 'Nowe mody w paczce',
      body: [
        '- Nowy rozdział questów',
        '- Sprawdź mapy',
        '- Nowe mody: Closed Mod',
        '- Nowe mody opcjonalne do włączenia w zakładce Paczka: Mapy',
        '- Zmiany w questach'
      ].join('\n')
    },
    { id: '0.1.0', date: '2026-12-01', title: 'Start', body: '- Pierwsza wersja' }
  ])
  assert.ok(!existsSync(join(developer.workspace.directory, 'changelog.json')))
  assert.deepEqual((await repo.status()).local, { added: 0, modified: 0, removed: 0 })

  // The developer's title replaces the suggestion; the older entries stay below.
  put('overrides/config/a.toml', 'a=3')
  const next = await repo.prepare()
  await repo.publish({
    version: '0.1.2',
    head: next.head,
    local: next.local,
    title: '  Poprawki konfiguracji '
  })
  const second = JSON.parse(github.files()['changelog.json'])
  assert.deepEqual(
    second.map((entry: { id: string; title: string; body: string }) => [entry.id, entry.title]),
    [
      ['0.1.2', 'Poprawki konfiguracji'],
      ['0.1.1', 'Nowe mody w paczce'],
      ['0.1.0', 'Start']
    ]
  )
  assert.equal(second[0].body, '- Zmiany w konfiguracji modów (1 plik)')
})

test('the first publish without a pull lists every pack file on GitHub it replaces', async (t) => {
  const { developer, github, repo } = repoFixture(t)
  await repo.setToken(TOKEN)
  const plan = await repo.prepare()
  assert.equal(plan.synced, false)
  assert.deepEqual(plan.overwritten, [
    'manifest.json',
    'overrides/README.md',
    'overrides/config/a.toml',
    'overwrite.txt'
  ])
  assert.deepEqual(plan.changes.removed, [
    'overrides/README.md',
    'overrides/config/a.toml',
    'overwrite.txt'
  ])
  assert.equal(plan.version.suggested, '0.1.1')
  await repo.publish({ version: '0.1.1', head: plan.head, local: plan.local })
  const files = github.files()
  assert.deepEqual(Object.keys(files).sort(), [
    'README.md',
    'changelog.json',
    'manifest.json',
    'scripts/build.mjs'
  ])
  assert.equal(JSON.parse(files['manifest.json']).version, '0.1.1')
  assert.equal(developer.read().version, '0.1.1')
  assert.equal((await repo.prepare()).synced, true)
})

test('KubeJS scripts are listed as code; the plan warns about overwrite.txt and the server', async (t) => {
  const { repo, put } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  put('overrides/kubejs/startup_scripts/items.js', "StartupEvents.registry('item', e => {})\n")
  put('overrides/kubejs/server_scripts/recipes.js', 'ServerEvents.recipes(e => {})\n')
  put('overrides/kubejs/assets/kubejs/lang/pl_pl.json', '{}\n')
  const plan = await repo.prepare()
  assert.deepEqual(plan.scripts, [
    'overrides/kubejs/server_scripts/recipes.js',
    'overrides/kubejs/startup_scripts/items.js'
  ])
  assert.ok(plan.warnings.some((warning) => warning.includes('overwrite.txt')))
  assert.ok(plan.warnings.some((warning) => warning.includes('na serwer')))
  put('overwrite.txt', 'kubejs/**\n')
  const protectedPlan = await repo.prepare()
  assert.ok(!protectedPlan.warnings.some((warning) => warning.includes('overwrite.txt')))
})

test('publish refuses packs the repository build would reject', async (t) => {
  const { developer, github, repo, put } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  put('overrides/saves/world/level.dat', 'player data')
  put('overwrite.txt', 'config/missing/*.toml\n')
  const manifest = developer.read()
  developer.write({
    ...manifest,
    files: [
      {
        path: 'config/a.toml',
        url: 'https://cdn.modrinth.com/data/AAAAAAAA/versions/BBBBBBBB/a.toml',
        sha512: 'f'.repeat(128)
      }
    ]
  })
  const plan = await repo.prepare()
  assert.ok(plan.problems.some((problem) => problem.startsWith('overrides/saves')))
  assert.ok(plan.problems.some((problem) => problem.includes('config/missing/*.toml')))
  assert.ok(plan.problems.some((problem) => problem.includes('jednocześnie w manifeście')))
  const head = github.head
  await assert.rejects(repo.publish({ version: '0.2.0', head: plan.head, local: plan.local }), {
    code: 'PUBLISH_BLOCKED'
  })
  assert.equal(github.head, head)
  assert.equal(github.uploads, 0)
})

test('changing the repository forgets the common commit; another branch too', async (t) => {
  const { repo } = repoFixture(t)
  await repo.setToken(TOKEN)
  await repo.pull(true)
  assert.ok((await repo.status()).base)
  await repo.setRepo({ repo: 'luki2428/meow-pack', branch: 'main' })
  assert.ok((await repo.status()).base)
  await repo.setRepo({ repo: 'someone/other-pack', branch: 'main' })
  assert.equal((await repo.status()).base, null)
  await assert.rejects(repo.setRepo({ repo: 'not a repo', branch: 'main' }))
  await assert.rejects(repo.setRepo({ repo: 'a/b', branch: '../main' }))
})

test('the GitHub token is encrypted at rest, or kept only in memory without encryption', () => {
  const encrypted = memoryTokens(true)
  encrypted.tokens.set(` ${TOKEN} `)
  assert.equal(encrypted.tokens.get(), TOKEN)
  assert.ok(!encrypted.saved()?.includes(TOKEN))
  assert.equal(Buffer.from(encrypted.saved()!, 'base64').toString(), `enc:${TOKEN}`)
  encrypted.tokens.clear()
  assert.equal(encrypted.tokens.get(), null)
  assert.equal(encrypted.saved(), null)

  const plain = memoryTokens(false)
  plain.tokens.set(TOKEN)
  assert.equal(plain.tokens.get(), TOKEN)
  assert.equal(plain.saved(), null)
  assert.equal(plain.tokens.persistent, false)
})

test('GitHub client: api.github.com only, bearer token, no redirects, checked blobs, no secrets in errors', async () => {
  const requests: { url: string; init: RequestInit }[] = []
  let answer: () => Response = () => new Response('{}')
  const client = new GitHubClient(
    () => TOKEN,
    'MeowLauncher/test',
    async (url, init) => {
      requests.push({ url: url.href, init })
      return answer()
    }
  )
  answer = () => new Response(JSON.stringify({ object: { sha: 'a'.repeat(40), type: 'commit' } }))
  assert.equal(await client.head('luki2428/meow-pack', 'main'), 'a'.repeat(40))
  const request = requests[0]
  assert.equal(request.url, 'https://api.github.com/repos/luki2428/meow-pack/git/ref/heads/main')
  assert.equal(request.init.redirect, 'error')
  const headers = request.init.headers as Record<string, string>
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`)

  const content = Buffer.from('hello')
  answer = () => new Response(content)
  assert.deepEqual(await client.blob('a/b', gitBlobId(content), 1024), content)
  answer = () => new Response('tampered')
  await assert.rejects(client.blob('a/b', gitBlobId(content), 1024), { code: 'GITHUB_CHECKSUM' })

  for (const [status, code] of [
    [401, 'GITHUB_TOKEN_INVALID'],
    [403, 'GITHUB_FORBIDDEN'],
    [404, 'GITHUB_NOT_FOUND'],
    [422, 'GITHUB_REJECTED'],
    [500, 'GITHUB_FAILED']
  ] as const) {
    answer = () => new Response('{"message":"x"}', { status })
    await assert.rejects(client.head('a/b', 'main'), (error: LauncherError) => {
      assert.equal(error.code, code)
      assert.ok(!error.userMessage.includes(TOKEN))
      return true
    })
  }
  answer = () => {
    throw new TypeError(`fetch failed for Bearer ${TOKEN}`)
  }
  await assert.rejects(client.head('a/b', 'main'), (error: LauncherError) => {
    assert.equal(error.code, 'GITHUB_UNREACHABLE')
    assert.equal(error.cause, undefined)
    return true
  })
  answer = () => new Response('{}', { status: 404 })
  assert.equal(await client.latestRelease('a/b'), null)
  await assert.rejects(client.head('a/b', '../../x'))
  await assert.rejects(client.head('evil.com/x?', 'main'))

  const missing = new GitHubClient(
    () => null,
    'MeowLauncher/test',
    async () => {
      throw new Error('must not be called')
    }
  )
  await assert.rejects(missing.head('a/b', 'main'), { code: 'GITHUB_TOKEN_MISSING' })
})

test('GitHub client: trees from blobs, text and deletions; every upload and download is checked', async (t) => {
  const directory = temporary(t)
  const requests: { url: string; init: RequestInit }[] = []
  let answer: () => Response = () => new Response('{}')
  const client = new GitHubClient(
    () => TOKEN,
    'MeowLauncher/test',
    async (url, init) => {
      requests.push({ url: url.href, init })
      return answer()
    }
  )
  const body = (): Record<string, unknown> => JSON.parse(String(requests.at(-1)!.init.body))

  answer = () => new Response(JSON.stringify({ sha: 'b'.repeat(40) }), { status: 201 })
  await client.createTree('a/b', 'c'.repeat(40), [
    { path: 'overrides/mods/x.jar', sha: 'd'.repeat(40) },
    { path: 'overrides/config/a.toml', content: 'a = 1\n' },
    { path: 'overrides/config/old.toml', sha: null }
  ])
  assert.equal(requests.at(-1)!.init.method, 'POST')
  assert.equal(requests.at(-1)!.url, 'https://api.github.com/repos/a/b/git/trees')
  assert.deepEqual(body(), {
    base_tree: 'c'.repeat(40),
    tree: [
      { path: 'overrides/mods/x.jar', mode: '100644', type: 'blob', sha: 'd'.repeat(40) },
      { path: 'overrides/config/a.toml', mode: '100644', type: 'blob', content: 'a = 1\n' },
      { path: 'overrides/config/old.toml', mode: '100644', type: 'blob', sha: null }
    ]
  })

  const jar = join(directory, 'x.jar')
  const bytes = Buffer.from([0, 1, 2, 255])
  writeFileSync(jar, bytes)
  answer = () => new Response(JSON.stringify({ sha: gitBlobId(bytes) }), { status: 201 })
  assert.equal(await client.createBlob('a/b', jar), gitBlobId(bytes))
  assert.deepEqual(body(), { content: bytes.toString('base64'), encoding: 'base64' })
  answer = () => new Response(JSON.stringify({ sha: 'e'.repeat(40) }), { status: 201 })
  await assert.rejects(client.createBlob('a/b', jar), { code: 'GITHUB_CHECKSUM' })

  const target = join(directory, 'downloaded.jar')
  answer = () => new Response(bytes)
  await client.downloadBlob('a/b', gitBlobId(bytes), target, bytes.length)
  assert.deepEqual(readFileSync(target), bytes)
  assert.equal(
    (requests.at(-1)!.init.headers as Record<string, string>).Accept,
    'application/vnd.github.raw+json'
  )
  rmSync(target)
  answer = () => new Response(Buffer.from([9, 9, 9, 9]))
  await assert.rejects(client.downloadBlob('a/b', gitBlobId(bytes), target, bytes.length), {
    code: 'GITHUB_CHECKSUM'
  })
  answer = () => new Response(bytes)
  await assert.rejects(client.downloadBlob('a/b', gitBlobId(bytes), target, bytes.length + 1), {
    code: 'GITHUB_CHECKSUM'
  })
  assert.ok(!existsSync(target))
  assert.ok(!existsSync(target + '.tmp'))

  answer = () => new Response(JSON.stringify({ object: { sha: 'f'.repeat(40) } }))
  await client.updateBranch('a/b', 'main', 'f'.repeat(40))
  assert.equal(requests.at(-1)!.init.method, 'PATCH')
  assert.equal(requests.at(-1)!.url, 'https://api.github.com/repos/a/b/git/refs/heads/main')
  assert.deepEqual(body(), { sha: 'f'.repeat(40), force: false })
  answer = () => new Response('{}', { status: 429 })
  await assert.rejects(client.updateBranch('a/b', 'main', 'f'.repeat(40)), {
    code: 'GITHUB_RATE_LIMITED'
  })
})
