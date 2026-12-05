import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import type { ResolvedVersion } from '@xmcl/core'
import {
  createGameControl,
  describeGame,
  launchGame,
  settle,
  stopGame,
  type GameControl
} from '../src/main/mcp/gameTools'
import { filterLog, GameLogService, redactGameLine } from '../src/main/minecraft/GameLogService'
import { GameProcessService } from '../src/main/minecraft/GameProcessService'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import { MinecraftService } from '../src/main/minecraft/MinecraftService'
import { createOfflineAccount } from '../src/main/services/OfflineAccount'
import { LauncherError } from '../src/main/shared/LauncherError'
import type { GameSnapshot } from '../src/shared/game'

log.transports.file.level = false
log.transports.console.level = false

function fakeGame(
  initial: GameSnapshot,
  play: () => Promise<void> = async () => {}
): { control: GameControl; set(next: GameSnapshot): void; calls: string[] } {
  const events = new EventEmitter()
  const calls: string[] = []
  let current = initial
  return {
    calls,
    set(next) {
      current = next
      events.emit('state', next)
    },
    control: {
      snapshot: () => current,
      play: () => {
        calls.push('play')
        return play()
      },
      stop: () => void calls.push('stop'),
      cancel: () => void calls.push('cancel'),
      subscribe: (listener) => {
        events.on('state', listener)
        return () => void events.off('state', listener)
      },
      lastStart: () => undefined
    }
  }
}

