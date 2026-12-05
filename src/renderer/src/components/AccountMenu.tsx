import { Check, ChevronDown, LogOut, Play, User } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { api, useLauncher } from '../lib/launcher'
import { Avatar } from './Avatar'
import style from './AccountMenu.module.scss'
import { MicrosoftLogo } from './MicrosoftLogo'

const NICK = /^[A-Za-z0-9_]{3,16}$/

/** The account chip in the dock and its popover (switch, add, sign out). */
export function AccountMenu({ disabled }: { disabled?: boolean }): React.JSX.Element {
  const { state, run } = useLauncher()
  const app = useApp()
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [nick, setNick] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const { accounts, selectedAccount } = state.settings
  const selected = accounts.find((account) => account.uuid === selectedAccount) ?? null

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent | KeyboardEvent): void => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !root.current?.contains(event.target as Node)
      ) {
        setOpen(false)
        setAdding(false)
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  const select = async (id: string): Promise<void> => {
    setOpen(false)
    if (id !== selectedAccount) await run(api().accounts.select(id))
  }
  const addOffline = async (): Promise<void> => {
    if (!NICK.test(nick)) return
    const account = await run(api().accounts.addOffline(nick))
    if (account) {
      setNick('')
      setAdding(false)
      setOpen(false)
    }
  }
  const signOut = async (): Promise<void> => {
    if (!selected) return
    setOpen(false)
    const sure = await app.confirm({
      title: `Wylogować ${selected.username}?`,
      message:
        selected.type === 'microsoft'
          ? 'Launcher usunie zapisaną sesję Microsoft z tego komputera. Światy i ustawienia gry zostają.'
          : 'Konto offline zniknie z listy. Światy i ustawienia gry zostają.',
      confirm: 'Wyloguj',
      tone: 'danger'
    })
    if (sure) await run(api().accounts.remove(selected.id))
  }

  return (
    <div className={style.root} ref={root}>
      <button
        type="button"
        className={style.chip}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar account={selected} size={40} />
        <span className={style.who}>
          <span className={style.name}>{selected?.username ?? 'Wybierz konto'}</span>
          <span className={selected?.type === 'microsoft' ? style.microsoft : style.offline}>
            {selected
              ? selected.type === 'microsoft'
                ? 'Konto Microsoft'
                : 'Konto offline'
              : 'brak konta'}
          </span>
        </span>
        <ChevronDown size={18} className={style.chevron} />
      </button>

      {open && (
        <div className={style.menu} role="menu">
          <div className={`caps ${style.heading}`}>Konta na tym komputerze</div>
          {accounts.map((account) => (
            <button
              key={account.id}
              type="button"
              role="menuitemradio"
              aria-checked={account.uuid === selectedAccount}
              className={style.account}
              onClick={() => void select(account.id)}
            >
              <Avatar account={account} size={36} />
              <span className={style.who}>
                <span className={style.name}>{account.username}</span>
                <span
                  className={
                    account.type === 'microsoft' ? style.microsoftPlain : style.offlinePlain
                  }
                >
                  {account.type === 'microsoft' ? 'Konto Microsoft' : 'Konto offline'}
                </span>
              </span>
              {account.uuid === selectedAccount && <Check size={18} className={style.check} />}
            </button>
          ))}
          <div className={style.separator} />
          {state.microsoftAvailable && (
            <button
              type="button"
              role="menuitem"
              className={style.action}
              onClick={() => {
                setOpen(false)
                void app.loginMicrosoft()
              }}
            >
              <MicrosoftLogo size={18} /> Dodaj konto Microsoft
            </button>
          )}
          {adding ? (
            <form
              className={style.addForm}
              onSubmit={(event) => {
                event.preventDefault()
                void addOffline()
              }}
            >
              <input
                autoFocus
                value={nick}
                maxLength={16}
                placeholder="Nick (3–16 znaków)"
                aria-label="Nick konta offline"
                onChange={(event) => setNick(event.target.value.replace(/[^A-Za-z0-9_]/g, ''))}
              />
              <button type="submit" disabled={!NICK.test(nick)} aria-label="Dodaj konto offline">
                <Play size={14} fill="currentColor" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              className={style.action}
              onClick={() => setAdding(true)}
            >
              <User size={18} /> Dodaj konto offline
            </button>
          )}
          {selected && (
            <button
              type="button"
              role="menuitem"
              className={`${style.action} ${style.danger}`}
              onClick={() => void signOut()}
            >
              <LogOut size={18} /> Wyloguj {selected.username}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
