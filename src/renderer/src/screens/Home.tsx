import {
  ArrowRight,
  Box,
  Check,
  Layers,
  LoaderCircle,
  Puzzle,
  ServerOff,
  TriangleAlert,
  X
} from 'lucide-react'
import { useState } from 'react'
import scene from '../assets/scene.svg'
import { PlayerHead } from '../components/Avatar'
import { Dock } from '../components/Dock'
import { Pill } from '../components/ui'
import { useApp } from '../lib/app'
import { preparationSteps } from '../lib/dock'
import { formatDay, loaderName, plural } from '../lib/format'
import { pickTagline } from '../lib/taglines'
import { useLauncher, useNow } from '../lib/launcher'
import style from './Home.module.scss'

// Picked once per launcher start, so it stays put while switching screens.
const TAGLINE = pickTagline()

const PREPARING = [
  'preparing',
  'installing-java',
  'installing-minecraft',
  'installing-loader',
  'updating-modpack',
  'launching'
]

export function Home(): React.JSX.Element {
  const { state } = useLauncher()
  const { edition, server, pack } = state
  const [offlineHintClosed, setOfflineHintClosed] = useState(false)
  const offlinePack = pack.check.status === 'error' && pack.check.canPlayOffline

  return (
    <section className={style.home}>
      <img className={style.scene} src={scene} alt="" draggable={false} />
      <div className={style.shade} />

      <div className={style.hero}>
        <div className={style.pills}>
          <ServerPill />
          {server.status === 'online' && server.ping !== undefined && (
            <Pill>Ping {server.ping} ms</Pill>
          )}
          {pack.check.status === 'update' && (
            <Pill tone="accent" dot>
              Nowa wersja paczki
            </Pill>
          )}
        </div>
        <div className={`caps ${style.edition}`}>{edition.name}</div>
        <h1 className={`display ${style.title}`}>{edition.title}</h1>
        <p className={style.message}>{edition.message || TAGLINE}</p>
        {pack.info && (
          <div className={style.chips}>
            <span className={`mono ${style.chip}`}>
              <Box size={14} /> Minecraft {pack.info.minecraft}
            </span>
            {pack.info.loader.type !== 'vanilla' && (
              <span className={`mono ${style.chip}`}>
                <Layers size={14} /> {loaderName(pack.info.loader.type)} {pack.info.loader.version}
              </span>
            )}
            {pack.info.modCount > 0 && (
              <span className={`mono ${style.chip}`}>
                <Puzzle size={14} /> {pack.info.modCount}{' '}
                {plural(pack.info.modCount, 'mod', 'mody', 'modów')}
              </span>
            )}
          </div>
        )}
        <PlayersLine />
      </div>

      {offlinePack && !offlineHintClosed && (
        <div className={style.offlineHint} role="note">
          <span className={style.hintIcon}>
            <TriangleAlert size={18} />
          </span>
          <div>
            <strong>Nie udało się sprawdzić wersji</strong>
            <p>Możesz grać na zainstalowanej paczce, ale serwer może jej nie przyjąć.</p>
          </div>
          <button type="button" aria-label="Zamknij" onClick={() => setOfflineHintClosed(true)}>
            <X size={16} />
          </button>
        </div>
      )}

      <SideCard />

      <div className={style.dock}>
        <Dock />
      </div>
    </section>
  )
}

function ServerPill(): React.JSX.Element {
  const { server } = useLauncher().state
  if (server.status === 'online')
    return (
      <Pill tone="success" dot>
        Serwer online
        {server.players !== undefined && ` · ${server.players}/${server.maxPlayers ?? '?'}`}
      </Pill>
    )
  if (server.status === 'offline')
    return (
      <Pill tone="danger" dot>
        Serwer offline
      </Pill>
    )
  return (
    <Pill dot>
      {server.message.startsWith('Adres') ? 'Serwer nieskonfigurowany' : 'Status serwera nieznany'}
    </Pill>
  )
}

