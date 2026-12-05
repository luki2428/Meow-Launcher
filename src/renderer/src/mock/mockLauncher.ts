// DEV-only stand-in for the preload bridge, so the UI can be previewed in a plain browser
// (`npm run dev` → open the renderer URL). Never bundled into production: main.tsx imports it
// behind import.meta.env.DEV. Scenario via ?scenario=login|update|offline|running|error|empty.
import type { LauncherAPI } from '../../../shared/api'
import type { LauncherState } from '../../../shared/state'
import type { LauncherAccount, Result } from '../../../shared/types'

const ok = <T>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data })
const fail = (message: string): Promise<Result<never>> =>
  Promise.resolve({ ok: false, error: { code: 'MOCK', message } })

const steve: LauncherAccount = {
  id: '00000000-0000-4000-8000-000000000001',
  uuid: '00000000-0000-4000-8000-000000000001',
  type: 'microsoft',
  username: 'Kotek_Luki'
}
const offline: LauncherAccount = {
  id: '00000000-0000-3000-8000-000000000002',
  uuid: '00000000-0000-3000-8000-000000000002',
  type: 'offline',
  username: 'Mruczek'
}

function initial(scenario: string): LauncherState {
  const now = Date.now()
  const accounts = scenario === 'login' ? [] : [steve, offline]
  const state: LauncherState = {
    version: '2.0.0',
    settings: {
      ram: 6144,
      installationDirectory: 'C:\\Users\\Kotek\\AppData\\Roaming\\meowlauncher',
      windowWidth: 1920,
      windowHeight: 1080,
      fullscreen: false,
      userModsEnabled: true,
      developerMode: false,
      afterLaunch: 'minimize',
      updateChannel: 'stable',
      optionalMods: {},
      accounts,
      selectedAccount: accounts[0]?.uuid ?? null
    },
    memory: { min: 1024, max: 14336, step: 512, totalMb: 16384 },
    settingsWarning: null,
    microsoftAvailable: true,
    edition: {
      title: 'Meow SMP',
      name: 'Sezon 3 · Serwer modowany',
      status: 'active',
      playEnabled: true,
      message:
        'Create, magia i automatyka w nocnym klimacie. Kliknij GRAJ — launcher sam dociągnie wszystko, czego potrzebujesz.'
    },
    server: {
      status: 'online',
      message: 'Meow SMP',
      players: 7,
      maxPlayers: 20,
      ping: 28,
      version: '1.21.1',
      sample: ['Kotek_Luki', 'Mruczek', 'Puszek', 'Sierściuch', 'Filemon', 'Bonifacy']
    },
    community: {
      news: [
        {
          id: 'most',
          date: new Date(now).toISOString().slice(0, 10),
          title: 'Sobota 20:00 — budujemy most nad kanionem',
          body: 'Zbiórka przy spawnie. Weźcie dużo kamienia i dobry humor.'
        }
      ],
      changelog: [
        {
          id: '1.4.2',
          date: new Date(now - 2 * 86_400_000).toISOString().slice(0, 10),
          title: 'Mniej lagów, więcej kotów',
          body: 'Nowy mod: Create: Steam ’n’ Rails\nZaktualizowano 12 modów (m.in. JEI, Jade)\nNaprawiono crash przy wejściu do Netheru'
        },
        {
          id: '1.4.0',
          date: new Date(now - 9 * 86_400_000).toISOString().slice(0, 10),
          title: 'Sezon 3 startuje',
          body: 'Nowa mapa, nowe biomy i świeży spawn.'
        }
      ],
      warning: null
    },
    pack: {
      check: { status: 'current', version: '1.4.2', checkedAt: now - 12_000 },
      info: {
        name: 'Meow Pack',
        version: '1.4.2',
        minecraft: '1.21.1',
        loader: { type: 'neoforge', version: '21.1.77' },
        modCount: 148
      },
      optional: [
        {
          id: 'shaders',
          name: 'Shadery (Iris + Complementary)',
          description: 'Ładne światło i cienie. Wymaga mocniejszej karty.',
          default: false,
          enabled: true,
          size: 18 * 1024 ** 2
        },
        {
          id: 'minimap',
          name: 'Minimapa (Xaero’s Minimap)',
          description: 'Mapa w rogu ekranu i punkty orientacyjne.',
          default: true,
          enabled: true,
          size: 2 * 1024 ** 2
        },
        {
          id: 'distant-horizons',
          name: 'Distant Horizons',
          description: 'Ogromny zasięg widzenia. Dużo RAM i miejsca.',
          default: false,
          enabled: false,
          size: 9 * 1024 ** 2
        }
      ],
      userMods: 3,
      developer: false
    },
    game: { state: 'idle' },
    update: { stage: 'current', message: 'Launcher jest aktualny.' }
  }
  if (scenario === 'update')
    state.pack.check = {
      status: 'update',
      installed: '1.4.2',
      latest: '1.5.0',
      files: 12,
      bytes: 148 * 1024 ** 2,
      checkedAt: now
    }
  if (scenario === 'offline') {
    state.pack.check = {
      status: 'error',
      message: 'Nie udało się sprawdzić aktualizacji paczki.',
      installed: '1.4.2',
      canPlayOffline: true,
      checkedAt: now
    }
    state.server = { status: 'unknown', message: 'Status serwera nieznany' }
  }
  if (scenario === 'running')
    state.game = { state: 'running', pid: 1234, startedAt: now - 2_533_000 }
  if (scenario === 'error')
    state.game = {
      state: 'error',
      error: { code: 'CHECKSUM_MISMATCH', message: 'Pobrany plik ma niepoprawną sumę kontrolną.' }
    }
  if (scenario === 'downloading')
    state.game = {
      state: 'updating-modpack',
      progress: {
        stage: 'downloading',
        message: 'Pobieranie mods/create.jar',
        progress: 57,
        filesDone: 33,
        filesTotal: 57,
        bytesDone: 84 * 1024 ** 2,
        bytesTotal: 148 * 1024 ** 2,
        bytesPerSecond: 6.2 * 1024 ** 2
      }
    }
  if (scenario === 'empty') {
    state.pack.check = { status: 'not-configured' }
    state.pack.info = null
    state.pack.optional = []
    state.server = {
      status: 'unknown',
      message: 'Adres serwera nie został jeszcze skonfigurowany.'
    }
    state.community = { news: [], changelog: [], warning: null }
  }
  return state
}

