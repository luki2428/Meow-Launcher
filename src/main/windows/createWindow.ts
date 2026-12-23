import { BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { is } from '@electron-toolkit/utils'
import regularIcon from '../../../resources/icon.png?asset'
import christmasIcon from '../../../resources/icon-christmas.png?asset'
import type { GameSnapshot } from '../../shared/game'
import { isChristmas } from '../../shared/season'
import { registerIpc } from '../ipc/registerIpc'
import type { LauncherService } from '../services/LauncherService'

export function createWindow(launcher: LauncherService): BrowserWindow {
  const icon = isChristmas() ? christmasIcon : regularIcon
  const window = new BrowserWindow({
    width: 1120,
    height: 700,
    minWidth: 1024,
    minHeight: 640,
    title: 'Meow Launcher',
    backgroundColor: '#0e0c13',
    // The renderer draws its own title bar (drag region, minimise, close).
    frame: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  const rendererUrl =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? new URL(process.env['ELECTRON_RENDERER_URL']).href
      : pathToFileURL(join(__dirname, '../renderer/index.html')).href

  registerIpc(window, rendererUrl, launcher)
  window.on('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  window.webContents.session.setPermissionCheckHandler(() => false)

  // "After launching": get out of the way while Minecraft runs, come back when it ends.
  // A hidden window always has a tray icon, so it can be brought back without the game ending.
  let movedAside = false
  let tray: Tray | undefined
  const restore = (): void => {
    tray?.destroy()
    tray = undefined
    if (window.isDestroyed()) return
    if (!window.isVisible()) window.show()
    if (window.isMinimized()) window.restore()
    window.focus()
  }
  const hideToTray = (): void => {
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
    tray.setToolTip('Meow Launcher - Minecraft działa')
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Pokaż Meow Launcher', click: restore }]))
    tray.on('click', restore)
    window.hide()
  }
  const onGame = (game: GameSnapshot): void => {
    if (window.isDestroyed()) return
    if (game.state === 'running' && !movedAside) {
      const mode = launcher.settings.getSettings().afterLaunch
      if (mode === 'keep') return
      movedAside = true
      if (mode === 'hide') hideToTray()
      else window.minimize()
    } else if (movedAside && game.state !== 'running') {
      movedAside = false
      restore()
    }
  }
  launcher.events.on('game', onGame)
  window.once('closed', () => {
    launcher.events.off('game', onGame)
    tray?.destroy()
  })

  void window.loadURL(rendererUrl)
  return window
}
