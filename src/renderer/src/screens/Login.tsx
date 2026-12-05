import { LoaderCircle, Play, ShieldCheck, User, X } from 'lucide-react'
import { useState } from 'react'
import logo from '../assets/logo-mark.svg'
import scene from '../assets/scene.svg'
import { MicrosoftLogo } from '../components/MicrosoftLogo'
import { Button } from '../components/ui'
import { useApp } from '../lib/app'
import { api, useLauncher } from '../lib/launcher'
import style from './Login.module.scss'

const NICK = /^[A-Za-z0-9_]{3,16}$/

/** First run: no account yet. Microsoft is recommended, offline is a nick only. */
export function Login({ signingIn }: { signingIn: boolean }): React.JSX.Element {
  return (
    <div className={style.login}>
      <aside className={style.art}>
        <img className={style.scene} src={scene} alt="" draggable={false} />
        <div className={style.brand}>
          <span className={style.mark}>
            <img src={logo} alt="" width={44} height={44} />
          </span>
          <h1 className={`display ${style.wordmark}`}>meow launcher</h1>
          <p className={style.tagline}>
            Jeden klik i jesteś w grze. Paczka, Java i loader — wszystko ogarnia launcher.
          </p>
        </div>
      </aside>
      <section className={style.panel}>{signingIn ? <MicrosoftWait /> : <LoginForm />}</section>
    </div>
  )
}

function LoginForm(): React.JSX.Element {
  const { state, run } = useLauncher()
  const app = useApp()
  const [nick, setNick] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = NICK.test(nick)
  const invalid = nick.length > 0 && !valid

  const playOffline = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    await run(api().accounts.addOffline(nick))
    setBusy(false)
  }

  return (
    <div className={style.form}>
      <h2 className={style.heading}>Witaj! Kim jesteś?</h2>
      <p className={style.lead}>
        Wybierz sposób logowania. Możesz dodać kilka kont i przełączać się między nimi.
      </p>

      <button
        type="button"
        className={style.microsoft}
        disabled={!state.microsoftAvailable}
        onClick={() => void app.loginMicrosoft()}
      >
        <MicrosoftLogo size={20} />
        <span>Zaloguj przez Microsoft</span>
        {state.microsoftAvailable && <span className={style.recommended}>Zalecane</span>}
      </button>
      {!state.microsoftAvailable && (
        <p className={style.unavailable}>
          Logowanie Microsoft jest wyłączone w tej kopii launchera (brak identyfikatora aplikacji
          albo systemowego szyfrowania).
        </p>
      )}

      <div className={style.divider}>
        <span>albo zagraj offline</span>
      </div>

      <form onSubmit={(event) => void playOffline(event)}>
        <label className={style.label} htmlFor="nick">
          Nick w grze
        </label>
        <div className={style.input} data-invalid={invalid || undefined}>
          <User size={18} />
          <input
            id="nick"
            value={nick}
            maxLength={16}
            autoComplete="off"
            spellCheck={false}
            placeholder="np. Mruczek"
            aria-invalid={invalid}
            aria-describedby="nick-hint"
            onChange={(event) => setNick(event.target.value.trim())}
          />
        </div>
        <p id="nick-hint" className={style.hint} data-invalid={invalid || undefined}>
          3–16 znaków: litery, cyfry i _. Offline działa tylko na serwerach, które na to pozwalają.
        </p>
        <Button
          type="submit"
          className={style.offline}
          disabled={!valid || busy}
          icon={
            busy ? (
              <LoaderCircle size={18} className="spin" />
            ) : (
              <Play size={18} fill="currentColor" />
            )
          }
        >
          {valid ? `Graj offline jako ${nick}` : 'Graj offline'}
        </Button>
      </form>

      <div className={style.note}>
        <ShieldCheck size={18} />
        <p>
          Hasło wpisujesz tylko na stronie Microsoft — launcher go nie widzi. Sesja jest zapisana
          zaszyfrowana przez system.
        </p>
      </div>
      <div className={`mono ${style.version}`}>v{state.version}</div>
    </div>
  )
}

/** Waiting for the system browser. As an overlay when adding a second account. */
export function MicrosoftWait({ overlay }: { overlay?: boolean }): React.JSX.Element {
  const content = (
    <div className={style.wait} role="status">
      <span className={style.waitIcon}>
        <LoaderCircle size={28} className="spin" />
      </span>
      <h2 className={style.waitTitle}>Dokończ logowanie w przeglądarce</h2>
      <p className={style.waitText}>
        Otworzyliśmy stronę Microsoft. Po zalogowaniu wróć tutaj — reszta zrobi się sama.
      </p>
      <Button
        variant="ghost"
        icon={<X size={16} />}
        onClick={() => void api().accounts.cancelLogin()}
      >
        Anuluj
      </Button>
    </div>
  )
  if (!overlay) return content
  return (
    <div className={style.overlay}>
      <div className={style.overlayCard}>{content}</div>
    </div>
  )
}
