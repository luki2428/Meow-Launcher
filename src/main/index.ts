import { app, BrowserWindow, dialog } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import log from 'electron-log/main'
import { createWindow } from './windows/createWindow'
import { createLauncher } from './services/createLauncher'

const primary = app.requestSingleInstanceLock()
if (!primary) app.quit()

void app
  .whenReady()
  .then(() => {
    if (!primary) return
    log.initialize({ preload: false })
    log.info('Launcher: start', app.getVersion())
    electronApp.setAppUserModelId('pl.meow.launcher')
    const launcher = createLauncher()
    const { updates } = launcher
    const quitIfDone = (): void => {
      if (process.platform !== 'darwin' && BrowserWindow.getAllWindows().length === 0)
        if (!launcher.busy) app.quit()
    }
    // Closing the window while Minecraft runs keeps the launcher alive until the game exits.
    app.on('window-all-closed', quitIfDone)
    launcher.events.on('game', () => {
      updates.installIfIdle()
      if (updates.getState().stage === 'installing') return
      quitIfDone()
    })
    app.on('second-instance', () => {
      const window = BrowserWindow.getAllWindows()[0] ?? createWindow(launcher)
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    })
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
    createWindow(launcher)
    launcher.start()
    void updates.start(app.isPackaged)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(launcher)
    })
    app.on('before-quit', () => launcher.dispose())
  })
  .catch((error: unknown) => {
    log.error('Launcher: startup failed', error instanceof Error ? error.name : 'UnknownError')
    dialog.showErrorBox(
      'Błąd uruchamiania',
      'Nie udało się uruchomić launchera. Sprawdź logi aplikacji.'
    )
    app.exit(1)
  })
