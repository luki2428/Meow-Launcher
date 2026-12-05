// Real Electron: safeStorage, the sandboxed preload and every guard on the IPC bridge.
// Build first (electron-vite build), then:
//   npx esbuild tests/electron-smoke.ts --bundle --platform=node --packages=external --outfile=out/tests/electron-smoke.cjs
//   npx electron out/tests/electron-smoke.cjs
import { app, BrowserWindow, dialog, safeStorage } from 'electron'
import Store from 'electron-store'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { AccountStore } from '../src/main/auth/AccountStore'
import { registerIpc } from '../src/main/ipc/registerIpc'
import { SettingsService } from '../src/main/services/SettingsService'
import { createLauncher } from '../src/main/services/createLauncher'

const directory = resolve('.smoke/electron')
rmSync(directory, { recursive: true, force: true })
mkdirSync(directory, { recursive: true })
app.setPath('userData', directory)

const finish = (error?: unknown): void => {
  writeFileSync(
    resolve('.smoke/electron-report.json'),
    JSON.stringify({ ok: !error, error: error instanceof Error ? error.stack : error })
  )
  if (error) console.error(error)
  app.exit(error ? 1 : 0)
}
setTimeout(() => finish(new Error('Timeout')), 30_000)

void app
  .whenReady()
  .then(async () => {
    // Sessions are encrypted at rest and never stored in plain text.
    const blobs = new Store<{ sessions: Record<string, string> }>({
      cwd: directory,
      name: 'smoke-secrets',
      defaults: { sessions: {} }
    })
    const accounts = new AccountStore(new SettingsService(directory), blobs, safeStorage)
    accounts.writeSession('smoke', 'fake-test-refresh-token')
    assert.ok(!readFileSync(blobs.path, 'utf8').includes('fake-test-refresh-token'))
    assert.equal(accounts.readSession('smoke'), 'fake-test-refresh-token')

    // Not started on purpose: no network, only the bridge.
    const launcher = createLauncher()
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: resolve('out/preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    const url = pathToFileURL(resolve('out/renderer/index.html')).href
    // The folder comes only from the system dialog: first a choice, then a cancel.
    const target = resolve(directory, 'Gry', 'Meow')
    mkdirSync(target, { recursive: true })
    const answers = [
      { canceled: false, filePaths: [target] },
      { canceled: true, filePaths: [] }
    ]
    dialog.showOpenDialog = (async () => answers.shift()) as unknown as typeof dialog.showOpenDialog
    registerIpc(window, url, launcher)
    await window.loadURL(url)
    const result = await window.webContents.executeJavaScript(`(async () => {
      const api = window.launcher;
      const initial = await api.getState();
      const added = await api.accounts.addOffline('SmokeIPC');
      const afterAdd = await api.getState();
      const badNick = await api.accounts.addOffline('../evil');
      const badRam = await api.settings.update({ ram: 'dużo' });
      const badKey = await api.settings.update({ installationDirectory: 'C:/Windows' });
      const removed = added.ok ? await api.accounts.remove(added.data.id) : null;
      const afterRemove = await api.getState();
      // The preload forwards only { offlinePack }; with no account the launch must refuse to start.
      const badPlay = await api.game.play({ javaPath: 'evil.exe' });
      const beta = await api.updates.setChannel('beta');
      const badChannel = await api.updates.setChannel('nightly');
      const afterChannel = await api.getState();
      const chosen = await api.settings.chooseDirectory();
      const afterChoose = await api.getState();
      const cancelled = await api.settings.chooseDirectory();
      const afterCancel = await api.getState();
      // The MCP server needs developer mode, enforced in main; unknown clients are rejected.
      const mcpStart = await api.mcp.start();
      const mcpBadClient = await api.mcp.copyConfig('evil');
      const mcpCopy = await api.mcp.copyConfig('claude');
      return {
        initial, added, afterAdd, badNick, badRam, badKey, badPlay, removed, afterRemove,
        beta, badChannel, afterChannel, chosen, afterChoose, cancelled, afterCancel,
        mcpStart, mcpBadClient, mcpCopy,
        nodeVisible: typeof window.require,
        processVisible: typeof window.process,
        apiFrozen: Object.isFrozen(api) || !Object.getOwnPropertyDescriptor(window, 'launcher').writable
      };
    })()`)

    assert.equal(result.initial.game.state, 'idle')
    assert.equal(result.initial.settings.accounts.length, 0)
    assert.equal(result.added.ok, true)
    assert.equal(result.afterAdd.settings.accounts.length, 1)
    assert.equal(result.afterAdd.settings.selectedAccount, result.added.data.uuid)
    assert.equal(result.badNick.ok, false)
    assert.equal(result.badRam.ok, false)
    assert.equal(result.badKey.ok, false)
    assert.equal(result.badPlay.ok, false)
    assert.equal(result.removed.ok, true)
    assert.equal(result.afterRemove.settings.accounts.length, 0)
    assert.equal(result.beta.ok, true, JSON.stringify(result.beta))
    assert.equal(result.badChannel.ok, false)
    assert.equal(result.afterChannel.settings.updateChannel, 'beta')
    assert.equal(result.chosen.ok, true, JSON.stringify(result.chosen))
    assert.equal(result.chosen.data, target)
    assert.equal(result.afterChoose.settings.installationDirectory, target)
    assert.equal(result.cancelled.ok, true)
    assert.equal(result.cancelled.data, null)
    assert.equal(result.afterCancel.settings.installationDirectory, target)
    assert.equal(result.initial.mcp.running, false)
    assert.equal(result.mcpStart.ok, false)
    assert.equal(result.mcpStart.error.code, 'MCP_DEVELOPER_ONLY')
    assert.equal(result.mcpBadClient.ok, false)
    assert.equal(result.mcpCopy.ok, false)
    assert.equal(result.nodeVisible, 'undefined')
    assert.equal(result.processVisible, 'undefined')
    assert.ok(result.apiFrozen)
    assert.ok(!JSON.stringify(result).includes('fake-test-refresh-token'))
    console.log(
      'PASS: safeStorage, sandboxed preload, account, folder, update-channel and MCP IPC, zod rejects bad payloads, play and MCP refused outside their modes.'
    )
    launcher.dispose()
    window.destroy()
    finish()
  })
  .catch(finish)
