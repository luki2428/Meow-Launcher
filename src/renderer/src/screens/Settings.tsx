import {
  Bot,
  CircleCheck,
  Copy,
  Download,
  FileCode2,
  Folder,
  FolderOpen,
  Info,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Settings as SettingsIcon,
  SquareTerminal,
  TriangleAlert,
  UserPlus,
  Users,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Avatar } from '../components/Avatar'
import { MicrosoftLogo } from '../components/MicrosoftLogo'
import { Button, Pill, Segmented, Toggle } from '../components/ui'
import { useApp, type SettingsSection } from '../lib/app'
import { formatAgo } from '../lib/format'
import { api, useLauncher, useNow } from '../lib/launcher'
import {
  DEFAULT_DEVELOPER_PACK,
  type DeveloperPackInfo,
  type DeveloperPackOptions
} from '../../../shared/developer'
import type { AfterLaunch, UpdateChannel } from '../../../shared/types'
import page from './Page.module.scss'
import style from './Settings.module.scss'

type Section = { id: SettingsSection; label: string; icon: LucideIcon }

const SECTIONS: Section[] = [
  { id: 'general', label: 'Ogólne', icon: SettingsIcon },
  { id: 'accounts', label: 'Konta', icon: Users },
  { id: 'updates', label: 'Aktualizacje', icon: RefreshCw },
  { id: 'about', label: 'O programie', icon: Info }
]

// Below a separator, only after Ctrl+Shift+M (or while developer mode is on, so it can be
// switched off again).
const DEVELOPER_SECTIONS: Section[] = [
  { id: 'developer', label: 'Dla twórcy paczki', icon: FileCode2 },
  { id: 'mcp', label: 'Asystent AI (MCP)', icon: Bot }
]

const AFTER_LAUNCH: { value: AfterLaunch; label: string }[] = [
  { value: 'hide', label: 'Schowaj do zasobnika' },
  { value: 'minimize', label: 'Zminimalizuj' },
  { value: 'keep', label: 'Zostaw' }
]

const CHANNELS: { value: UpdateChannel; label: string }[] = [
  { value: 'stable', label: 'Stabilny' },
  { value: 'beta', label: 'Beta' }
]

const NICK = /^[A-Za-z0-9_]{3,16}$/
const IDLE = ['idle', 'stopped', 'error']

export function Settings(): React.JSX.Element {
  const { state } = useLauncher()
  const app = useApp()
  const developer = app.devTools || state.settings.developerMode
  const hidden = !developer && DEVELOPER_SECTIONS.some((entry) => entry.id === app.settingsSection)
  const section = hidden ? 'general' : app.settingsSection
  const link = ({ id, label, icon: Icon }: Section): React.JSX.Element => (
    <button
      key={id}
      type="button"
      data-section={id}
      aria-current={section === id ? 'page' : undefined}
      onClick={() => app.openSettings(id)}
    >
      <Icon size={18} /> {label}
    </button>
  )
  return (
    <section className={page.page}>
      <header className={page.header}>
        <div>
          <h1 className={page.title}>Ustawienia</h1>
        </div>
      </header>
      <div className={style.layout}>
        <nav className={style.nav} aria-label="Sekcje ustawień">
          {SECTIONS.map(link)}
          {developer && (
            <>
              <hr className={style.separator} />
              {DEVELOPER_SECTIONS.map(link)}
            </>
          )}
        </nav>
        <div className={style.panel}>
          {section === 'general' && (
            <>
              <General />
              <UpdateCard />
            </>
          )}
          {section === 'accounts' && <Accounts />}
          {section === 'updates' && (
            <>
              <UpdateCard />
              <ChannelCard />
              <p className={style.note}>
                Aktualizacje pobierają się w tle i instalują, gdy nie grasz.
              </p>
            </>
          )}
          {section === 'developer' && <Developer />}
          {section === 'mcp' && <Mcp />}
          {section === 'about' && <About />}
        </div>
      </div>
    </section>
  )
}

function Line({
  title,
  detail,
  children
}: {
  title: string
  detail?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={style.line}>
      <div className={style.lineText}>
        <div className={style.lineTitle}>{title}</div>
        {detail && <div className={style.lineDetail}>{detail}</div>}
      </div>
      {children}
    </div>
  )
}

