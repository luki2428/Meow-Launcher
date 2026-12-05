import { app, dialog } from 'electron'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const directory = resolve('.smoke/built-main')
rmSync(directory, { recursive: true, force: true })
mkdirSync(directory, { recursive: true })
app.setPath('userData', directory)
let finished = false
const finish = (error?: unknown): void => {
  if (finished) return
  finished = true
  writeFileSync(
    resolve('.smoke/built-main-report.json'),
    JSON.stringify({
      ok: error === undefined,
      error:
        error instanceof Error ? error.message : error === undefined ? undefined : String(error)
    })
  )
  app.exit(error === undefined ? 0 : 1)
}
process.on('unhandledRejection', finish)
process.on('uncaughtException', finish)
dialog.showErrorBox = (_title, message): void => finish(new Error(message))
setTimeout(() => finish(new Error('Built Main did not become ready within 30 seconds')), 30_000)
const waitFor = (selector: string): string => `(async () => {
  for (let i = 0; i < 100 && !document.querySelector(${JSON.stringify(selector)}); i++)
    await new Promise((r) => setTimeout(r, 50))
  return !!document.querySelector(${JSON.stringify(selector)})
})()`

app.on('browser-window-created', (_event, window) => {
  window.show = (): void => {}
  const errors: string[] = []
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message)
  })
  window.webContents.once('did-finish-load', () => {
    void (async () => {
      const page = window.webContents
      // First run: no account, so the real state must render the login screen.
      assert.equal(await page.executeJavaScript(waitFor('#nick')), true)
      const initial = await page.executeJavaScript('window.launcher.getState()')
      assert.equal(initial.version, app.getVersion())
      assert.equal(initial.game.state, 'idle')
      assert.equal(initial.settings.accounts.length, 0)
      assert.equal(await page.executeJavaScript('typeof window.require'), 'undefined')

      // Then the whole shell (sidebar, home, dock) driven by real main-process state.
      const added = await page.executeJavaScript("window.launcher.accounts.addOffline('SmokeMain')")
      assert.equal(added.ok, true)
      assert.equal(await page.executeJavaScript(waitFor('nav[aria-label="Nawigacja"]')), true)
      assert.equal(await page.executeJavaScript(waitFor('[data-kind]')), true)
      const kind = await page.executeJavaScript(
        "document.querySelector('[data-kind]').getAttribute('data-kind')"
      )
      assert.ok(['ready', 'checking', 'offline'].includes(kind), `dock: ${kind}`)
      assert.deepEqual(errors, [])
      finish()
    })().catch(finish)
  })
})
createRequire(__filename)(resolve('out/main/index.js'))
