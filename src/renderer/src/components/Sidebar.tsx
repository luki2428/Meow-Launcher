import { Box, House, Newspaper, Settings, type LucideIcon } from 'lucide-react'
import type { Screen } from '../lib/app'
import { DiscordLogo } from './DiscordLogo'
import style from './Sidebar.module.scss'

const items: { screen: Screen; label: string; icon: LucideIcon }[] = [
  { screen: 'home', label: 'Graj', icon: House },
  { screen: 'pack', label: 'Paczka', icon: Box },
  { screen: 'news', label: 'Nowości', icon: Newspaper },
  { screen: 'settings', label: 'Ustawienia', icon: Settings }
]

export function Sidebar({
  screen,
  onNavigate,
  badges,
  onDiscord
}: {
  screen: Screen
  onNavigate(screen: Screen): void
  badges?: Partial<Record<Screen, boolean>>
  /** Opens the server's Discord invite; the button is hidden without one. */
  onDiscord?: () => void
}): React.JSX.Element {
  return (
    <nav className={style.sidebar} aria-label="Nawigacja">
      {items.map(({ screen: target, label, icon: Icon }) => (
        <button
          key={target}
          type="button"
          className={style.item}
          aria-current={screen === target ? 'page' : undefined}
          onClick={() => onNavigate(target)}
        >
          <span className={style.icon}>
            <Icon size={20} strokeWidth={1.75} />
            {badges?.[target] && <span className={style.badge} aria-label="nowe" />}
          </span>
          <span className={style.label}>{label}</span>
        </button>
      ))}
      {onDiscord && (
        <button
          type="button"
          className={`${style.item} ${style.discord}`}
          title="Dołącz do serwera na Discordzie"
          onClick={onDiscord}
        >
          <span className={style.icon}>
            <DiscordLogo size={20} />
          </span>
          <span className={style.label}>Discord</span>
        </button>
      )}
    </nav>
  )
}