async function instance(t: { after: (callback: () => Promise<void>) => void }): Promise<{
  game: string
  logs: GameLogService
}> {
  const root = await mkdtemp(join(tmpdir(), 'meow-game-log-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const instances = new InstanceService(root)
  const game = instances.game('main')
  await mkdir(join(game, 'logs'), { recursive: true })
  const logs = new GameLogService({
    gameDirectory: () => instances.game('main'),
    assertNoLinks: (path) => instances.assertNoLinks(path)
  })
  return { game, logs }
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

test('game log lines lose tokens and account identifiers', () => {
  const line = redactGameLine(
    '[main/INFO]: args --username Kot --uuid 0f1e2d3c --accessToken eyJhbGciOi.secret --xuid 2535 --clientId abc=='
  )
  assert.ok(!/eyJhbGciOi|0f1e2d3c|2535|abc==/.test(line), line)
  assert.match(line, /--username Kot/)
  assert.match(redactGameLine('Authorization: Bearer abc.def'), /Bearer \[REDACTED\]/)
  assert.ok(redactGameLine('x'.repeat(5000)).length < 2100)
})

test('log filter keeps errors with their stack traces', () => {
  const lines = [
    '[10:00:00] [main/INFO] [loader/]: Loading 40 mods',
    '[10:00:01] [main/WARN] [mixin/]: Reference map not found',
    '[10:00:02] [main/ERROR] [fml/]: Failed to load mod sodium',
    'java.lang.NoClassDefFoundError: net/example/Missing',
    '\tat net.example.Mod.<init>(Mod.java:10)',
    'Caused by: java.lang.ClassNotFoundException: net.example.Missing',
    '\t... 12 more',
    '[10:00:03] [main/INFO] [minecraft/]: Done'
  ]
  assert.deepEqual(filterLog(lines, 'error'), lines.slice(2, 7))
  assert.deepEqual(filterLog(lines, 'warn'), lines.slice(1, 7))
  assert.deepEqual(filterLog(lines, 'all', 'SODIUM'), [lines[2]])
  assert.equal(filterLog(lines, 'all').length, lines.length)
})

test('latest.log is read from the end of the instance log only', async (t) => {
  const { game, logs } = await instance(t)
  assert.match(await logs.latestLog({ lines: 10, level: 'all' }), /Brak logs\/latest\.log/)
  const lines = Array.from({ length: 400 }, (_, index) => `[main/INFO]: line ${index}`)
  lines[390] = '[main/ERROR]: crash --accessToken tajny123'
  await writeFile(join(game, 'logs', 'latest.log'), lines.join('\r\n') + '\r\n')
  const tail = await logs.latestLog({ lines: 5, level: 'all' })
  assert.match(tail, /Pokazano linii od końca: 5 /)
  assert.match(tail, /line 399$/)
  assert.ok(!tail.includes('line 394'))
  const errors = await logs.latestLog({ lines: 50, level: 'error' })
  assert.match(errors, /--accessToken \[REDACTED\]/)
  assert.ok(!errors.includes('tajny123'))
  assert.ok(!errors.includes('line 391'))
})

test('a large latest.log is read from its last 2 MB', async (t) => {
  const { game, logs } = await instance(t)
  const filler = 'x'.repeat(1023) + '\n'
  await writeFile(
    join(game, 'logs', 'latest.log'),
    'FIRST LINE\n' + filler.repeat(3 * 1024) + '[main/INFO]: last line\n'
  )
  const text = await logs.latestLog({ lines: 2, level: 'all' })
  assert.match(text, /last line$/)
  assert.ok(!text.includes('FIRST LINE'))
})

test('crash report: the newest one is returned, its start only', async (t) => {
  const { game, logs } = await instance(t)
  assert.match(await logs.crashReport({ lines: 20 }), /Brak raportów crasha/)
  const reports = join(game, 'crash-reports')
  await mkdir(reports)
  const older = join(reports, 'crash-2026-01-01_10.00.00-client.txt')
  await writeFile(older, '---- old ----\n')
  const body = ['---- Minecraft Crash Report ----', 'Description: Mod loading error', '']
  await writeFile(
    join(reports, 'crash-2026-01-02_10.00.00-client.txt'),
    [...body, ...Array.from({ length: 300 }, (_, index) => `detail ${index}`)].join('\n')
  )
  await writeFile(join(reports, 'notes.txt'), 'not a crash report')
  const now = Date.now() / 1000
  await utimes(older, now - 100, now - 100)
  const report = await logs.crashReport({ lines: 20 })
  assert.match(report, /crash-2026-01-02_10\.00\.00-client\.txt · .* · raportów: 2/)
  assert.match(report, /Mod loading error/)
  assert.ok(!report.includes('detail 30'))
  assert.ok(!report.includes('old'))
  assert.ok(!report.includes('Uwaga'))
  // A report written before the last game start belongs to an earlier run.
  const stale = await logs.crashReport({ lines: 20, since: Date.now() + 60_000 })
  assert.match(stale, /Uwaga: raport jest starszy niż ostatnie uruchomienie gry/)
})

test('game logs refuse a linked folder', { skip: process.platform === 'win32' }, async (t) => {
  const { game, logs } = await instance(t)
  const outside = await mkdtemp(join(tmpdir(), 'meow-outside-'))
  t.after(() => rm(outside, { recursive: true, force: true }))
  await writeFile(join(outside, 'latest.log'), 'secret')
  await rm(join(game, 'logs'), { recursive: true })
  await symlink(outside, join(game, 'logs'))
  await assert.rejects(logs.latestLog({ lines: 10, level: 'all' }), { code: 'INVALID_PATH' })
})

test('launch_game reports an immediate failure and returns while preparation goes on', async () => {
  const refused = fakeGame({ state: 'idle' }, async () => {
    throw new LauncherError('INVALID_ACCOUNT', 'Wybierz konto przed uruchomieniem gry.')
  })
  await assert.rejects(launchGame(refused.control, 200), { code: 'INVALID_ACCOUNT' })

  let fail: (error: Error) => void = () => {}
  const slow = fakeGame({ state: 'idle' }, () => new Promise<void>((_, reject) => (fail = reject)))
  const pending = launchGame(slow.control, 50)
  slow.set({
    state: 'installing-java',
    progress: { stage: 'java', message: 'Java', progress: 41.6 }
  })
  const result = await pending
  assert.equal(result.state, 'installing-java')
  assert.deepEqual(result.progress, { message: 'Java', percent: 42 })
  assert.equal(result.launched, true)
  assert.deepEqual(slow.calls, ['play'])
  // A later failure is in the game state; it must not become an unhandled rejection.
  fail(new LauncherError('JAVA_DOWNLOAD_FAILED', 'Nie udało się pobrać Javy.'))
  await tick()
})

test('get_game_status waits for the end of the current phase only', async () => {
  const game = fakeGame({ state: 'updating-modpack' })
  const waiting = settle(game.control, 5)
  let settled = false
  void waiting.then(() => (settled = true))
  game.set({ state: 'installing-java' })
  game.set({ state: 'launching' })
  await tick()
  assert.equal(settled, false)
  game.set({ state: 'running', pid: 10, startedAt: Date.now() - 65_000 })
  await waiting
  const running = describeGame(game.control.snapshot())
  assert.equal(running.state, 'running')
  assert.ok(Number(running.runningSeconds) >= 64)
  assert.match(String(running.hint), /read_game_log/)

  const exit = settle(game.control, 5)
  // stop_game kills the process: on Windows that is exit code 1, but it is no crash.
  game.set({ state: 'stopped', exitCode: 1 })
  await exit
  const stopped = describeGame(game.control.snapshot())
  assert.equal(stopped.exitCode, 1)
  assert.doesNotMatch(String(stopped.hint), /read_crash_report/)
  const crashed = describeGame({
    state: 'error',
    exitCode: -1,
    error: { code: 'MINECRAFT_CRASH', message: 'Minecraft zakończył działanie z kodem -1.' }
  })
  assert.match(String(crashed.hint), /awarii.*read_crash_report/)

  const started = Date.now()
  await settle(fakeGame({ state: 'idle' }).control, 5)
  await settle(fakeGame({ state: 'preparing' }).control, 0)
  assert.ok(Date.now() - started < 1000)
  const timeout = Date.now()
  await settle(fakeGame({ state: 'preparing' }).control, 0.1)
  assert.ok(Date.now() - timeout >= 90)
})

test('stop_game ends the game, cancels preparation, never acts on nothing', () => {
  const running = fakeGame({ state: 'running', pid: 1 })
  assert.equal(stopGame(running.control), 'Zatrzymano grę.')
  const preparing = fakeGame({ state: 'installing-minecraft' })
  assert.match(stopGame(preparing.control), /Anulowano/)
  const launching = fakeGame({ state: 'launching' })
  assert.match(stopGame(launching.control), /startuje/)
  const idle = fakeGame({ state: 'stopped', exitCode: 0 })
  assert.match(stopGame(idle.control), /nie działa/)
  assert.deepEqual(
    [running.calls, preparing.calls, launching.calls, idle.calls],
    [['stop'], ['cancel'], [], []]
  )
  assert.deepEqual(describeGame({ state: 'error', error: { code: 'X', message: 'Brak Javy' } }), {
    state: 'error',
    error: 'Brak Javy',
    hint: 'Przygotowanie gry nie powiodło się, zobacz pole error. Popraw paczkę i uruchom ponownie.'
  })
})

class FakeChild extends EventEmitter {
  readonly pid = 4242
  kill(): boolean {
    setImmediate(() => this.emit('close', 1, null))
    return true
  }
}

test('launcher adapter: preparing, running, a requested stop is no crash, a crash is', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'meow-game-control-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const processes = new GameProcessService()
  const account = createOfflineAccount('Steve')
  const children: FakeChild[] = []
  let java = Promise.withResolvers<void>()
  const minecraft = new MinecraftService(
    new InstanceService(root),
    { getValidMinecraftSession: async () => ({ account, accessToken: 'token' }) },
    {
      ensureRuntime: async () => {
        await java.promise
        return 'java.exe'
      }
    },
    {
      ensureMinecraftInstalled: async () => ({}) as ResolvedVersion,
      ensureLoaderInstalled: async () => '1.21.1'
    },
    {
      launch: async (_options, _session, _java, _game, _version, update) => {
        const child = new FakeChild()
        children.push(child)
        processes.monitor(child as unknown as ChildProcess, ['token'], update)
      }
    },
    processes
  )
  const options = { accountId: account.id, instanceId: 'main', minMemoryMb: 512, maxMemoryMb: 1024 }
  const game = createGameControl(minecraft, () => ({
    play: () => minecraft.launch(options),
    stop: () => assert.ok(minecraft.stop()),
    cancel: () => minecraft.cancelInstallation()
  }))
  assert.equal(game.lastStart(), undefined)

  const launched = await launchGame(game, 300)
  assert.equal(launched.state, 'installing-java')
  await assert.rejects(launchGame(game, 300), { code: 'GAME_ALREADY_RUNNING' })
  const started = settle(game, 5)
  java.resolve()
  await started
  assert.equal(game.snapshot().state, 'running')
  const firstStart = game.lastStart()
  assert.ok(firstStart && firstStart <= Date.now())

  const stopping = settle(game, 5)
  assert.equal(stopGame(game), 'Zatrzymano grę.')
  await stopping
  const stopped = describeGame(game.snapshot())
  assert.equal(stopped.state, 'stopped')
  assert.doesNotMatch(String(stopped.hint), /uległa awarii/)

  java = Promise.withResolvers<void>()
  await launchGame(game, 300)
  java.resolve()
  await settle(game, 5)
  assert.equal(game.snapshot().state, 'running')
  assert.ok(Number(game.lastStart()) >= firstStart)
  const exit = settle(game, 5)
  children[1].emit('close', 1, null)
  await exit
  const crashed = describeGame(game.snapshot())
  assert.equal(crashed.state, 'error')
  assert.match(String(crashed.hint), /uległa awarii/)
})