function General(): React.JSX.Element {
  const { state, run } = useLauncher()
  const { settings } = state
  const idle = IDLE.includes(state.game.state)
  return (
    <div className={`${page.card} ${style.card}`}>
      <Line title="Okno po uruchomieniu gry">
        <Segmented
          label="Po uruchomieniu gry"
          value={settings.afterLaunch}
          options={AFTER_LAUNCH}
          onChange={(afterLaunch) => void run(api().settings.update({ afterLaunch }))}
        />
      </Line>
      <Line
        title="Folder instalacji"
        detail={
          <span className={`mono ${style.path}`} title={settings.installationDirectory}>
            {settings.installationDirectory}
          </span>
        }
      >
        <Button
          icon={<Folder size={16} />}
          disabled={!idle}
          title={idle ? undefined : 'Najpierw zamknij grę'}
          onClick={() => void run(api().settings.chooseDirectory())}
        >
          Zmień
        </Button>
      </Line>
    </div>
  )
}

function UpdateCard(): React.JSX.Element {
  const { state, run } = useLauncher()
  const { update, version } = state
  const view: { icon: React.ReactNode; tone: string; title: string } = (() => {
    switch (update.stage) {
      case 'current':
        return {
          icon: <CircleCheck size={20} />,
          tone: 'success',
          title: `Masz najnowszą wersję (${version})`
        }
      case 'checking':
        return {
          icon: <LoaderCircle size={20} className="spin" />,
          tone: 'neutral',
          title: 'Sprawdzanie aktualizacji…'
        }
      case 'downloading':
        return {
          icon: <Download size={20} />,
          tone: 'accent',
          title: `Pobieranie aktualizacji${update.progress !== undefined ? ` · ${Math.round(update.progress)}%` : ''}`
        }
      case 'ready':
        return {
          icon: <Download size={20} />,
          tone: 'accent',
          title: 'Aktualizacja gotowa do instalacji'
        }
      case 'installing':
        return {
          icon: <LoaderCircle size={20} className="spin" />,
          tone: 'accent',
          title: 'Instalowanie aktualizacji…'
        }
      case 'error':
        return {
          icon: <TriangleAlert size={20} />,
          tone: 'danger',
          title: 'Nie udało się sprawdzić aktualizacji'
        }
      default:
        return {
          icon: <Info size={20} />,
          tone: 'neutral',
          title: 'Automatyczne aktualizacje są wyłączone'
        }
    }
  })()
  const canCheck = update.stage === 'current' || update.stage === 'error'
  return (
    <div className={`${page.card} ${style.update}`}>
      <span className={style.updateIcon} data-tone={view.tone}>
        {view.icon}
      </span>
      <div className={style.lineText}>
        <div className={style.lineTitle}>{view.title}</div>
        <div className={style.lineDetail}>{update.message}</div>
      </div>
      <Button
        icon={<RefreshCw size={16} />}
        disabled={!canCheck}
        onClick={() => void run(api().updates.check())}
      >
        Sprawdź teraz
      </Button>
    </div>
  )
}

function ChannelCard(): React.JSX.Element {
  const { state, run } = useLauncher()
  const channel = state.settings.updateChannel
  // Mirrors UpdateService.canSwitchChannel: never swap an update that is already on its way.
  const free = ['disabled', 'current', 'error'].includes(state.update.stage)
  return (
    <div className={`${page.card} ${style.card}`}>
      <Line
        title="Kanał aktualizacji"
        detail={
          channel === 'beta' ? 'Nowości wcześniej, ale mogą mieć błędy.' : 'Sprawdzone wydania.'
        }
      >
        <Segmented
          label="Kanał aktualizacji"
          value={channel}
          options={CHANNELS}
          disabled={!free}
          onChange={(next) => {
            if (next !== channel) void run(api().updates.setChannel(next))
          }}
        />
      </Line>
      {channel === 'beta' && (
        <p className={style.channelNote}>Powrót na Stabilny nie cofa wersji.</p>
      )}
    </div>
  )
}