function PlayersLine(): React.JSX.Element | null {
  const { server } = useLauncher().state
  const sample = server.sample ?? []
  if (server.status === 'offline')
    return (
      <div className={`${style.players} ${style.serverOff}`} role="status">
        <ServerOff size={16} />
        <span>
          <strong>Serwer jest teraz wyłączony</strong>
          <small>Status odświeża się co 30 s</small>
        </span>
      </div>
    )
  if (server.status !== 'online' || !server.players) return null
  const others = server.players - Math.min(2, sample.length)
  const names = sample.slice(0, 2).join(', ')
  return (
    <div className={style.players}>
      {sample.length > 0 && (
        <span className={style.heads}>
          {sample.slice(0, 6).map((name) => (
            <PlayerHead key={name} name={name} size={24} />
          ))}
        </span>
      )}
      <span>
        {names
          ? `${names}${others > 0 ? ` i ${others} ${plural(others, 'inny gracz', 'innych', 'innych')}` : ''} ${sample.length + Math.max(0, others) === 1 ? 'gra' : 'grają'} teraz`
          : `${server.players} ${plural(server.players, 'gracz gra', 'graczy gra', 'graczy gra')} teraz`}
      </span>
    </div>
  )
}

/** Right-hand card: what is happening (preparing), who is online (in game) or what is new. */
function SideCard(): React.JSX.Element | null {
  const { state } = useLauncher()
  const { game, server, community, pack } = state
  const app = useApp()
  const now = useNow(60_000)

  if (PREPARING.includes(game.state))
    return (
      <aside className={style.card}>
        <div className={`caps ${style.cardHeading}`}>Przygotowanie</div>
        <ol className={style.steps}>
          {preparationSteps(state).map((step) => (
            <li key={step.title} data-status={step.status}>
              <span className={style.stepIcon}>
                {step.status === 'done' && <Check size={14} />}
                {step.status === 'active' && <LoaderCircle size={14} className="spin" />}
              </span>
              <span>
                <span className={style.stepTitle}>{step.title}</span>
                <span className={style.stepDetail}>{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </aside>
    )

  const me = state.settings.accounts.find((a) => a.uuid === state.settings.selectedAccount)
  if (game.state === 'running' && server.status === 'online' && server.sample?.length) {
    const extra = (server.players ?? 0) - Math.min(6, server.sample.length)
    return (
      <aside className={style.card}>
        <div className={style.cardTop}>
          <span className={`caps ${style.cardHeading}`}>Na serwerze teraz</span>
          <Pill tone="success" dot>
            {server.players}/{server.maxPlayers}
          </Pill>
        </div>
        <ul className={style.online}>
          {server.sample.slice(0, 6).map((name) => (
            <li key={name} data-me={name === me?.username || undefined}>
              <PlayerHead name={name} size={28} />
              <span>{name}</span>
              {name === me?.username && <span className={style.you}>Ty</span>}
            </li>
          ))}
        </ul>
        {extra > 0 && (
          <div className={style.more}>
            + {extra} {plural(extra, 'inny gracz', 'innych graczy', 'innych graczy')}
          </div>
        )}
      </aside>
    )
  }

  const latest = community.changelog[0]
  if (!latest) return null
  const entryVersion = /^v?\d+(\.\d+){0,3}$/.test(latest.id) ? latest.id.replace(/^v/, '') : null
  const upcoming = pack.check.status === 'update' && entryVersion === pack.check.latest
  const lines = latest.body
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
  return (
    <aside className={style.card}>
      <div className={style.cardTop}>
        <span className={`caps ${style.cardHeading}`}>
          {upcoming ? 'Co nowego' : 'Nowości w paczce'}
        </span>
        {entryVersion && <Pill tone="accent">v{entryVersion}</Pill>}
      </div>
      <h2 className={style.cardTitle}>{latest.title}</h2>
      {lines.length > 1 ? (
        <ul className={style.bullets}>
          {lines.slice(0, 3).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className={style.cardBody}>{latest.body}</p>
      )}
      <div className={style.cardFoot}>
        <span>{formatDay(latest.date, now)}</span>
        <button type="button" onClick={() => app.navigate('news')}>
          Pełny changelog <ArrowRight size={14} />
        </button>
      </div>
    </aside>
  )
}
