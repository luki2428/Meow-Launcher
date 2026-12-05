import { Cpu, ExternalLink, FolderOpen, Maximize, Monitor, Puzzle, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { IconButton, Pill, Toggle } from '../components/ui'
import { formatBytes, loaderName, plural } from '../lib/format'
import { api, useLauncher } from '../lib/launcher'
import page from './Page.module.scss'
import style from './Pack.module.scss'

const RESOLUTIONS: [number, number][] = [
  [854, 480],
  [1280, 720],
  [1600, 900],
  [1920, 1080],
  [2560, 1440]
]

const BUSY = [
  'preparing',
  'installing-java',
  'installing-minecraft',
  'installing-loader',
  'updating-modpack',
  'launching'
]

export function Pack(): React.JSX.Element {
  const { state, run } = useLauncher()
  const { pack, edition } = state
  const busy = BUSY.includes(state.game.state)
  const info = pack.info

  return (
    <section className={page.page}>
      <header className={page.header}>
        <div>
          <h1 className={page.title}>Paczka {info?.name ?? edition.title}</h1>
          {info && (
            <p className={page.meta}>
              {[
                info.version && `v${info.version}`,
                `Minecraft ${info.minecraft}`,
                info.loader.type !== 'vanilla' &&
                  `${loaderName(info.loader.type)} ${info.loader.version}`,
                info.modCount > 0 &&
                  `${info.modCount} ${plural(info.modCount, 'mod', 'mody', 'modów')}`
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        <div className={page.headerSide}>
          <CheckPill />
          <IconButton
            label="Sprawdź aktualizacje paczki"
            disabled={busy || pack.check.status === 'checking'}
            onClick={() => void run(api().pack.check())}
          >
            <RefreshCw
              size={16}
              className={pack.check.status === 'checking' ? 'spin' : undefined}
            />
          </IconButton>
        </div>
      </header>

      <div className={style.columns}>
        <div>
          <h2 className={page.sectionTitle}>Mody opcjonalne</h2>
          <p className={page.sectionLead}>Zmiany pobiorą się przy następnym kliknięciu GRAJ.</p>
          <div className={style.optional}>
            {pack.optional.length === 0 && (
              <div className={page.empty}>Ta paczka nie ma modów opcjonalnych.</div>
            )}
            {pack.optional.map((group) => (
              <div key={group.id} className={style.mod}>
                <span className={style.modIcon}>
                  <Puzzle size={20} />
                </span>
                <div className={style.modText}>
                  <div className={style.modName}>
                    {group.name}
                    {group.size > 0 && <Pill>+{formatBytes(group.size)}</Pill>}
                  </div>
                  {group.description && <p className={style.modDescription}>{group.description}</p>}
                </div>
                <Toggle
                  label={group.name}
                  checked={group.enabled}
                  disabled={busy}
                  onChange={(enabled) => void run(api().pack.setOptional(group.id, enabled))}
                />
              </div>
            ))}
          </div>
        </div>

        <div className={style.side}>
          <MemoryCard disabled={busy} />
          <GameCard disabled={busy} />
        </div>
      </div>
    </section>
  )
}

function CheckPill(): React.JSX.Element | null {
  const { check } = useLauncher().state.pack
  switch (check.status) {
    case 'current':
      return (
        <Pill tone="success" dot>
          Aktualna · sprawdzono{' '}
          {new Date(check.checkedAt).toLocaleTimeString('pl-PL', {
            hour: '2-digit',
            minute: '2-digit'
          })}
        </Pill>
      )
    case 'update':
      return (
        <Pill tone="accent" dot>
          Dostępna v{check.latest}
        </Pill>
      )
    case 'checking':
      return <Pill dot>Sprawdzanie…</Pill>
    case 'error':
      return (
        <Pill tone="warning" dot>
          Nie sprawdzono
        </Pill>
      )
    case 'not-configured':
      return <Pill dot>Paczka nieskonfigurowana</Pill>
    default:
      return null
  }
}

function MemoryCard({ disabled }: { disabled: boolean }): React.JSX.Element {
  const { state, run } = useLauncher()
  const { memory } = state
  const saved = state.settings.ram
  const [value, setValue] = useState(saved)
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined)
  const unsaved = useRef<number | null>(null)

  // Follow the saved value unless the user is in the middle of dragging.
  useEffect(() => {
    if (!pending.current) setValue(saved)
  }, [saved])
  // Leaving the screen mid-drag still saves the last value.
  useEffect(
    () => () => {
      clearTimeout(pending.current)
      if (unsaved.current !== null) void api().settings.update({ ram: unsaved.current })
    },
    []
  )

  const change = (next: number): void => {
    const clamped = Math.min(
      memory.max,
      Math.max(memory.min, Math.round(next / memory.step) * memory.step)
    )
    setValue(clamped)
    clearTimeout(pending.current)
    unsaved.current = clamped === saved ? null : clamped
    pending.current = setTimeout(() => {
      pending.current = undefined
      const value = unsaved.current
      unsaved.current = null
      if (value !== null) void run(api().settings.update({ ram: value }))
    }, 350)
  }

  const auto = Math.min(
    memory.max,
    Math.max(
      memory.min,
      Math.min(8192, Math.max(4096, Math.round(memory.totalMb / 4 / 1024) * 1024))
    )
  )
  const presets = [4096, 6144, 8192].filter((mb) => mb >= memory.min && mb <= memory.max)
  const percent = ((value - memory.min) / Math.max(1, memory.max - memory.min)) * 100

  return (
    <div className={page.card}>
      <div className={style.cardHead}>
        <Cpu size={18} />
        <span className={style.cardTitle}>Pamięć dla Minecrafta</span>
        <span className={`mono ${style.ramValue}`}>{formatGb(value)}</span>
      </div>
      <input
        type="range"
        className={style.slider}
        min={memory.min}
        max={memory.max}
        step={memory.step}
        value={value}
        disabled={disabled}
        aria-label="Pamięć dla Minecrafta"
        aria-valuetext={formatGb(value)}
        style={{ ['--percent' as string]: `${percent}%` }}
        onChange={(event) => change(Number(event.target.value))}
      />
      <div className={`mono ${style.scale}`}>
        <span>{formatGb(memory.min)}</span>
        <span>
          {formatGb(memory.max)} (masz {formatGb(memory.totalMb)})
        </span>
      </div>
      <div className={style.presets}>
        {presets.map((mb) => (
          <button
            key={mb}
            type="button"
            disabled={disabled}
            aria-pressed={value === mb}
            onClick={() => change(mb)}
          >
            {formatGb(mb)}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value === auto && !presets.includes(auto)}
          title={`Ćwierć pamięci komputera: ${formatGb(auto)}`}
          onClick={() => change(auto)}
        >
          Auto
        </button>
      </div>
    </div>
  )
}

function GameCard({ disabled }: { disabled: boolean }): React.JSX.Element {
  const { state, run } = useLauncher()
  const { settings, pack } = state
  const current = `${settings.windowWidth}x${settings.windowHeight}`
  const options = RESOLUTIONS.some(([w, h]) => `${w}x${h}` === current)
    ? RESOLUTIONS
    : [...RESOLUTIONS, [settings.windowWidth, settings.windowHeight] as [number, number]]

  return (
    <div className={`${page.card} ${style.game}`}>
      <div className={style.setting}>
        <Monitor size={18} />
        <label className={style.settingText} htmlFor="resolution">
          Rozdzielczość okna
        </label>
        <select
          id="resolution"
          className={style.select}
          value={current}
          disabled={disabled || settings.fullscreen}
          onChange={(event) => {
            const [windowWidth, windowHeight] = event.target.value.split('x').map(Number)
            void run(api().settings.update({ windowWidth, windowHeight }))
          }}
        >
          {options.map(([w, h]) => (
            <option key={`${w}x${h}`} value={`${w}x${h}`}>
              {w} × {h}
            </option>
          ))}
        </select>
      </div>
      <div className={style.setting}>
        <Maximize size={18} />
        <span className={style.settingText}>Pełny ekran</span>
        <Toggle
          label="Pełny ekran"
          checked={settings.fullscreen}
          disabled={disabled}
          onChange={(fullscreen) => void run(api().settings.update({ fullscreen }))}
        />
      </div>
      <div className={style.separator} />
      <div className={style.setting}>
        <Puzzle size={18} />
        <span className={style.settingText}>
          Własne mody
          <span className={style.settingDetail}>
            {pack.userMods} {plural(pack.userMods, 'plik', 'pliki', 'plików')} w user-mods,
            nietykane przez paczkę ·{' '}
            <button
              type="button"
              className={style.link}
              onClick={() => void run(api().open.userMods())}
            >
              otwórz
            </button>
          </span>
        </span>
        <Toggle
          label="Własne mody"
          checked={settings.userModsEnabled}
          disabled={disabled}
          onChange={(userModsEnabled) => void run(api().settings.update({ userModsEnabled }))}
        />
      </div>
      <button
        type="button"
        className={style.setting}
        onClick={() => void run(api().open.gameDirectory())}
      >
        <FolderOpen size={18} />
        <span className={style.settingText}>
          Otwórz folder gry
          <span className={style.settingDetail}>screenshots, saves, logi</span>
        </span>
        <ExternalLink size={16} className={style.trailing} />
      </button>
    </div>
  )
}

function formatGb(mb: number): string {
  const gb = mb / 1024
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1).replace('.', ',')} GB`
}
