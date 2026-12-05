import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveDock, preparationSteps } from '../src/renderer/src/lib/dock'
import {
  formatAgo,
  formatBytePair,
  formatBytes,
  formatClock,
  formatDay,
  formatEta,
  plural
} from '../src/renderer/src/lib/format'
import { pickTagline, TAGLINES } from '../src/renderer/src/lib/taglines'
import type { LauncherState } from '../src/shared/state'

const NOW = Date.UTC(2026, 11, 5, 12)

function base(patch: (state: LauncherState) => void = () => undefined): LauncherState {
  const state: LauncherState = {
    version: '2.0.0',
    settings: {
      ram: 6144,
      installationDirectory: 'C:/meow',
      windowWidth: 1280,
      windowHeight: 720,
      fullscreen: false,
      userModsEnabled: false,
      developerMode: false,
      afterLaunch: 'minimize',
      updateChannel: 'stable',
      optionalMods: {},
      accounts: [{ id: 'a', uuid: 'a', type: 'offline', username: 'Mruczek' }],
      selectedAccount: 'a'
    },
    memory: { min: 1024, max: 14336, step: 512, totalMb: 16384 },
    settingsWarning: null,
    microsoftAvailable: true,
    edition: {
      title: 'Meow SMP',
      name: 'Sezon 3',
      status: 'active',
      playEnabled: true,
      message: ''
    },
    discord: null,
    server: { status: 'online', message: '', players: 3, maxPlayers: 20 },
    community: { news: [], changelog: [], warning: null },
    pack: {
      check: { status: 'current', version: '1.4.2', checkedAt: NOW },
      info: {
        name: 'Meow Pack',
        version: '1.4.2',
        minecraft: '1.21.1',
        loader: { type: 'neoforge', version: '21.1.77' },
        modCount: 148
      },
      optional: [],
      userMods: 0,
      developer: false
    },
    game: { state: 'idle' },
    update: { stage: 'current', message: '' },
    mcp: {
      running: false,
      url: 'http://127.0.0.1:23565/mcp',
      error: null,
      lastCall: null,
      calls: 0,
      persistentToken: true
    }
  }
  patch(state)
  return state
}

test('dock: an up-to-date pack plays with one click', () => {
  const view = deriveDock(base(), NOW)
  assert.equal(view.kind, 'ready')
  assert.equal(view.primary.action, 'play')
  assert.equal(view.primary.variant, 'accent')
})

test('dock: no account locks GRAJ', () => {
  const view = deriveDock(
    base((s) => ((s.settings.accounts = []), (s.settings.selectedAccount = null))),
    NOW
  )
  assert.equal(view.kind, 'no-account')
  assert.equal(view.primary.action, undefined)
})

test('dock: a launcher update being installed wins over everything', () => {
  const view = deriveDock(
    base((s) => {
      s.update = { stage: 'installing', message: 'Instalowanie' }
      s.game = { state: 'running', startedAt: NOW - 1000 }
    }),
    NOW
  )
  assert.equal(view.kind, 'launcher-update')
})

test('dock: a running game shows the session clock and a stop button', () => {
  const view = deriveDock(
    base((s) => (s.game = { state: 'running', startedAt: NOW - 2_533_000 })),
    NOW
  )
  assert.equal(view.kind, 'running')
  assert.equal(view.primary.sublabel, 'Sesja 0:42:13')
  assert.ok(view.secondary.some((item) => item.action === 'stop'))
})

test('dock: downloading shows counters and tolerates missing byte totals', () => {
  const full = deriveDock(
    base(
      (s) =>
        (s.game = {
          state: 'updating-modpack',
          progress: {
            stage: 'downloading',
            message: '',
            progress: 57,
            filesDone: 33,
            filesTotal: 57,
            bytesDone: 84 * 1024 ** 2,
            bytesTotal: 148 * 1024 ** 2,
            bytesPerSecond: 6 * 1024 ** 2
          }
        })
    ),
    NOW
  )
  assert.equal(full.kind, 'downloading')
  assert.equal(full.primary.label, '57%')
  assert.match(full.bar?.counter ?? '', /^33 \/ 57/)
  assert.equal(full.primary.sublabel, '84 / 148 MB')

  const bare = deriveDock(
    base(
      (s) =>
        (s.game = {
          state: 'updating-modpack',
          progress: { stage: 'downloading', message: '', filesTotal: 4 }
        })
    ),
    NOW
  )
  assert.equal(bare.kind, 'downloading')
  assert.equal(bare.primary.label, '0%')
  assert.equal(bare.primary.sublabel, undefined)
})