function Accounts(): React.JSX.Element {
  const { state, run } = useLauncher()
  const app = useApp()
  const { accounts, selectedAccount } = state.settings
  const [nick, setNick] = useState('')
  const busy = !IDLE.includes(state.game.state) && state.game.state !== 'running'

  const remove = async (id: string, username: string): Promise<void> => {
    const sure = await app.confirm({
      title: `Wylogować ${username}?`,
      message: 'Światy i ustawienia gry zostają.',
      confirm: 'Wyloguj',
      tone: 'danger'
    })
    if (sure) await run(api().accounts.remove(id))
  }

  return (
    <>
      <div className={`${page.card} ${style.card}`}>
        {accounts.map((account) => (
          <div key={account.id} className={style.account}>
            <Avatar account={account} size={40} />
            <div className={style.lineText}>
              <div className={style.lineTitle}>
                {account.username}{' '}
                {account.uuid === selectedAccount && (
                  <Pill tone="accent" dot>
                    aktywne
                  </Pill>
                )}
              </div>
              <div className={style.lineDetail}>
                {account.type === 'microsoft' ? 'Konto Microsoft' : 'Konto offline'}
              </div>
            </div>
            {account.uuid !== selectedAccount && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void run(api().accounts.select(account.id))}
              >
                Wybierz
              </Button>
            )}
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void remove(account.id, account.username)}
            >
              Wyloguj
            </Button>
          </div>
        ))}
      </div>
      <div className={`${page.card} ${style.card}`}>
        {state.microsoftAvailable && (
          <Line title="Konto Microsoft">
            <Button icon={<MicrosoftLogo size={16} />} onClick={() => void app.loginMicrosoft()}>
              Dodaj konto
            </Button>
          </Line>
        )}
        <form
          className={style.line}
          onSubmit={async (event) => {
            event.preventDefault()
            if (NICK.test(nick) && (await run(api().accounts.addOffline(nick)))) setNick('')
          }}
        >
          <div className={style.lineText}>
            <div className={style.lineTitle}>Konto offline</div>
            <div className={style.lineDetail}>3-16 znaków: litery, cyfry i _</div>
          </div>
          <input
            className={style.input}
            value={nick}
            maxLength={16}
            placeholder="Nick"
            aria-label="Nick konta offline"
            onChange={(event) => setNick(event.target.value.replace(/[^A-Za-z0-9_]/g, ''))}
          />
          <Button type="submit" icon={<UserPlus size={16} />} disabled={!NICK.test(nick)}>
            Dodaj
          </Button>
        </form>
      </div>
    </>
  )
}

function Developer(): React.JSX.Element {
  const { state, run } = useLauncher()
  const [info, setInfo] = useState<DeveloperPackInfo | null>(null)
  const [options, setOptions] = useState<DeveloperPackOptions>(DEFAULT_DEVELOPER_PACK)
  const enabled = state.settings.developerMode
  const idle = IDLE.includes(state.game.state)

  useEffect(() => {
    let alive = true
    void api()
      .developer.info()
      .then((result) => alive && result.ok && setInfo(result.data))
    return () => {
      alive = false
    }
  }, [enabled])

  const refresh = async (): Promise<void> => {
    const result = await api().developer.info()
    if (result.ok) setInfo(result.data)
  }

  return (
    <>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Tryb twórcy paczki"
          detail="Lokalny manifest i osobny folder gry. Główna instancja zostaje nietknięta."
        >
          <Toggle
            label="Tryb twórcy paczki"
            checked={enabled}
            disabled={!idle}
            onChange={(next) => void run(api().developer.setEnabled(next))}
          />
        </Line>
        {info && (
          <Line
            title="Manifest lokalny"
            detail={
              <>
                <span className={`mono ${style.path}`} title={info.manifestPath}>
                  {info.manifestPath}
                </span>
                {info.error ? (
                  <span className={style.error}>{info.error}</span>
                ) : (
                  <span>
                    {info.exists
                      ? (info.description ?? 'Manifest istnieje.')
                      : 'Jeszcze nie wygenerowano.'}
                  </span>
                )}
              </>
            }
          >
            <Button
              icon={<FolderOpen size={16} />}
              onClick={() => void run(api().developer.openDirectory())}
            >
              Otwórz
            </Button>
          </Line>
        )}
      </div>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Lokalna paczka"
          detail="Tworzy manifest dla Minecrafta 1.21.1 albo zmienia loader. Mody zostają."
        >
          <div className={style.generate}>
            <select
              className={style.input}
              value={options.loader}
              aria-label="Loader"
              onChange={(event) =>
                setOptions({
                  ...options,
                  loader: event.target.value as DeveloperPackOptions['loader']
                })
              }
            >
              <option value="neoforge">NeoForge</option>
              <option value="vanilla">Vanilla</option>
            </select>
            {options.loader !== 'vanilla' && (
              <input
                className={`mono ${style.input}`}
                value={options.loaderVersion}
                aria-label="Wersja loadera"
                maxLength={32}
                onChange={(event) =>
                  setOptions({ ...options, loaderVersion: event.target.value.trim() })
                }
              />
            )}
            <Button
              variant="accent-soft"
              disabled={!idle}
              onClick={async () => {
                if (
                  await run(
                    api().developer.generate(options),
                    'Manifest zapisany, tryb twórcy włączony.'
                  )
                )
                  await refresh()
              }}
            >
              Generuj i włącz
            </Button>
          </div>
        </Line>
      </div>
    </>
  )
}

