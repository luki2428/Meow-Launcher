// Renders the built UI in real Electron for every mock scenario, saves screenshots to .smoke/ui
// and fails on console errors (CSP violations, React errors, missing assets).
// Usage: npm run test:ui [-- name ...]
import { app, BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

interface Shot {
  name: string
  scenario: string
  /** Sidebar label to click before the screenshot. */
  nav?: string
  /** CSS selector to click before the screenshot. */
  click?: string
  /** Keyboard shortcut dispatched to the window first, e.g. Ctrl+Shift+M for the developer tools. */
  keydown?: { code: string; ctrlKey?: boolean; shiftKey?: boolean }
}

const SHOTS: Shot[] = [
  { name: 'login', scenario: 'login' },
  { name: 'home', scenario: 'ready' },
  { name: 'update', scenario: 'update' },
  { name: 'downloading', scenario: 'downloading' },
  { name: 'running', scenario: 'running' },
  { name: 'offline', scenario: 'offline' },
  { name: 'server-offline', scenario: 'server-offline' },
  { name: 'error', scenario: 'error' },
  { name: 'empty', scenario: 'empty' },
  { name: 'switcher', scenario: 'ready', click: 'button[aria-haspopup="menu"]' },
  { name: 'pack', scenario: 'ready', nav: 'Paczka' },
  { name: 'news', scenario: 'ready', nav: 'Nowości' },
  { name: 'settings', scenario: 'ready', nav: 'Ustawienia' },
  {
    name: 'settings-accounts',
    scenario: 'ready',
    nav: 'Ustawienia',
    click: 'button[data-section="accounts"]'
  },
  {
    name: 'settings-updates',
    scenario: 'ready',
    nav: 'Ustawienia',
    click: 'button[data-section="updates"]'
  },
  {
    name: 'settings-developer',
    scenario: 'ready',
    keydown: { code: 'KeyM', ctrlKey: true, shiftKey: true }
  },
  {
    name: 'settings-publish',
    scenario: 'ready',
    keydown: { code: 'KeyM', ctrlKey: true, shiftKey: true },
    click: 'button[data-section="publish"]'
  },
  {
    name: 'settings-mcp',
    scenario: 'ready',
    keydown: { code: 'KeyM', ctrlKey: true, shiftKey: true },
    click: 'button[data-section="mcp"]'
  },
  { name: 'stop-confirm', scenario: 'running', click: 'button[data-tone="danger"]' }
]

const output = resolve('.smoke/ui')
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-') && !arg.endsWith('.cjs'))

async function capture(shot: Shot): Promise<string[]> {
  const errors: string[] = []
  const window = new BrowserWindow({
    width: 1120,
    height: 700,
    useContentSize: true,
    frame: false,
    show: false,
    backgroundColor: '#0e0c13',
    webPreferences: {
      preload: resolve('out/tests/ui-mock-preload.js'),
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
      // In-memory session per shot, so localStorage (e.g. the Ctrl+Shift+M toggle) never leaks.
      partition: `shot-${shot.name}`,
      // A hidden window is throttled and may hand capturePage a stale frame.
      backgroundThrottling: false
    }
  })
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message)
  })
  try {
    await window.loadFile(resolve('out/renderer/index.html'), {
      search: `scenario=${shot.scenario}`
    })
    // A hidden page gets no animation frames, so transitions would freeze at their start.
    await window.webContents.insertCSS(
      '*, *::before, *::after { transition: none !important; animation: none !important; }'
    )
    // Wait for React to render, then for any font the new content needs.
    const settle = `(async () => {
      for (let i = 0; i < 50 && !document.querySelector('#root main, #root section'); i++)
        await new Promise((r) => setTimeout(r, 50))
      await new Promise((r) => requestAnimationFrame(r))
      await document.fonts.ready
      await new Promise((r) => setTimeout(r, 250))
    })()`
    await window.webContents.executeJavaScript(settle)
    if (shot.keydown) {
      await window.webContents.executeJavaScript(
        `window.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify(shot.keydown)}))`
      )
      await window.webContents.executeJavaScript(settle)
    }
    if (shot.nav)
      await window.webContents.executeJavaScript(
        `[...document.querySelectorAll('nav button')].find((b) => b.textContent.includes(${JSON.stringify(shot.nav)}))?.click()`
      )
    if (shot.click) {
      const clicked = await window.webContents.executeJavaScript(
        `(() => { const el = document.querySelector(${JSON.stringify(shot.click)}); el?.click(); return Boolean(el) })()`
      )
      if (!clicked) errors.push(`Brak elementu do kliknięcia: ${shot.click}`)
    }
    if (shot.nav || shot.click) await window.webContents.executeJavaScript(settle)
    const rendered = await window.webContents.executeJavaScript(
      `document.getElementById('root').childElementCount`
    )
    if (!rendered) errors.push('Nic się nie wyrenderowało.')
    window.webContents.invalidate()
    await window.webContents.executeJavaScript(settle)
    const image = await window.webContents.capturePage()
    writeFileSync(resolve(output, `${shot.name}.png`), image.toPNG())
  } finally {
    window.destroy()
  }
  return errors
}

// One window per shot; do not quit when the previous one is destroyed.
app.on('window-all-closed', () => undefined)

void app.whenReady().then(async () => {
  mkdirSync(output, { recursive: true })
  let failed = false
  for (const shot of SHOTS.filter((s) => wanted.length === 0 || wanted.includes(s.name))) {
    const errors = await capture(shot).catch((error: Error) => [error.message])
    if (errors.length) {
      failed = true
      console.error(`FAIL ${shot.name}:\n  ${errors.join('\n  ')}`)
    } else console.log(`ok   ${shot.name}`)
  }
  console.log(`Zrzuty: ${output}`)
  app.exit(failed ? 1 : 0)
})