export function installMockLauncher(): void {
  const scenario = new URLSearchParams(location.search).get('scenario') ?? 'ready'
  let state = initial(scenario)
  const listeners = new Set<(state: LauncherState) => void>()
  const set = (patch: (draft: LauncherState) => void): void => {
    const next = structuredClone(state)
    patch(next)
    state = next
    listeners.forEach((listener) => listener(structuredClone(state)))
  }
  let timer: ReturnType<typeof setInterval> | undefined

  const play = (): Promise<Result<void>> => {
    let percent = 0
    set((draft) => {
      draft.game = {
        state: 'updating-modpack',
        progress: { stage: 'checking', message: 'Sprawdzanie aktualizacji paczki…' }
      }
    })
    timer = setInterval(() => {
      percent += 7
      if (percent <= 100)
        set((draft) => {
          draft.game = {
            state: 'updating-modpack',
            progress: {
              stage: 'downloading',
              message: 'Pobieranie',
              progress: percent,
              filesDone: Math.floor((percent / 100) * 12),
              filesTotal: 12,
              bytesDone: Math.floor((percent / 100) * 148 * 1024 ** 2),
              bytesTotal: 148 * 1024 ** 2,
              bytesPerSecond: 6.2 * 1024 ** 2
            }
          }
        })
      else if (percent < 140)
        set((draft) => {
          draft.game = {
            state: 'launching',
            progress: { stage: 'launching', message: 'Uruchamianie Minecraft…' }
          }
        })
      else {
        clearInterval(timer)
        set((draft) => {
          draft.game = { state: 'running', pid: 1, startedAt: Date.now() }
          draft.pack.check = { status: 'current', version: '1.5.0', checkedAt: Date.now() }
        })
      }
    }, 250)
    return ok(undefined)
  }

  const api: LauncherAPI = {
    getState: () => Promise.resolve(structuredClone(state)),
    onState: (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    accounts: {
      loginMicrosoft: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            set((draft) => {
              draft.settings.accounts = [
                ...draft.settings.accounts.filter((a) => a.id !== steve.id),
                steve
              ]
              draft.settings.selectedAccount = steve.uuid
            })
            resolve({ ok: true, data: steve })
          }, 2500)
        ),
      cancelLogin: () => ok(undefined),
      addOffline: (username) => {
        const account: LauncherAccount = {
          ...offline,
          id: `mock-${username}`,
          uuid: `mock-${username}`,
          username
        }
        set((draft) => {
          draft.settings.accounts.push(account)
          draft.settings.selectedAccount = account.uuid
        })
        return ok(account)
      },
      select: (id) => {
        set((draft) => {
          draft.settings.selectedAccount = id
          if (draft.game.state === 'error') draft.game = { state: 'idle' }
        })
        return ok(undefined)
      },
      remove: (id) => {
        set((draft) => {
          draft.settings.accounts = draft.settings.accounts.filter((a) => a.id !== id)
          if (draft.settings.selectedAccount === id)
            draft.settings.selectedAccount = draft.settings.accounts[0]?.uuid ?? null
        })
        return ok(undefined)
      },
      skin: () => ok(null)
    },
    game: {
      play: () => play(),
      cancel: () => {
        clearInterval(timer)
        set((draft) => {
          draft.game = {
            state: 'idle',
            progress: { stage: 'checking', message: 'Instalacja anulowana.' }
          }
        })
        return ok(undefined)
      },
      stop: () => {
        set((draft) => {
          draft.game = { state: 'stopped', exitCode: 0 }
        })
        return ok(undefined)
      }
    },
    pack: {
      check: () => {
        set((draft) => {
          draft.pack.check = { status: 'checking' }
        })
        setTimeout(
          () =>
            set((draft) => {
              draft.pack.check = { status: 'current', version: '1.4.2', checkedAt: Date.now() }
              draft.server = initial('ready').server
            }),
          900
        )
        return ok(undefined)
      },
      setOptional: (id, enabled) => {
        set((draft) => {
          draft.settings.optionalMods[id] = enabled
          draft.pack.optional = draft.pack.optional.map((group) =>
            group.id === id ? { ...group, enabled } : group
          )
        })
        return ok(undefined)
      }
    },
    settings: {
      update: (patch) => {
        set((draft) => {
          Object.assign(draft.settings, patch)
        })
        return ok(structuredClone(state.settings))
      },
      chooseDirectory: () => fail('W podglądzie przeglądarki nie można wybrać folderu.')
    },
    open: {
      gameDirectory: () => ok(undefined),
      userMods: () => ok(undefined),
      logs: () => ok(undefined)
    },
    developer: {
      info: () =>
        ok({
          manifestPath: 'C:\\…\\developer\\manifest.json',
          gameDirectory: 'C:\\…\\instances\\developer\\game',
          exists: false,
          description: null,
          error: null
        }),
      generate: () => ok(structuredClone(state.settings)),
      setEnabled: (enabled) => {
        set((draft) => {
          draft.settings.developerMode = enabled
          draft.pack.developer = enabled
        })
        return ok(structuredClone(state.settings))
      },
      openDirectory: () => ok(undefined)
    },
    updates: {
      check: () => ok(undefined),
      setChannel: (channel) => {
        set((draft) => {
          draft.settings.updateChannel = channel
        })
        return ok(structuredClone(state.settings))
      }
    },
    window: { minimize: () => {}, close: () => {} }
  }
  window.launcher = api
}
