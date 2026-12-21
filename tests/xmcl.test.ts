import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DownloadMultipleTask, DownloadTask } from '@xmcl/installer'
import { INSTALL_STALLED, runXmclTask } from '../src/main/minecraft/XmclTaskRunner'
import { LauncherError } from '../src/main/shared/LauncherError'
import { join, resolve } from 'node:path'
import { task } from '@xmcl/task'

test('installation cancellation waits for writes and does not retry', async () => {
  const controller = new AbortController()
  let writing = false
  let attempts = 0
  class Slow extends DownloadTask {
    protected async process(): Promise<void> {
      writing = true
      controller.abort()
      await new Promise((resolve) => setTimeout(resolve, 30))
      writing = false
    }
  }
  const game = resolve('out/tests/download-fixture')
  await assert.rejects(
    runXmclTask(
      () => {
        attempts++
        return new Slow({
          destination: join(game, 'cancel.jar'),
          url: 'https://libraries.minecraft.net/cancel.jar'
        })
      },
      game,
      'minecraft',
      () => {},
      controller.signal
    )
  )
  assert.equal(writing, false)
  assert.equal(attempts, 1)
})

test('retry waits for sibling writes after an early dependency failure', async () => {
  const game = resolve('out/tests/download-fixture')
  let attempt = 0
  let writing = false
  class Failing extends DownloadTask {
    protected async process(): Promise<void> {
      if (attempt === 1) throw new Error('Transient')
    }
  }
  class Slow extends DownloadTask {
    protected async process(): Promise<void> {
      writing = true
      await new Promise((resolve) => setTimeout(resolve, 20))
      writing = false
    }
  }
  await runXmclTask(
    () => {
      assert.equal(writing, false)
      attempt++
      return task('dependencies', async function () {
        await Promise.all([
          this.yield(
            new Failing({
              destination: join(game, 'first.jar'),
              url: 'https://libraries.minecraft.net/first.jar'
            })
          ),
          this.yield(
            new Slow({
              destination: join(game, 'second.jar'),
              url: 'https://libraries.minecraft.net/second.jar'
            })
          )
        ])
      })
    },
    game,
    'minecraft',
    () => {}
  )
  assert.equal(attempt, 2)
})

test('version-pinned XMCL adapter injects pending files before downloads and retries failures', async () => {
  const game = resolve('out/tests/download-fixture')
  let attempts = 0
  class Probe extends DownloadTask {
    protected async process(): Promise<void> {
      assert.equal(this.options.pendingFile, join(game, 'client.jar.tmp'))
      if (++attempts < 2) throw new Error('Transient network failure')
    }
  }
  await runXmclTask(
    () =>
      new Probe({
        destination: join(game, 'client.jar'),
        url: 'https://piston-data.mojang.com/client.jar'
      }),
    game,
    'minecraft',
    () => {}
  )
  assert.equal(attempts, 2)
})
test('XMCL adapter rejects HTTP and destinations outside the game directory before download', async () => {
  const game = resolve('out/tests/download-fixture')
  let processed = false
  class Probe extends DownloadTask {
    protected async process(): Promise<void> {
      processed = true
    }
  }
  for (const options of [
    { destination: join(game, 'client.jar'), url: 'http://piston-data.mojang.com/client.jar' },
    {
      destination: resolve(game, '../escape.jar'),
      url: 'https://piston-data.mojang.com/client.jar'
    }
  ])
    await assert.rejects(
      runXmclTask(
        () => new Probe(options),
        game,
        'minecraft',
        () => {}
      )
    )
  assert.equal(processed, false)
})

test('all downloads of one installation share one connection pool, closed afterwards', async () => {
  const game = resolve('out/tests/download-fixture')
  const seen: unknown[] = []
  class One extends DownloadTask {
    protected async process(): Promise<void> {
      seen.push(this.options.dispatcher)
    }
  }
  class Many extends DownloadMultipleTask {
    protected async process(): Promise<void> {
      for (const options of this.options) seen.push(options.dispatcher)
    }
  }
  const asset = (hash: string): { destination: string; url: string } => ({
    destination: join(game, 'assets', 'objects', hash.slice(0, 2), hash),
    url: `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`
  })
  await runXmclTask(
    () =>
      task('install', async function () {
        await this.yield(
          new One({
            destination: join(game, 'client.jar'),
            url: 'https://piston-data.mojang.com/client.jar'
          })
        )
        await Promise.all([
          this.yield(new Many([asset('aa11'), asset('bb22')])),
          this.yield(
            new One({
              destination: join(game, 'libraries', 'lib.jar'),
              url: 'https://libraries.minecraft.net/lib.jar'
            })
          )
        ])
      }),
    game,
    'minecraft',
    () => {}
  )
  assert.equal(seen.length, 4)
  assert.ok(seen[0])
  for (const dispatcher of seen) assert.equal(dispatcher, seen[0])
  assert.equal((seen[0] as { destroyed?: boolean }).destroyed, true)
})

test('an installation without any progress fails as stalled and is not retried', async () => {
  const game = resolve('out/tests/download-fixture')
  let attempts = 0
  class Silent extends DownloadTask {
    private stop?: (error: Error) => void
    protected async process(): Promise<void> {
      attempts++
      await new Promise<void>((_, reject) => {
        this.stop = reject
      })
    }
    protected abort(): void {
      // undici rejects an aborted request with the signal's reason, which XMCL does not count as
      // an abort, so the task fails instead of starting the download again.
      this.stop?.(new Error('aborted'))
    }
  }
  await assert.rejects(
    runXmclTask(
      () =>
        new Silent({
          destination: join(game, 'silent.jar'),
          url: 'https://libraries.minecraft.net/silent.jar'
        }),
      game,
      'minecraft',
      () => {},
      undefined,
      50
    ),
    (error: unknown) => error instanceof LauncherError && error.code === INSTALL_STALLED
  )
  assert.equal(attempts, 1)
})

test('a slow download that keeps making progress is not cut off', async () => {
  const game = resolve('out/tests/download-fixture')
  let updates = 0
  class Trickle extends DownloadTask {
    protected async process(): Promise<void> {
      // 15 x 20 ms outlasts the stall timeout, while every gap stays a tenth of it.
      for (let i = 0; i < 15; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        updates++
        this.update(1)
      }
    }
  }
  await runXmclTask(
    () =>
      new Trickle({
        destination: join(game, 'trickle.jar'),
        url: 'https://libraries.minecraft.net/trickle.jar'
      }),
    game,
    'minecraft',
    () => {},
    undefined,
    200
  )
  assert.equal(updates, 15)
})