function Mcp(): React.JSX.Element {
  const { state, run } = useLauncher()
  const app = useApp()
  const now = useNow(5000)
  const { mcp } = state
  const developer = state.settings.developerMode
  const busy = useRef(false)

  const toggle = async (next: boolean): Promise<void> => {
    if (busy.current) return
    busy.current = true
    try {
      await run(next ? api().mcp.start() : api().mcp.stop())
    } finally {
      busy.current = false
    }
  }

  const rotate = async (): Promise<void> => {
    const sure = await app.confirm({
      title: 'Wygenerować nowy token?',
      message: 'Klienci ze starym tokenem stracą dostęp.',
      confirm: 'Nowy token',
      tone: 'danger'
    })
    if (sure)
      await run(api().mcp.rotateToken(), 'Nowy token gotowy. Skopiuj konfigurację ponownie.')
  }

  return (
    <>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Serwer MCP"
          detail={
            developer
              ? 'Claude Code i Codex budują przez niego lokalną paczkę i testują ją w grze.'
              : 'Działa tylko w trybie twórcy paczki.'
          }
        >
          {developer ? (
            <Toggle
              label="Serwer MCP"
              checked={mcp.running}
              onChange={(next) => void toggle(next)}
            />
          ) : (
            <Button variant="accent-soft" onClick={() => app.openSettings('developer')}>
              Włącz tryb twórcy
            </Button>
          )}
        </Line>
        <Line
          title="Adres"
          detail={
            <>
              <span className={`mono ${style.path}`}>{mcp.url}</span>
              {mcp.error && <span className={style.error}>{mcp.error}</span>}
            </>
          }
        >
          <Pill tone={mcp.running ? 'success' : 'neutral'} dot>
            {mcp.running ? 'Nasłuchuje' : 'Wyłączony'}
          </Pill>
        </Line>
        <Line
          title="Aktywność"
          detail={
            mcp.lastCall
              ? `Ostatnio ${mcp.lastCall.tool} · ${formatAgo(mcp.lastCall.at, now)} · wywołań: ${mcp.calls}`
              : 'Brak wywołań.'
          }
        />
      </div>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Claude Code"
          detail={
            <span className={`mono ${style.path}`}>
              {`claude mcp add --transport http --scope user meow-launcher ${mcp.url} --header "Authorization: Bearer ••••"`}
            </span>
          }
        >
          <Button
            icon={<Copy size={16} />}
            disabled={!developer}
            onClick={() =>
              void run(
                api().mcp.copyConfig('claude'),
                'Polecenie skopiowane. Wklej je w terminalu.'
              )
            }
          >
            Kopiuj polecenie
          </Button>
        </Line>
        <Line
          title="Codex"
          detail={
            <span className={`mono ${style.path}`}>
              [mcp_servers.meow-launcher] w ~/.codex/config.toml
            </span>
          }
        >
          <Button
            icon={<Copy size={16} />}
            disabled={!developer}
            onClick={() =>
              void run(
                api().mcp.copyConfig('codex'),
                'Konfiguracja skopiowana. Dopisz ją do ~/.codex/config.toml.'
              )
            }
          >
            Kopiuj konfigurację
          </Button>
        </Line>
        <Line
          title="Token dostępu"
          detail={
            mcp.persistentToken
              ? 'Traktuj go jak hasło.'
              : 'Zmienia się przy każdym starcie launchera.'
          }
        >
          <Button icon={<KeyRound size={16} />} variant="ghost" onClick={() => void rotate()}>
            Nowy token
          </Button>
        </Line>
      </div>
      <p className={style.note}>Serwer działa tylko na tym komputerze.</p>
    </>
  )
}

function About(): React.JSX.Element {
  const { state, run } = useLauncher()
  return (
    <div className={`${page.card} ${style.card}`}>
      <Line
        title={`Meow Launcher ${state.version}`}
        detail={`Launcher paczki i serwera ${state.edition.title}`}
      />
      <Line
        title="Prywatność"
        detail="Łączy się tylko z usługami potrzebnymi do gry. Nie wysyła statystyk ani telemetrii."
      />
      <Line title="Logi" detail="Przydadzą się, gdy coś nie działa.">
        <Button icon={<SquareTerminal size={16} />} onClick={() => void run(api().open.logs())}>
          Otwórz logi
        </Button>
      </Line>
    </div>
  )
}
