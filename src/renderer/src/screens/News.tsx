import { Info, Megaphone, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Pill } from '../components/ui'
import { formatDay } from '../lib/format'
import { useLauncher, useNow } from '../lib/launcher'
import type { CommunityEntry } from '../../../shared/community'
import page from './Page.module.scss'
import style from './News.module.scss'

type Filter = 'all' | 'pack' | 'server'
type Entry = CommunityEntry & { kind: 'pack' | 'server' }

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Wszystko' },
  { value: 'pack', label: 'Paczka' },
  { value: 'server', label: 'Serwer' }
]

const VERSION = /^v?\d+(\.\d+){0,3}$/

export function News(): React.JSX.Element {
  const { community } = useLauncher().state
  const now = useNow(60_000)
  const [filter, setFilter] = useState<Filter>('all')

  const entries: Entry[] = [
    ...community.changelog.map((entry) => ({ ...entry, kind: 'pack' as const })),
    ...community.news.map((entry) => ({ ...entry, kind: 'server' as const }))
  ]
    .filter((entry) => filter === 'all' || entry.kind === filter)
    .sort((a, b) => b.date.localeCompare(a.date))
  const announcement = community.news[0]

  return (
    <section className={page.page}>
      <header className={page.header}>
        <div>
          <h1 className={page.title}>Nowości</h1>
          <p className={page.meta}>Co się zmieniło w paczce i na serwerze</p>
        </div>
        <div className={style.filters} role="radiogroup" aria-label="Filtr">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={filter === option.value}
              onClick={() => setFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      {community.warning && (
        <div className={style.warning} role="note">
          <TriangleAlert size={16} />
          {community.warning}
        </div>
      )}

      <div className={style.columns}>
        <div className={style.list}>
          {entries.length === 0 && (
            <div className={page.empty}>
              {filter === 'all' ? 'Na razie nic tu nie ma.' : 'Brak wpisów w tej kategorii.'}
            </div>
          )}
          {entries.map((entry, index) => (
            <article
              key={`${entry.kind}:${entry.id}`}
              className={style.entry}
              data-latest={(index === 0 && filter === 'all') || undefined}
            >
              <header className={style.entryHead}>
                {entry.kind === 'pack' && VERSION.test(entry.id) && (
                  <span className={`mono ${style.version}`}>v{entry.id.replace(/^v/, '')}</span>
                )}
                <span className={`caps ${style.kind}`}>
                  {entry.kind === 'pack' ? 'Paczka' : 'Serwer'}
                </span>
                <h2 className={style.entryTitle}>{entry.title}</h2>
                <time className={style.date} dateTime={entry.date}>
                  {formatDay(entry.date, now)}
                </time>
              </header>
              <Body text={entry.body} />
            </article>
          ))}
        </div>

        <aside className={style.side}>
          {announcement && (
            <div className={style.announcement}>
              <div className={`caps ${style.announcementLabel}`}>
                <Megaphone size={14} /> Ogłoszenie serwera
              </div>
              <h2 className={style.announcementTitle}>{announcement.title}</h2>
              <p className={style.announcementBody}>{announcement.body}</p>
              <div className={style.announcementFoot}>
                <Pill>{formatDay(announcement.date, now)}</Pill>
              </div>
            </div>
          )}
          <div className={style.info}>
            <div className={style.infoTitle}>
              <Info size={18} /> Skąd biorą się nowości?
            </div>
            <p>
              Wpisy są w pliku konfiguracji paczki na GitHubie. Launcher tylko je czyta — bez
              własnego serwera i bez śledzenia.
            </p>
          </div>
        </aside>
      </div>
    </section>
  )
}

/** Plain text only: lines starting with "-", "*" or "•" become a list. Never parsed as HTML. */
function Body({ text }: { text: string }): React.JSX.Element {
  const lines = text.split('\n').map((line) => line.trim())
  const bullets = lines.filter(Boolean).every((line) => /^[-*•]\s+/.test(line))
  if (bullets && lines.filter(Boolean).length > 1)
    return (
      <ul className={style.bullets}>
        {lines.filter(Boolean).map((line, index) => (
          <li key={index}>{line.replace(/^[-*•]\s+/, '')}</li>
        ))}
      </ul>
    )
  return <p className={style.body}>{text}</p>
}
