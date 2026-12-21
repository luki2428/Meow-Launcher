// DEV-only stand-in for the preload bridge, so the UI can be previewed in a plain browser
// (`npm run dev` → open the renderer URL). Never bundled into production: main.tsx imports it
// behind import.meta.env.DEV. Scenario via ?scenario=login|update|offline|server-offline|running|error|empty.
import type { LauncherAPI } from '../../../shared/api'
import type { PackRepoStatus } from '../../../shared/developer'
import type { LauncherState } from '../../../shared/state'
import type { LauncherAccount, Result } from '../../../shared/types'

const ok = <T>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data })
const fail = (message: string): Promise<Result<never>> =>
  Promise.resolve({ ok: false, error: { code: 'MOCK', message } })

const steve: LauncherAccount = {
  id: '00000000-0000-4000-8000-000000000001',
  uuid: '00000000-0000-4000-8000-000000000001',
  type: 'microsoft',
  username: 'Bartek'
}
const offline: LauncherAccount = {
  id: '00000000-0000-3000-8000-000000000002',
  uuid: '00000000-0000-3000-8000-000000000002',
  type: 'offline',
  username: 'Kuba'
}

function initial(scenario: string): LauncherState {
  const now = Date.now()
  const accounts = scenario === 'login' ? [] : [steve, offline]
  const state: LauncherState = {
    version: '2.0.0',
    settings: {
      ram: 6144,
      installationDirectory: 'C:\\Users\\Bartek\\AppData\\Roaming\\meowlauncher',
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
      title: 'Nocny SMP',
      name: 'Sezon 3 · Serwer modowany',
      status: 'active',
      playEnabled: true,
      message: ''
    },
    discord: 'meow',
    server: {
      status: 'online',
      message: 'Nocny SMP',
      players: 7,
      maxPlayers: 20,
      ping: 28,
      version: '1.21.1',
      sample: ['Bartek', 'Kuba', 'Wiktor', 'Zosia', 'Antek', 'Ola']
    },
    community: {
      news: [
        {
          id: 'most',
          date: new Date(now).toISOString().slice(0, 10),
          title: 'Sobota 20:00 - budujemy most nad kanionem',
          body: 'Zbiórka przy spawnie. Weźcie dużo kamienia i dobry humor.'
        }
      ],
      changelog: [
        {
          id: '1.4.2',
          date: new Date(now - 2 * 86_400_000).toISOString().slice(0, 10),
          title: 'Poprawki wydajności',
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
        name: 'Create Plus',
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
    update: { stage: 'current', message: 'Launcher jest aktualny.' },
    mcp: {
      running: false,
      url: 'http://127.0.0.1:23565/mcp',
      error: null,
      lastCall: null,
      calls: 0,
      persistentToken: true
    }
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
  if (scenario === 'server-offline')
    state.server = { status: 'offline', message: 'Nie można połączyć się z serwerem.' }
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
  let repo: PackRepoStatus = {
    repo: 'luki2428/meow-pack',
    branch: 'main',
    token: { configured: scenario !== 'empty', persistent: true },
    base: { commit: 'c0ffee'.padEnd(40, '0'), at: Date.now() - 3 * 3600_000, version: '0.4.2' },
    local: { added: 2, modified: 1, removed: 0 }
  }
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
      logs: () => ok(undefined),
      discord: () => ok(undefined)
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
          if (!enabled) draft.mcp.running = false
        })
        return ok(structuredClone(state.settings))
      },
      openDirectory: () => ok(undefined),
      workspace: () =>
        ok({
          directory: 'C:\\…\\developer',
          overrides: { files: 214, mods: 3 },
          problems: [],
          references: 2
        }),
      promoteMods: () =>
        ok({
          promoted: [
            {
              file: 'mods/sodium-neoforge-0.8.15+mc1.21.1.jar',
              project: 'AANobbMI',
              title: 'Sodium',
              version: '0.8.15+mc1.21.1',
              path: 'mods/sodium-neoforge-0.8.15+mc1.21.1.jar'
            }
          ],
          kept: [
            {
              file: 'mods/closed-mod-1.2.jar',
              reason: 'Nie ma tego pliku na Modrinth.',
              ids: ['closedmod'],
              name: 'Closed Mod',
              license: 'All Rights Reserved',
              licenseCheck: true
            },
            {
              file: 'mods/open-mod-2.0.jar',
              reason: 'Nie ma tego pliku na Modrinth.',
              ids: ['openmod'],
              name: 'Open Mod',
              license: 'MIT',
              licenseCheck: false
            }
          ]
        }),
      openOverrides: () => ok(undefined),
      openReferences: () => ok(undefined)
    },
    repo: {
      status: () => ok(repo),
      configure: (input) => {
        repo = { ...repo, repo: input.repo, branch: input.branch }
        return ok(repo)
      },
      setToken: () => {
        repo = { ...repo, token: { configured: true, persistent: true } }
        return ok(repo)
      },
      clearToken: () => {
        repo = { ...repo, token: { configured: false, persistent: true } }
        return ok(repo)
      },
      pull: () =>
        ok({
          commit: 'c0ffee'.padEnd(40, '0'),
          version: '0.4.2',
          downloaded: 3,
          removed: 0,
          backup: null
        }),
      prepare: () =>
        repo.token.configured
          ? ok({
              repo: repo.repo,
              branch: repo.branch,
              head: 'c0ffee'.padEnd(40, '0'),
              local: 'a11ce'.padEnd(40, '0'),
              synced: true,
              version: { current: '0.4.2', remote: '0.4.2', release: '0.4.2', suggested: '0.4.3' },
              changes: {
                added: ['overrides/config/create-client.toml', 'overrides/mods/closed-mod-1.2.jar'],
                modified: ['manifest.json'],
                removed: []
              },
              mods: {
                added: ['mods/sodium-neoforge-0.8.15+mc1.21.1.jar'],
                removed: [],
                updated: []
              },
              jars: [
                {
                  path: 'overrides/mods/closed-mod-1.2.jar',
                  name: 'Closed Mod',
                  license: 'All Rights Reserved',
                  licenseCheck: true
                }
              ],
              scripts: ['overrides/kubejs/server_scripts/recipes.js'],
              overwritten: [],
              changelog: {
                title: 'Nowe mody w paczce',
                lines: [
                  'Nowe mody: Closed Mod, Sodium',
                  'Zmiany w skryptach KubeJS',
                  'Zmiany w konfiguracji modów (1 plik)'
                ]
              },
              warnings: [
                'Receptury (server_scripts, data) i nowe itemy (startup_scripts) działają na serwerze tylko wtedy, gdy serwer ma KubeJS i te same pliki kubejs/. Wgraj je też na serwer (Paczka serwera w tej sekcji), inaczej gracze nie wejdą albo receptury nie zadziałają.'
              ],
              problems: []
            })
          : fail('Najpierw zapisz token GitHub w Ustawienia → Dla twórcy paczki.'),
      publish: (input) => {
        repo = {
          ...repo,
          base: { commit: 'beef'.padEnd(40, '1'), at: Date.now(), version: input.version },
          local: { added: 0, modified: 0, removed: 0 }
        }
        return ok({ commit: 'beef'.padEnd(40, '1'), version: input.version })
      },
      open: () => ok(undefined)
    },
    serverPack: {
      plan: () =>
        ok({
          name: 'Meow Pack',
          version: '0.4.2',
          minecraft: '1.21.1',
          loader: { type: 'neoforge', version: '21.1.268' },
          file: 'C:\\…\\developer\\exports\\meow-pack-serwer-0.4.2.zip',
          mods: [
            { path: 'mods/create-1.21.1-6.0.6.jar', title: 'Create' },
            { path: 'mods/kubejs-neoforge-2101.7.2-build.381.jar', title: 'KubeJS' }
          ],
          excluded: [
            {
              path: 'mods/sodium-neoforge-0.8.15+mc1.21.1.jar',
              title: 'Sodium',
              reason: 'Działa tylko u gracza (Modrinth: client_only).'
            }
          ],
          flagged: [
            {
              path: 'mods/closed-mod-1.2.jar',
              reason: 'Mod spoza Modrinth: brak informacji, czy działa na serwerze.'
            }
          ],
          files: 214,
          sync: {
            repo: 'luki2428/meow-pack',
            branch: 'main',
            commit: 'c0ffee'.padEnd(40, '0'),
            matches: true
          },
          problems: [],
          warnings: []
        }),
      build: () =>
        ok({
          file: 'C:\\…\\developer\\exports\\meow-pack-serwer-0.4.2.zip',
          bytes: 412_000_000,
          mods: 70,
          files: 214
        }),
      open: () => ok(undefined)
    },
    mcp: {
      start: () => {
        if (!state.settings.developerMode)
          return fail('Serwer MCP działa tylko w trybie twórcy paczki. Najpierw go włącz.')
        set((draft) => {
          draft.mcp.running = true
          draft.mcp.lastCall = { tool: 'get_pack', at: Date.now() }
          draft.mcp.calls = 1
        })
        return ok(undefined)
      },
      stop: () => {
        set((draft) => {
          draft.mcp.running = false
        })
        return ok(undefined)
      },
      copyConfig: () => ok(undefined),
      rotateToken: () => ok(undefined)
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
