import {
  ArrowRightLeft,
  Bot,
  CircleCheck,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  Info,
  KeyRound,
  Library,
  LoaderCircle,
  Megaphone,
  Package,
  RefreshCw,
  Server,
  Settings as SettingsIcon,
  ShieldAlert,
  SquareTerminal,
  Trash2,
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
  type DeveloperPackOptions,
  type PackRepoStatus,
  type PromoteReport,
  type PublishPlan,
  type ServerPackPlan,
  type ServerPackResult,
  type WorkspaceInfo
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
  { id: 'publish', label: 'Publikacja paczki', icon: CloudUpload },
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
const RELEASE = /^\d+\.\d+\.\d+$/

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
          {section === 'publish' && <Publish />}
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
      <Workspace />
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

/** Every path of a list; a long one scrolls inside its box, nothing is left out. */
function Paths({ paths }: { paths: string[] }): React.JSX.Element {
  return (
    <ul className={style.list}>
      {paths.map((path) => (
        <li key={path} className="mono">
          {path}
        </li>
      ))}
    </ul>
  )
}

const spinner = <LoaderCircle size={16} className="spin" />

function Workspace(): React.JSX.Element {
  const { state, run, notify } = useLauncher()
  const enabled = state.settings.developerMode
  const idle = IDLE.includes(state.game.state)
  const [info, setInfo] = useState<WorkspaceInfo | null>(null)
  const [report, setReport] = useState<PromoteReport | null>(null)
  const [working, setWorking] = useState(false)

  useEffect(() => {
    let alive = true
    void api()
      .developer.workspace()
      .then((result) => alive && result.ok && setInfo(result.data))
    return () => {
      alive = false
    }
  }, [enabled])

  const promote = async (): Promise<void> => {
    setWorking(true)
    try {
      const result = await run(api().developer.promoteMods())
      if (!result) return
      setReport(result)
      notify(
        result.promoted.length || result.kept.length
          ? `Z Modrinth: ${result.promoted.length}. Zostaje w overrides: ${result.kept.length}.`
          : 'W overrides/mods nie ma plików .jar.',
        result.notRemoved?.length ? 'danger' : 'success'
      )
      const next = await api().developer.workspace()
      if (next.ok) setInfo(next.data)
    } finally {
      setWorking(false)
    }
  }

  const licenses = report?.kept.filter((mod) => mod.licenseCheck).length ?? 0
  return (
    <div className={`${page.card} ${style.card}`}>
      <Line
        title="Pliki paczki"
        detail={
          <>
            <span>
              overrides/ z config, defaultconfigs, kubejs i modami spoza Modrinth. Gra testowa i
              publikacja biorą je stąd.
            </span>
            {info && (
              <span>{`Plików: ${info.overrides.files} · modów .jar: ${info.overrides.mods}`}</span>
            )}
            {info && info.problems.length > 0 && (
              <span className={style.error}>
                {info.problems[0]}
                {info.problems.length > 1 ? ` (i ${info.problems.length - 1} więcej)` : ''}
              </span>
            )}
          </>
        }
      >
        <Button
          icon={<FolderOpen size={16} />}
          onClick={() => void run(api().developer.openOverrides())}
        >
          Otwórz
        </Button>
      </Line>
      <Line
        title="Mody z CurseForge"
        detail="Wrzuć pliki .jar do overrides/mods. Te, które Modrinth ma bajt w bajt, trafią do manifestu, a reszta zostanie w overrides."
      >
        <Button
          variant="accent-soft"
          icon={working ? spinner : <ArrowRightLeft size={16} />}
          disabled={!enabled || !idle || working}
          title={enabled ? undefined : 'Najpierw włącz tryb twórcy'}
          onClick={() => void promote()}
        >
          Zamień na Modrinth
        </Button>
      </Line>
      {report && (report.promoted.length > 0 || report.kept.length > 0) && (
        <div className={style.report}>
          {report.promoted.length > 0 && (
            <>
              <div className={style.reportTitle}>
                <CircleCheck size={14} /> Z Modrinth: {report.promoted.length}
              </div>
              <ul>
                {report.promoted.map((mod) => (
                  <li key={mod.file}>
                    {`${mod.title} ${mod.version}`}
                    {mod.warning && <span className={style.warning}>{` · ${mod.warning}`}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {report.kept.length > 0 && (
            <>
              <div className={style.reportTitle}>
                <Package size={14} /> Zostają w overrides: {report.kept.length}
              </div>
              <ul>
                {report.kept.map((mod) => (
                  <li key={mod.file}>
                    <span className="mono">{mod.file}</span>
                    {` · ${mod.name ?? mod.ids[0] ?? 'nieznany mod'} · licencja: ${mod.license ?? 'brak'}`}
                    {mod.licenseCheck && <span className={style.warning}> · sprawdź licencję</span>}
                    <span className={style.muted}>{` · ${mod.reason}`}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {licenses > 0 && (
            <span className={style.warning}>
              Overrides trafiają do publicznego repozytorium. Sprawdź, czy autorzy modów z dopiskiem
              „sprawdź licencję” pozwalają je rozpowszechniać, albo znajdź je na Modrinth.
            </span>
          )}
          {report.notRemoved && report.notRemoved.length > 0 && (
            <span className={style.error}>
              {`Nie udało się usunąć: ${report.notRemoved.join(', ')}. Usuń je ręcznie, inaczej mod będzie w paczce dwa razy.`}
            </span>
          )}
        </div>
      )}
      <Line
        title="Paczki wzorcowe"
        detail={`Foldery, .zip i .mrpack innych paczek w references/. Asystent AI może je przeglądać, nic z nich nie trafia do paczki.${info ? ` Paczek: ${info.references}.` : ''}`}
      >
        <Button
          icon={<Library size={16} />}
          onClick={() => void run(api().developer.openReferences())}
        >
          Otwórz
        </Button>
      </Line>
    </div>
  )
}

function ServerPack({ enabled }: { enabled: boolean }): React.JSX.Element {
  const { state, run, notify } = useLauncher()
  const [plan, setPlan] = useState<ServerPackPlan | null>(null)
  const [built, setBuilt] = useState<ServerPackResult | null>(null)
  const [busy, setBusy] = useState<'plan' | 'build' | null>(null)
  const idle = IDLE.includes(state.game.state) || state.game.state === 'running'

  const check = async (): Promise<void> => {
    setBusy('plan')
    try {
      const next = await run(api().serverPack.plan())
      if (next) {
        setPlan(next)
        setBuilt(null)
      }
    } finally {
      setBusy(null)
    }
  }

  const build = async (): Promise<void> => {
    setBusy('build')
    try {
      const result = await run(api().serverPack.build())
      if (result) {
        setBuilt(result)
        notify(
          `Paczka serwera gotowa: ${result.mods} modów, ${Math.round(result.bytes / 1024 / 1024)} MB.`,
          'success'
        )
      }
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={`${page.card} ${style.card}`}>
      <Line
        title="Paczka serwera"
        detail="Mody potrzebne na serwerze (bez tych tylko dla gracza), config, defaultconfigs i kubejs w jednym .zip z instrukcją. NeoForge i EULA instaluje właściciel serwera."
      >
        <Button
          icon={busy === 'plan' ? spinner : <Server size={16} />}
          disabled={!enabled || !idle || busy !== null}
          title={enabled ? undefined : 'Najpierw włącz tryb twórcy'}
          onClick={() => void check()}
        >
          Sprawdź
        </Button>
        <Button
          variant="accent-soft"
          icon={busy === 'build' ? spinner : <Download size={16} />}
          disabled={!enabled || !idle || busy !== null || !plan || plan.problems.length > 0}
          onClick={() => void build()}
        >
          Utwórz .zip
        </Button>
      </Line>
      {plan && (
        <div className={style.report}>
          <div className={style.reportTitle}>
            {`${plan.name} ${plan.version} · Minecraft ${plan.minecraft} · ${plan.loader.type === 'neoforge' ? `NeoForge ${plan.loader.version}` : 'Vanilla'}`}
          </div>
          <span>{`Mody na serwerze: ${plan.mods.length}. Pliki config, defaultconfigs i kubejs: ${plan.files}.`}</span>
          {plan.excluded.length > 0 && (
            <>
              <span>{`Pominięte (tylko u graczy): ${plan.excluded.length}`}</span>
              <ul className={style.list}>
                {plan.excluded.map((entry) => (
                  <li key={entry.path}>
                    {entry.title ?? <span className="mono">{entry.path}</span>}
                    <span className={style.muted}>{` · ${entry.reason ?? ''}`}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {plan.flagged.length > 0 && (
            <>
              <span className={style.warning}>{`Do sprawdzenia: ${plan.flagged.length}`}</span>
              <ul className={style.list}>
                {plan.flagged.map((entry) => (
                  <li key={entry.path}>
                    {entry.title ?? <span className="mono">{entry.path}</span>}
                    <span className={style.muted}>{` · ${entry.reason ?? ''}`}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {plan.warnings.map((warning) => (
            <span key={warning} className={style.warning}>
              {warning}
            </span>
          ))}
          {plan.problems.length > 0 && (
            <ul className={style.error}>
              {plan.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          <span className={style.muted}>
            Pominięcie wynika z danych autorów na Modrinth. Popraw je w developer/server-pack.txt:
            +mods/plik.jar dodaje mod, -mods/plik.jar go pomija.
          </span>
        </div>
      )}
      {built && (
        <Line title="Gotowe" detail={<span className={`mono ${style.path}`}>{built.file}</span>}>
          <Button icon={<FolderOpen size={16} />} onClick={() => void run(api().serverPack.open())}>
            Otwórz folder
          </Button>
        </Line>
      )}
    </div>
  )
}

type RepoTask = 'repo' | 'token' | 'pull' | 'prepare' | 'publish'

function Publish(): React.JSX.Element {
  const { state, run, notify } = useLauncher()
  const app = useApp()
  const now = useNow(30_000)
  const enabled = state.settings.developerMode
  const [status, setStatus] = useState<PackRepoStatus | null>(null)
  const [repo, setRepo] = useState('')
  const [branch, setBranch] = useState('')
  const [token, setToken] = useState('')
  const [plan, setPlan] = useState<PublishPlan | null>(null)
  const [version, setVersion] = useState('')
  // Kept across a repeated Przygotuj, so a stale plan does not cost the developer's text.
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<RepoTask | null>(null)

  const show = (next: PackRepoStatus): void => {
    setStatus(next)
    setRepo(next.repo)
    setBranch(next.branch)
  }

  useEffect(() => {
    let alive = true
    void api()
      .repo.status()
      .then((result) => {
        if (alive && result.ok) show(result.data)
      })
    return () => {
      alive = false
    }
  }, [enabled])

  const reload = async (): Promise<void> => {
    const result = await api().repo.status()
    if (result.ok) show(result.data)
  }

  const task = async (kind: RepoTask, action: () => Promise<void>): Promise<void> => {
    setBusy(kind)
    try {
      await action()
    } finally {
      setBusy(null)
    }
  }

  const saveRepo = (): Promise<void> =>
    task('repo', async () => {
      const next = await run(api().repo.configure({ repo, branch }), 'Repozytorium zapisane.')
      if (next) {
        show(next)
        setPlan(null)
      }
    })

  const saveToken = (): Promise<void> =>
    task('token', async () => {
      const next = await run(api().repo.setToken(token), 'Token działa i jest zapisany.')
      if (next) {
        show(next)
        setToken('')
      }
    })

  const clearToken = async (): Promise<void> => {
    const sure = await app.confirm({
      title: 'Usunąć token GitHub?',
      message: 'Pobieranie i publikacja paczki przestaną działać, dopóki nie zapiszesz nowego.',
      confirm: 'Usuń token',
      tone: 'danger'
    })
    if (!sure) return
    const next = await run(api().repo.clearToken(), 'Token usunięty.')
    if (next) show(next)
  }

  const pull = (): Promise<void> =>
    task('pull', async () => {
      let result = await api().repo.pull(false)
      if (!result.ok && result.error.code === 'LOCAL_CHANGES') {
        const sure = await app.confirm({
          title: 'Zastąpić lokalne zmiany?',
          message: result.error.message,
          confirm: 'Pobierz z GitHuba',
          tone: 'danger'
        })
        if (!sure) return
        result = await api().repo.pull(true)
      }
      if (!result.ok) {
        notify(result.error.message, 'danger')
        return
      }
      const { version: pulled, downloaded, removed, backup } = result.data
      notify(
        `Pobrano paczkę ${pulled}: zmienionych plików ${downloaded}${removed ? `, usuniętych ${removed}` : ''}.${backup ? ' Kopia lokalnych zmian jest w developer/.meow/backups.' : ''}`,
        'success'
      )
      setPlan(null)
      await reload()
    })

  const prepare = (): Promise<void> =>
    task('prepare', async () => {
      const next = await run(api().repo.prepare())
      if (next) {
        setPlan(next)
        setVersion(next.version.suggested)
      }
    })

  const publish = (): Promise<void> =>
    task('publish', async () => {
      if (!plan) return
      const sure = await app.confirm({
        title: `Opublikować paczkę ${version}?`,
        message: `Commit trafi na gałąź ${plan.branch} repozytorium ${plan.repo}. Workflow zbuduje wydanie, a gracze dostaną je przy następnym uruchomieniu launchera razem z wpisem „${title.trim() || plan.changelog.title}” w nowościach.`,
        confirm: 'Opublikuj',
        tone: 'accent'
      })
      if (!sure) return
      const result = await run(
        api().repo.publish({ version, head: plan.head, local: plan.local, title, note }),
        `Opublikowano paczkę ${version}. Wydanie pojawi się po kilku minutach.`
      )
      if (result) {
        setPlan(null)
        setTitle('')
        setNote('')
        await reload()
      }
    })

  const ready = enabled && Boolean(status?.token.configured)
  const local = status?.local
  const changed = local ? local.added + local.modified + local.removed : 0
  const changes = plan
    ? plan.changes.added.length + plan.changes.modified.length + plan.changes.removed.length
    : 0
  const why = !enabled
    ? 'Najpierw włącz tryb twórcy'
    : !status?.token.configured
      ? 'Najpierw zapisz token GitHub'
      : undefined

  return (
    <>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Repozytorium"
          detail="Repozytorium paczki z manifest.json i overrides/. Każdy push na tę gałąź tworzy wydanie dla graczy."
        >
          <form
            className={style.form}
            onSubmit={(event) => {
              event.preventDefault()
              void saveRepo()
            }}
          >
            <input
              className={`mono ${style.input} ${style.wide}`}
              value={repo}
              maxLength={140}
              placeholder="właściciel/nazwa"
              aria-label="Repozytorium (właściciel/nazwa)"
              onChange={(event) => setRepo(event.target.value.trim())}
            />
            <input
              className={`mono ${style.input}`}
              value={branch}
              maxLength={100}
              placeholder="main"
              aria-label="Gałąź"
              onChange={(event) => setBranch(event.target.value.trim())}
            />
            <Button
              type="submit"
              disabled={
                !status || busy !== null || (repo === status.repo && branch === status.branch)
              }
            >
              Zapisz
            </Button>
          </form>
        </Line>
        <Line
          title="Token GitHub"
          detail={
            status?.token.configured
              ? status.token.persistent
                ? 'Zapisany i zaszyfrowany w systemie.'
                : 'Zapisany do zamknięcia launchera: system nie pozwala go zaszyfrować.'
              : 'Fine-grained token tylko dla tego repozytorium, z uprawnieniem Contents: Read and write.'
          }
        >
          {status?.token.configured ? (
            <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => void clearToken()}>
              Usuń token
            </Button>
          ) : (
            <form
              className={style.form}
              onSubmit={(event) => {
                event.preventDefault()
                void saveToken()
              }}
            >
              <input
                className={`mono ${style.input} ${style.wide}`}
                type="password"
                value={token}
                maxLength={300}
                autoComplete="off"
                spellCheck={false}
                placeholder="github_pat_…"
                aria-label="Token GitHub"
                onChange={(event) => setToken(event.target.value.trim())}
              />
              <Button
                type="submit"
                icon={busy === 'token' ? spinner : <KeyRound size={16} />}
                disabled={token.length < 20 || busy !== null}
              >
                Zapisz
              </Button>
              <Button
                variant="ghost"
                icon={<ExternalLink size={16} />}
                onClick={() => void run(api().repo.open('token'))}
              >
                Utwórz
              </Button>
            </form>
          )}
        </Line>
      </div>
      <div className={`${page.card} ${style.card}`}>
        <Line
          title="Synchronizacja"
          detail={
            <>
              <span>
                {status?.base
                  ? `Ostatnio: wersja ${status.base.version ?? '?'} · commit ${status.base.commit.slice(0, 7)} · ${formatAgo(status.base.at, now)}`
                  : 'Paczka nie była jeszcze pobrana z GitHuba ani stąd opublikowana.'}
              </span>
              {local && (
                <span>
                  {changed === 0
                    ? 'Brak lokalnych zmian.'
                    : `Lokalne zmiany: dodane ${local.added}, zmienione ${local.modified}, usunięte ${local.removed}.`}
                </span>
              )}
            </>
          }
        >
          <Button
            icon={busy === 'pull' ? spinner : <CloudDownload size={16} />}
            disabled={!ready || busy !== null}
            title={why}
            onClick={() => void pull()}
          >
            Pobierz
          </Button>
        </Line>
        <Line
          title="Publikacja"
          detail="Najpierw pokazuje zmiany, licencje modów z overrides i wersję. Nic nie jest wysyłane bez Twojego potwierdzenia."
        >
          <Button
            variant="accent-soft"
            icon={busy === 'prepare' ? spinner : <CloudUpload size={16} />}
            disabled={!ready || busy !== null}
            title={why}
            onClick={() => void prepare()}
          >
            Przygotuj
          </Button>
        </Line>
        {status?.base && (
          <Line title="Na GitHubie" detail="Commit ostatniej synchronizacji i workflow wydań.">
            <Button
              variant="ghost"
              icon={<GitCommitHorizontal size={16} />}
              onClick={() => void run(api().repo.open('commit'))}
            >
              Commit
            </Button>
            <Button
              variant="ghost"
              icon={<ExternalLink size={16} />}
              onClick={() => void run(api().repo.open('actions'))}
            >
              Actions
            </Button>
          </Line>
        )}
      </div>
      {plan && (
        <div className={`${page.card} ${style.card}`}>
          <div className={style.report}>
            <div
              className={style.reportTitle}
            >{`Zmiany względem ${plan.repo} (${plan.branch})`}</div>
            {changes === 0 && <span>Paczka na GitHubie jest taka sama jak lokalna.</span>}
            {plan.mods.added.length > 0 && (
              <>
                <span>{`Nowe mody w manifeście: ${plan.mods.added.length}`}</span>
                <Paths paths={plan.mods.added} />
              </>
            )}
            {plan.mods.updated.length > 0 && (
              <>
                <span>{`Zmienione mody: ${plan.mods.updated.length}`}</span>
                <Paths paths={plan.mods.updated} />
              </>
            )}
            {plan.mods.removed.length > 0 && (
              <>
                <span>{`Usunięte mody: ${plan.mods.removed.length}`}</span>
                <Paths paths={plan.mods.removed} />
              </>
            )}
            {plan.changes.added.length > 0 && (
              <>
                <span>{`Nowe pliki: ${plan.changes.added.length}`}</span>
                <Paths paths={plan.changes.added} />
              </>
            )}
            {plan.changes.modified.length > 0 && (
              <>
                <span>{`Zmienione pliki: ${plan.changes.modified.length}`}</span>
                <Paths paths={plan.changes.modified} />
              </>
            )}
            {plan.changes.removed.length > 0 && (
              <>
                <span>{`Usunięte pliki: ${plan.changes.removed.length}`}</span>
                <Paths paths={plan.changes.removed} />
              </>
            )}
            {plan.jars.length > 0 && (
              <>
                <div className={style.reportTitle}>
                  <ShieldAlert size={14} /> Mody wysyłane do publicznego repozytorium
                </div>
                <ul>
                  {plan.jars.map((jar) => (
                    <li key={jar.path}>
                      <span className="mono">{jar.path}</span>
                      {` · ${jar.name ?? 'nieznany mod'} · licencja: ${jar.license ?? 'brak'}`}
                      {jar.licenseCheck && (
                        <span className={style.warning}>
                          {' '}
                          · sprawdź, czy autor pozwala go rozpowszechniać
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {plan.scripts.length > 0 && (
              <>
                <div className={style.reportTitle}>
                  <FileCode2 size={14} /> Skrypty KubeJS: kod uruchamiany u każdego gracza
                </div>
                <Paths paths={plan.scripts} />
              </>
            )}
            {plan.warnings.map((warning) => (
              <span key={warning} className={style.warning}>
                {warning}
              </span>
            ))}
            {plan.overwritten.length > 0 && (
              <>
                <span className={style.warning}>
                  {plan.synced
                    ? 'Te pliki zmieniły się na GitHubie od ostatniej synchronizacji. Publikacja je zastąpi (zostaną w historii repozytorium):'
                    : 'Ta paczka nie była jeszcze pobrana z GitHuba, więc publikacja zastąpi poniższe pliki z repozytorium lokalnymi (zostaną w historii). Jeśli są tam zmiany, których nie masz, najpierw kliknij Pobierz.'}
                </span>
                <Paths paths={plan.overwritten} />
              </>
            )}
            {plan.problems.length > 0 && (
              <>
                <span className={style.error}>Przed publikacją popraw:</span>
                <ul className={style.error}>
                  {plan.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className={style.report}>
            <div className={style.reportTitle}>
              <Megaphone size={14} /> Co nowego dla graczy
            </div>
            <span>
              Wpis trafi do changelogu paczki i pokaże się graczom w launcherze razem z nową wersją.
              Twoja notatka będzie na początku, a pod nią lista zmian, którą launcher dopisze sam.
            </span>
            <input
              className={`${style.input} ${style.full}`}
              value={title}
              maxLength={200}
              placeholder={plan.changelog.title}
              aria-label="Tytuł wpisu w changelogu"
              onChange={(event) => setTitle(event.target.value)}
            />
            <textarea
              className={`${style.input} ${style.full} ${style.textarea}`}
              value={note}
              maxLength={4000}
              rows={3}
              placeholder="Opcjonalnie: kilka słów od Ciebie, np. co warto sprawdzić. Każda linia to osobny punkt."
              aria-label="Notatka do changelogu"
              onChange={(event) => setNote(event.target.value)}
            />
            <span className={style.muted}>Launcher dopisze:</span>
            <ul>
              {plan.changelog.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <Line
            title="Wersja"
            detail={`Ostatnie wydanie: ${plan.version.release ?? 'brak'} · w repozytorium: ${plan.version.remote ?? 'brak'} · lokalnie: ${plan.version.current}. Nowa musi być wyższa.`}
          >
            <form
              className={style.form}
              onSubmit={(event) => {
                event.preventDefault()
                void publish()
              }}
            >
              <input
                className={`mono ${style.input}`}
                value={version}
                maxLength={20}
                aria-label="Wersja paczki"
                onChange={(event) => setVersion(event.target.value.trim())}
              />
              <Button
                type="submit"
                variant="primary"
                icon={busy === 'publish' ? spinner : <CloudUpload size={16} />}
                disabled={
                  busy !== null ||
                  !RELEASE.test(version) ||
                  changes === 0 ||
                  plan.problems.length > 0
                }
              >
                Opublikuj
              </Button>
            </form>
          </Line>
        </div>
      )}
      <ServerPack enabled={enabled} />
      <p className={style.note}>
        Publikujesz tylko Ty, z tego okna. Asystent AI nie ma dostępu do tokenu ani narzędzia do
        publikacji.
      </p>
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
