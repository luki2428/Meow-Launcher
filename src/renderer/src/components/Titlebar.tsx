import { Minus, X } from 'lucide-react'
import logo from '../assets/logo-mark.svg'
import { api } from '../lib/launcher'
import style from './Titlebar.module.scss'

/** Frameless window chrome: the bar drags the window, the buttons do not. */
export function Titlebar({ version }: { version: string }): React.JSX.Element {
  return (
    <header className={style.bar}>
      <div className={style.brand}>
        <img src={logo} alt="" width={18} height={18} />
        <span className={`display ${style.name}`}>meow</span>
        <span className={style.product}>LAUNCHER</span>
      </div>
      <span className={`mono ${style.version}`}>v{version}</span>
      <button
        type="button"
        className={style.control}
        aria-label="Minimalizuj"
        onClick={() => api().window.minimize()}
      >
        <Minus size={16} />
      </button>
      <button
        type="button"
        className={`${style.control} ${style.close}`}
        aria-label="Zamknij"
        onClick={() => api().window.close()}
      >
        <X size={16} />
      </button>
    </header>
  )
}
