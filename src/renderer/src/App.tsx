import { TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import style from './App.module.scss'
import { ConfirmDialog } from './components/ConfirmDialog'
import { Sidebar } from './components/Sidebar'
import { Titlebar } from './components/Titlebar'
import {
  AppContext,
  type AppActions,
  type ConfirmOptions,
  type Screen,
  type SettingsSection
} from './lib/app'
import { LauncherProvider } from './components/LauncherProvider'
import { api, useLauncher } from './lib/launcher'
import { Home } from './screens/Home'
import { Login, MicrosoftWait } from './screens/Login'
import { News } from './screens/News'
import { Pack } from './screens/Pack'
import { Settings } from './screens/Settings'

const SEEN_NEWS = 'meow:seen-news'
const DEV_TOOLS = 'meow:dev-tools'

export default function App(): React.JSX.Element {
  return (
    <LauncherProvider fallback={<div className={style.loading} aria-busy="true" />}>
      <Shell />
    </LauncherProvider>
  )
}

interface PendingConfirm extends ConfirmOptions {
  resolve(value: boolean): void
}

function Shell(): React.JSX.Element {
  const { state, notify, run } = useLauncher()
  const developerMode = state.settings.developerMode
  const [screen, setScreen] = useState<Screen>('home')
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const signingInRef = useRef(false)
  const [seenNews, setSeenNews] = useState(() => readSeen())
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
  const [devTools, setDevTools] = useState(() => readStored(DEV_TOOLS) === '1')
  const loggedIn = state.settings.accounts.length > 0

  const loginMicrosoft = useCallback(async () => {
    if (signingInRef.current) return
    signingInRef.current = true
    setSigningIn(true)
    try {
      const result = await api().accounts.loginMicrosoft()
      if (result.ok) notify(`Zalogowano jako ${result.data.username}.`, 'success')
      else if (result.error.code !== 'MICROSOFT_LOGIN_CANCELLED') notify(result.error.message)
    } catch {
      notify('Launcher nie odpowiedział. Uruchom go ponownie.')
    } finally {
      signingInRef.current = false
      setSigningIn(false)
    }
  }, [notify])

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setPending((current) => {
          current?.resolve(false)
          return { ...options, resolve }
        })
      }),
    []
  )

  const latestNews = state.community.news[0]?.id ?? state.community.changelog[0]?.id ?? null
  const navigate = useCallback(
    (next: Screen) => {
      setScreen(next)
      if (next === 'news' && latestNews) {
        writeSeen(latestNews)
        setSeenNews(latestNews)
      }
    },
    [latestNews]
  )

  const openSettings = useCallback(
    (section: SettingsSection) => {
      setSettingsSection(section)
      navigate('settings')
    },
    [navigate]
  )

  // Ctrl+Shift+M reveals (or hides again) the developer tools. Discoverability only: the main
  // process decides whether the MCP server may run.
  useEffect(() => {
    if (!loggedIn) return
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return
      if (event.code !== 'KeyM' || event.repeat) return
      event.preventDefault()
      const next = !devTools
      setDevTools(next)
      writeStored(DEV_TOOLS, next ? '1' : null)
      if (next) {
        openSettings('developer')
        notify('Narzędzia twórcy są widoczne. Ctrl+Shift+M je ukrywa.', 'neutral')
      } else if (developerMode) {
        notify('Sekcje twórcy zostają widoczne, dopóki tryb twórcy jest włączony.', 'neutral')
      } else if (settingsSection === 'developer' || settingsSection === 'mcp') {
        setSettingsSection('general')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [loggedIn, devTools, developerMode, settingsSection, openSettings, notify])

  const actions = useMemo<AppActions>(
    () => ({
      screen,
      navigate,
      loginMicrosoft,
      confirm,
      settingsSection,
      openSettings,
      devTools
    }),
    [screen, navigate, loginMicrosoft, confirm, settingsSection, openSettings, devTools]
  )

  const close = (value: boolean): void => {
    pending?.resolve(value)
    setPending(null)
  }

  return (
    <AppContext.Provider value={actions}>
      <div className={style.window}>
        <Titlebar version={state.version} />
        {loggedIn ? (
          <div className={style.body}>
            <Sidebar
              screen={screen}
              onNavigate={navigate}
              badges={{
                pack: state.pack.check.status === 'update',
                news: latestNews !== null && latestNews !== seenNews,
                settings: state.update.stage === 'ready'
              }}
              onDiscord={state.discord ? () => void run(api().open.discord()) : undefined}
            />
            <main className={style.content}>
              {state.settingsWarning && <Banner message={state.settingsWarning} />}
              {screen === 'home' && <Home />}
              {screen === 'pack' && <Pack />}
              {screen === 'news' && <News />}
              {screen === 'settings' && <Settings />}
            </main>
          </div>
        ) : (
          <Login signingIn={signingIn} />
        )}
        {signingIn && loggedIn && <MicrosoftWait overlay />}
      </div>
      {pending && <ConfirmDialog {...pending} onClose={close} />}
    </AppContext.Provider>
  )
}

function Banner({ message }: { message: string }): React.JSX.Element | null {
  // Dismissing hides this message only; a different warning shows again.
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (dismissed === message) return null
  return (
    <div className={style.banner} role="alert">
      <TriangleAlert size={16} />
      <span>{message}</span>
      <button type="button" onClick={() => setDismissed(message)}>
        OK
      </button>
    </div>
  )
}

function readSeen(): string | null {
  return readStored(SEEN_NEWS)
}

function writeSeen(id: string): void {
  writeStored(SEEN_NEWS, id)
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Storage only remembers UI conveniences (news badge, developer tools).
  }
}
