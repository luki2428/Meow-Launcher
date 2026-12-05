import {
  CircleCheck,
  Download,
  Folder,
  Gamepad2,
  LoaderCircle,
  Lock,
  Package,
  Play,
  Power,
  RefreshCw,
  SlidersHorizontal,
  SquareTerminal,
  TriangleAlert,
  User,
  WifiOff,
  X
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../lib/app'
import { deriveDock, type DockAction, type DockIcon, type DockView } from '../lib/dock'
import { api, useLauncher, useNow } from '../lib/launcher'
import { AccountMenu } from './AccountMenu'
import style from './Dock.module.scss'

const STATUS_ICONS: Record<DockIcon, ReactNode> = {
  check: <CircleCheck size={20} />,
  spinner: <LoaderCircle size={20} className="spin" />,
  download: <Download size={20} />,
  game: <Gamepad2 size={20} />,
  alert: <TriangleAlert size={20} />,
  user: <User size={20} />,
  lock: <Lock size={20} />,
  offline: <WifiOff size={20} />,
  pack: <Package size={20} />
}

const SECONDARY_ICONS: Partial<Record<DockAction, ReactNode>> = {
  pack: <SlidersHorizontal size={18} />,
  folder: <Folder size={18} />,
  cancel: <X size={18} />,
  logs: <SquareTerminal size={18} />,
  stop: <Power size={18} />,
  check: <RefreshCw size={18} />,
  play: <RefreshCw size={18} />,
  relogin: <User size={18} />
}

/** Bottom dock: account, one sentence of status, secondary actions and the one main button. */
export function Dock(): React.JSX.Element {
  const { state, run, notify } = useLauncher()
  const app = useApp()
  const now = useNow(1000)
  const view: DockView = deriveDock(state, now)
  const busy = ['downloading', 'verifying', 'preparing', 'launching', 'launcher-update'].includes(
    view.kind
  )

  const act = async (action: DockAction): Promise<void> => {
    switch (action) {
      case 'play':
        await run(api().game.play())
        break
      case 'play-offline':
        notify(
          'Grasz bez sprawdzenia wersji. Jeśli serwer ma już nowszą paczkę, odrzuci połączenie.',
          'neutral'
        )
        await run(api().game.play({ offlinePack: true }))
        break
      case 'check':
        await run(api().pack.check())
        break
      case 'cancel':
        await run(api().game.cancel())
        break
      case 'stop':
        if (
          await app.confirm({
            title: 'Zamknąć Minecrafta?',
            message:
              'Gra zostanie zakończona natychmiast, bez zapisu. Jeśli grasz w świecie jednoosobowym, najpierw wyjdź z niego w grze.',
            confirm: 'Zamknij grę',
            tone: 'danger'
          })
        )
          await run(api().game.stop())
        break
      case 'logs':
        await run(api().open.logs())
        break
      case 'relogin':
        await app.loginMicrosoft()
        break
      case 'pack':
        app.navigate('pack')
        break
      case 'folder':
        await run(api().open.gameDirectory())
        break
    }
  }

  const { primary } = view
  return (
    <div className={style.dock} data-kind={view.kind}>
      <AccountMenu disabled={busy} />
      <div className={style.divider} />

      <div className={style.status}>
        {view.bar ? (
          <div className={style.progress}>
            <div className={style.progressHead}>
              <span className={style.title}>{view.title}</span>
              {view.bar.counter && (
                <span className={`mono ${style.counter}`}>{view.bar.counter}</span>
              )}
            </div>
            <div className={style.track} data-tone={view.bar.tone}>
              <div
                className={style.fill}
                style={{ width: `${Math.max(2, Math.min(100, view.bar.value ?? 0))}%` }}
              />
            </div>
            <span className={style.detail}>{view.detail}</span>
          </div>
        ) : (
          <>
            <span className={style.statusIcon} data-tone={view.tone}>
              {STATUS_ICONS[view.icon]}
            </span>
            <span className={style.text}>
              <span className={style.title}>{view.title}</span>
              <span className={style.detail} title={view.detail}>
                {view.detail}
              </span>
            </span>
          </>
        )}
      </div>

      <div className={style.secondary}>
        {view.secondary.map((item) =>
          item.compact ? (
            <button
              key={item.action}
              type="button"
              className={style.square}
              aria-label={item.label}
              title={item.label}
              onClick={() => void act(item.action)}
            >
              {SECONDARY_ICONS[item.action]}
            </button>
          ) : (
            <button
              key={item.action}
              type="button"
              className={style.pillButton}
              data-tone={item.action === 'cancel' ? 'ghost' : (item.tone ?? 'neutral')}
              onClick={() => void act(item.action)}
            >
              {SECONDARY_ICONS[item.action]}
              {item.label}
            </button>
          )
        )}
      </div>

      <button
        type="button"
        className={style.primary}
        data-variant={primary.variant}
        disabled={!primary.action}
        onClick={() => primary.action && void act(primary.action)}
        style={
          primary.fill !== undefined ? { ['--fill' as string]: `${primary.fill}%` } : undefined
        }
      >
        <span className={style.primaryRow}>
          {primary.icon === 'play' && <Play size={22} fill="currentColor" />}
          {primary.icon === 'download' && <Download size={22} />}
          {primary.icon === 'spinner' && <LoaderCircle size={22} className="spin" />}
          {primary.icon === 'game' && <Gamepad2 size={22} />}
          {primary.icon === 'lock' && <Lock size={22} />}
          <span className={style.primaryLabel}>{primary.label}</span>
        </span>
        {primary.sublabel && <span className={style.sublabel}>{primary.sublabel}</span>}
      </button>
    </div>
  )
}
