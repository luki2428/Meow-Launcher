// Polish formatting helpers. Pure functions: also used by unit tests.

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = value >= 100 || unit === 0 ? 0 : 1
  return `${value.toFixed(digits).replace('.', ',')} ${units[unit]}`
}

/** "84 / 148 MB" — both sides in the unit of the total. */
export function formatBytePair(done: number, total: number): string {
  const units: [string, number][] = [
    ['GB', 1024 ** 3],
    ['MB', 1024 ** 2],
    ['KB', 1024]
  ]
  const [unit, size] = units.find(([, size]) => total >= size) ?? ['B', 1]
  const show = (value: number): string =>
    size === 1 || value / size >= 100
      ? String(Math.round(value / size))
      : (value / size).toFixed(value / size >= 10 ? 0 : 1).replace('.', ',')
  return `${show(done)} / ${show(total)} ${unit}`
}

export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

/** "~10 s", "~3 min" — rough on purpose. */
export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ''
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))} s`
  if (seconds < 3600) return `~${Math.round(seconds / 60)} min`
  return `~${Math.round(seconds / 3600)} h`
}

/** "0:42:13" session clock. */
export function formatClock(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** "przed chwilą", "12 s temu", "5 min temu", "2 h temu". */
export function formatAgo(timestamp: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 5) return 'przed chwilą'
  if (seconds < 60) return `${seconds} s temu`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min temu`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h temu`
  return `${Math.floor(seconds / 86_400)} d temu`
}

/** "dziś", "wczoraj", "3 dni temu" or "12.09.2026" for YYYY-MM-DD entry dates. */
export function formatDay(date: string, now: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const then = new Date(year, month - 1, day).getTime()
  const today = new Date(now)
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const days = Math.round((midnight - then) / 86_400_000)
  if (days <= 0) return 'dziś'
  if (days === 1) return 'wczoraj'
  if (days < 7) return `${days} dni temu`
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`
}

/** Polish plural: 1 plik, 2 pliki, 5 plików. */
export function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one
  const lastTwo = count % 100
  const last = count % 10
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return few
  return many
}

export function loaderName(type: string): string {
  return (
    { vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge' }[type] ?? type
  )
}
