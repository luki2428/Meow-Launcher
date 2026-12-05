import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { SettingsService } from '../src/main/services/SettingsService'
import { InstanceService } from '../src/main/minecraft/InstanceService'
import type { GamePreferences } from '../src/shared/types'

function fixture(t: { after: (callback: () => void) => void }): string {
  const path = mkdtempSync(join(tmpdir(), 'meow-settings-'))
  t.after(() => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep))
    rmSync(path, { recursive: true, force: true })
  })
  return path
}
function preferences(service: SettingsService): GamePreferences {
  const { ram, installationDirectory, windowWidth, windowHeight, fullscreen } =
    service.getSettings()
  return { ram, installationDirectory, windowWidth, windowHeight, fullscreen }
}
test('migrates existing settings without moving the installation or losing accounts', (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  service.saveOfflineAccount('Steve', undefined)
  const { ram, accounts, selectedAccount } = service.getSettings()
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ ram, accounts, selectedAccount }))
  const migrated = new SettingsService(root)
  assert.equal(migrated.warning, null)
  assert.equal(migrated.getSettings().selectedAccount, selectedAccount)
  assert.equal(migrated.getSettings().installationDirectory, root)
  assert.equal(migrated.getSettings().windowWidth, 1280)
})
test('switches installation and runtime roots, preserves old saves and persists preferences', async (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  const instances = new InstanceService(() => service.getSettings().installationDirectory)
  await instances.load('main')
  const oldGame = instances.game('main')
  mkdirSync(join(oldGame, 'saves'))
  writeFileSync(join(oldGame, 'saves', 'world.dat'), 'keep me')
  const next = join(root, 'new installation')
  mkdirSync(next)
  assert.equal(
    service.savePreferences({
      ...preferences(service),
      installationDirectory: next,
      windowWidth: 1920,
      windowHeight: 1080,
      fullscreen: true
    }).ok,
    true
  )
  await instances.load('main')
  assert.equal(instances.game('main'), join(next, 'instances', 'main', 'game'))
  assert.equal(readFileSync(join(oldGame, 'saves', 'world.dat'), 'utf8'), 'keep me')
  assert.deepEqual(new SettingsService(root).getSettings(), service.getSettings())
})
test('rejects malformed preferences and unavailable directories without partial saves', (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  const before = service.getSettings()
  for (const patch of [
    { installationDirectory: '../escape' },
    { installationDirectory: join(root, 'missing') },
    { windowWidth: 0 },
    { windowHeight: 9000 },
    { fullscreen: 'yes' },
    { ram: 123 },
    { accounts: [] },
    { windowWidth: 854.5 }
  ]) {
    assert.equal(service.savePreferences({ ...preferences(service), ...patch }).ok, false)
    assert.deepEqual(service.getSettings(), before)
  }
})

test('one damaged field falls back alone; accounts, folder and other fields survive', (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  service.saveOfflineAccount('Steve', undefined)
  service.saveOfflineAccount('Alex', undefined)
  const saved = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  writeFileSync(
    join(root, 'settings.json'),
    JSON.stringify({
      ...saved,
      windowWidth: 'huge',
      afterLaunch: 'explode',
      updateChannel: 'nightly',
      optionalMods: { shaders: true, 'Bad Id': true },
      accounts: [...saved.accounts, { type: 'offline', username: 'x', uuid: 'nope' }]
    })
  )
  const reloaded = new SettingsService(root)
  const settings = reloaded.getSettings()
  assert.ok(reloaded.warning?.includes('domyślne'))
  assert.equal(settings.windowWidth, 1280)
  assert.equal(settings.afterLaunch, 'minimize')
  assert.equal(settings.updateChannel, 'stable')
  assert.deepEqual(settings.optionalMods, {})
  assert.deepEqual(
    settings.accounts.map((account) => account.username),
    ['Steve', 'Alex']
  )
  assert.equal(settings.selectedAccount, saved.selectedAccount)
  assert.equal(settings.windowHeight, saved.windowHeight)
  assert.equal(settings.installationDirectory, root)
})

test('unreadable settings keep defaults and warn; removing the selected account selects another', (t) => {
  const root = fixture(t)
  writeFileSync(join(root, 'settings.json'), '{ not json')
  const broken = new SettingsService(root)
  assert.ok(broken.warning)
  assert.deepEqual(broken.getSettings().accounts, [])

  const service = new SettingsService(fixture(t))
  service.saveOfflineAccount('Steve', undefined)
  service.saveOfflineAccount('Alex', undefined)
  const alex = service.getSettings().selectedAccount
  const steve = service.getSettings().accounts.find((account) => account.username === 'Steve')
  assert.ok(service.removeAccount(alex).ok)
  assert.equal(service.getSettings().selectedAccount, steve?.uuid)
  assert.ok(service.removeAccount(steve?.uuid).ok)
  assert.equal(service.getSettings().selectedAccount, null)
})

test('optional mod choices and after-launch behaviour are validated and persisted', (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  assert.equal(service.setOptionalMod('shaders', true).ok, true)
  assert.equal(service.setOptionalMod('../x', true).ok, false)
  assert.equal(service.setOptionalMod('minimap', 'yes').ok, false)
  assert.equal(service.savePreferences({ ...preferences(service), afterLaunch: 'hide' }).ok, true)
  assert.equal(service.savePreferences({ ...preferences(service), afterLaunch: 'x' }).ok, false)
  const reloaded = new SettingsService(root).getSettings()
  assert.deepEqual(reloaded.optionalMods, { shaders: true })
  assert.equal(reloaded.afterLaunch, 'hide')
})

test('update channel defaults to stable, accepts only stable or beta and survives a restart', (t) => {
  const root = fixture(t)
  const service = new SettingsService(root)
  assert.equal(service.getSettings().updateChannel, 'stable')
  assert.equal(service.setUpdateChannel('nightly').ok, false)
  assert.equal(service.setUpdateChannel('beta').ok, true)
  assert.equal(new SettingsService(root).getSettings().updateChannel, 'beta')
  assert.equal(service.setUpdateChannel('stable').ok, true)
  assert.equal(new SettingsService(root).getSettings().updateChannel, 'stable')
})

test('the channel follows the installed build until the user picks one', (t) => {
  const root = fixture(t)
  const stable = new SettingsService(root)
  stable.saveOfflineAccount('Steve', undefined)
  // Installing a beta over a stable install moves it to beta; other settings stay.
  const beta = new SettingsService(root, 'beta')
  assert.equal(beta.getSettings().updateChannel, 'beta')
  assert.equal(beta.getSettings().accounts.length, 1)
  assert.equal(beta.setUpdateChannel('stable').ok, true)
  // The explicit choice wins over the default of the installed build.
  assert.equal(new SettingsService(root, 'beta').getSettings().updateChannel, 'stable')
  new SettingsService(root, 'beta').rememberChannel()
  assert.equal(new SettingsService(root).getSettings().updateChannel, 'stable')
})

test('a started beta remembers its channel, so the next stable update keeps the tester on beta', (t) => {
  const root = fixture(t)
  new SettingsService(root, 'beta').rememberChannel()
  // After updating to a stable build the default would be stable; the saved beta wins.
  assert.equal(new SettingsService(root).getSettings().updateChannel, 'beta')

  // An unreadable settings file is never overwritten just by starting the launcher.
  const broken = fixture(t)
  writeFileSync(join(broken, 'settings.json'), '{ not json')
  new SettingsService(broken, 'beta').rememberChannel()
  assert.equal(readFileSync(join(broken, 'settings.json'), 'utf8'), '{ not json')
})