test('dock: an expired Microsoft session asks to sign in again', () => {
  const view = deriveDock(
    base(
      (s) =>
        (s.game = {
          state: 'error',
          error: { code: 'MICROSOFT_SESSION_EXPIRED', message: 'Sesja wygasła' }
        })
    ),
    NOW
  )
  assert.equal(view.kind, 'expired')
  assert.ok(view.secondary.some((item) => item.action === 'relogin'))
})

test('dock: a failed download keeps an enabled retry', () => {
  const view = deriveDock(
    base(
      (s) =>
        (s.game = { state: 'error', error: { code: 'CHECKSUM_MISMATCH', message: 'Zła suma' } })
    ),
    NOW
  )
  assert.equal(view.kind, 'error')
  assert.equal(view.detail, 'Zła suma')
  assert.ok(view.secondary.some((item) => item.action === 'play'))
})

test('dock: maintenance blocks play', () => {
  const view = deriveDock(
    base((s) => ((s.edition.playEnabled = false), (s.edition.status = 'maintenance'))),
    NOW
  )
  assert.equal(view.kind, 'blocked')
  assert.equal(view.primary.action, undefined)
})

test('dock: an offline check plays the installed pack without contacting GitHub', () => {
  const view = deriveDock(
    base(
      (s) =>
        (s.pack.check = {
          status: 'error',
          message: 'Brak sieci',
          installed: '1.4.2',
          canPlayOffline: true,
          checkedAt: NOW
        })
    ),
    NOW
  )
  assert.equal(view.kind, 'offline')
  assert.equal(view.primary.action, 'play-offline')
})

test('dock: an available update downloads on GRAJ', () => {
  const view = deriveDock(
    base(
      (s) =>
        (s.pack.check = {
          status: 'update',
          installed: '1.4.2',
          latest: '1.5.0',
          files: 12,
          bytes: 148 * 1024 ** 2,
          checkedAt: NOW
        })
    ),
    NOW
  )
  assert.equal(view.kind, 'update')
  assert.equal(view.primary.action, 'play')
})

test('preparation steps follow the real launch order', () => {
  const steps = preparationSteps(base((s) => (s.game = { state: 'installing-minecraft' })))
  assert.deepEqual(
    steps.map((step) => step.status),
    ['done', 'done', 'active', 'pending', 'pending']
  )
  assert.equal(steps[2].title, 'Minecraft 1.21.1')
})

test('format: Polish units, plurals and clocks', () => {
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(18 * 1024 ** 2), '18,0 MB')
  assert.equal(formatBytes(148 * 1024 ** 2), '148 MB')
  assert.equal(formatBytePair(84 * 1024 ** 2, 148 * 1024 ** 2), '84 / 148 MB')
  assert.equal(formatEta(9.6), '~10 s')
  assert.equal(formatEta(Number.NaN), '')
  assert.equal(formatClock(2_533_000), '0:42:13')
  assert.equal(formatAgo(NOW - 12_000, NOW), '12 s temu')
  assert.equal(plural(1, 'plik', 'pliki', 'plików'), 'plik')
  assert.equal(plural(3, 'plik', 'pliki', 'plików'), 'pliki')
  assert.equal(plural(12, 'plik', 'pliki', 'plików'), 'plików')
  assert.equal(plural(22, 'plik', 'pliki', 'plików'), 'pliki')
  assert.equal(formatDay('2026-12-05', NOW), 'dziś')
  assert.equal(formatDay('2026-12-04', NOW), 'wczoraj')
  assert.equal(formatDay('2026-11-01', NOW), '01.11.2026')
})

test('taglines: short, no long dash, every line reachable', () => {
  for (const line of TAGLINES) {
    assert.ok(line.length > 0 && line.length <= 60, line)
    assert.ok(!line.includes(String.fromCharCode(0x2014)), line)
  }
  assert.equal(
    pickTagline(() => 0),
    TAGLINES[0]
  )
  assert.equal(
    pickTagline(() => 0.999999),
    TAGLINES[TAGLINES.length - 1]
  )
  assert.equal(
    pickTagline(() => 1),
    TAGLINES[TAGLINES.length - 1]
  )
})

test('dock: a blocked edition without a message still explains itself', () => {
  const dock = deriveDock(
    base((state) => {
      state.edition = { ...state.edition, status: 'maintenance', playEnabled: false, message: '' }
    }),
    NOW
  )
  assert.equal(dock.title, 'Przerwa techniczna')
  assert.equal(dock.detail, 'Zajrzyj tu później.')
})
