import {
  clipboard,
  dialog,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import log from 'electron-log/main'
import { z } from 'zod'
import { INVOKE_CHANNELS, IPC } from '../../shared/ipc'
import type { LauncherState } from '../../shared/state'
import {
  afterLaunchSchema,
  preferencesSchema,
  updateChannelSchema
} from '../services/GamePreferences'
import { MAX_CHANGELOG_NOTE } from '../modpack/changelog'
import type { LauncherService } from '../services/LauncherService'
import { LauncherError, result } from '../shared/LauncherError'
import { optionalIdSchema, usernameSchema } from '../shared/validation'
import { isRendererUrl } from './isRendererUrl'

const id = z.string().min(1).max(100)
const none = z.tuple([])
const shape = preferencesSchema.shape
// The folder is changed only through chooseDirectory, so the renderer can never name a path.
const preferencesPatch = z
  .object({
    ram: shape.ram.optional(),
    windowWidth: shape.windowWidth.optional(),
    windowHeight: shape.windowHeight.optional(),
    fullscreen: z.boolean().optional(),
    userModsEnabled: z.boolean().optional(),
    afterLaunch: afterLaunchSchema.optional()
  })
  .strict()
const playOptions = z.object({ offlinePack: z.boolean().optional() }).strict()

async function open(path: string, message: string): Promise<void> {
  if (await shell.openPath(path)) throw new LauncherError('OPEN_DIRECTORY_FAILED', message)
}

/**
 * The only bridge between renderer and main. Every channel checks the sender frame and
 * validates its arguments with zod before anything runs.
 */
export function registerIpc(
  window: BrowserWindow,
  rendererUrl: string,
  launcher: LauncherService
): void {
  const trusted = (event: IpcMainInvokeEvent | IpcMainEvent): boolean =>
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    isRendererUrl(event.senderFrame.url, rendererUrl)

  const handle = <T extends unknown[]>(
    channel: string,
    schema: z.ZodType<T>,
    action: (...args: T) => unknown
  ): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Niedozwolony nadawca IPC.')
      return result(() => action(...schema.parse(args)))
    })
  }

  ipcMain.handle(IPC.getState, (event, ...args: unknown[]) => {
    if (!trusted(event)) throw new Error('Niedozwolony nadawca IPC.')
    none.parse(args)
    return launcher.getState()
  })

  // Accounts
  handle(IPC.loginMicrosoft, none, () => launcher.loginMicrosoft())
  handle(IPC.cancelLogin, none, () => launcher.cancelLogin())
  handle(IPC.addOffline, z.tuple([usernameSchema]), (name) => launcher.addOffline(name))
  handle(IPC.selectAccount, z.tuple([id]), (value) => launcher.selectAccount(value))
  handle(IPC.removeAccount, z.tuple([id]), (value) => launcher.removeAccount(value))
  handle(IPC.skin, z.tuple([id]), (value) => launcher.skin(value))

  // Game
  handle(IPC.play, z.tuple([playOptions]), (options) => launcher.play(options))
  handle(IPC.cancel, none, () => launcher.cancel())
  handle(IPC.stop, none, () => launcher.stop())

  // Pack
  handle(IPC.checkPack, none, () => launcher.checkPack())
  handle(IPC.setOptional, z.tuple([optionalIdSchema, z.boolean()]), (group, enabled) =>
    launcher.setOptional(group, enabled)
  )

  // Settings
  handle(IPC.updateSettings, z.tuple([preferencesPatch]), (patch) =>
    launcher.updatePreferences(
      Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
    )
  )
  handle(IPC.chooseDirectory, none, async () => {
    const selection = await dialog.showOpenDialog(window, {
      title: 'Wybierz miejsce instalacji Minecrafta',
      defaultPath: launcher.settings.getSettings().installationDirectory,
      properties: ['openDirectory', 'createDirectory']
    })
    if (selection.canceled || !selection.filePaths[0]) return null
    const path = resolve(selection.filePaths[0])
    launcher.updatePreferences({ installationDirectory: path })
    return path
  })

  // Folders
  handle(IPC.openGameDirectory, none, async () => {
    const path = launcher.gameDirectory()
    await mkdir(path, { recursive: true })
    await open(path, 'Nie udało się otworzyć folderu gry.')
  })
  handle(IPC.openUserMods, none, async () =>
    open(await launcher.userMods.directory(), 'Nie udało się otworzyć folderu własnych modów.')
  )
  handle(IPC.openLogs, none, () =>
    open(dirname(log.transports.file.getFile().path), 'Nie udało się otworzyć folderu logów.')
  )
  // The renderer names nothing: the address is built here from the validated invite code.
  handle(IPC.openDiscord, none, async () => {
    const code = launcher.discordInvite()
    if (!code)
      throw new LauncherError('DISCORD_UNAVAILABLE', 'Zaproszenie na Discorda nie jest ustawione.')
    await shell.openExternal(`https://discord.gg/${code}`)
  })

  // Developer mode
  handle(IPC.developerInfo, none, () => launcher.developer.info())
  handle(IPC.developerGenerate, z.tuple([z.unknown()]), (options) =>
    launcher.generateDeveloperPack(options)
  )
  handle(IPC.developerSetEnabled, z.tuple([z.boolean()]), (enabled) =>
    launcher.setDeveloperMode(enabled)
  )
  handle(IPC.developerOpenDirectory, none, () => {
    launcher.developer.read()
    return open(launcher.developer.directory, 'Nie udało się otworzyć folderu manifestu.')
  })
  handle(IPC.developerWorkspace, none, () => launcher.workspaceInfo())
  handle(IPC.developerPromoteMods, none, () => launcher.promoteOverrideMods())
  handle(IPC.developerOpenOverrides, none, async () => {
    await launcher.developer.workspace.ensure()
    await open(
      launcher.developer.workspace.overridesDirectory,
      'Nie udało się otworzyć folderu overrides.'
    )
  })
  handle(IPC.developerOpenReferences, none, async () => {
    await launcher.developer.workspace.ensure()
    await open(
      launcher.developer.workspace.referencesDirectory,
      'Nie udało się otworzyć folderu paczek wzorcowych.'
    )
  })

  // Pack repository on GitHub. The token arrives once and is never sent back to the renderer.
  handle(IPC.repoStatus, none, () => launcher.repoStatus())
  handle(
    IPC.repoConfigure,
    z.tuple([z.object({ repo: z.string().max(200), branch: z.string().max(100) }).strict()]),
    (input) => launcher.configureRepo(input)
  )
  handle(IPC.repoSetToken, z.tuple([z.string().min(1).max(300)]), (token) =>
    launcher.setGitHubToken(token)
  )
  handle(IPC.repoClearToken, none, () => launcher.clearGitHubToken())
  handle(IPC.repoPull, z.tuple([z.boolean()]), (force) => launcher.pullPack(force))
  handle(IPC.repoPrepare, none, () => launcher.preparePublish())
  handle(
    IPC.repoPublish,
    z.tuple([
      z
        .object({
          version: z.string().max(40),
          head: z.string().regex(/^[a-f0-9]{40}$/),
          local: z.string().regex(/^[a-f0-9]{40}$/),
          title: z.string().max(200).optional(),
          note: z.string().max(MAX_CHANGELOG_NOTE).optional()
        })
        .strict()
    ]),
    (input) => launcher.publishPack(input)
  )
  // Server pack: built from the client pack into developer/exports.
  handle(IPC.serverPackPlan, none, () => launcher.serverPackPlan())
  handle(IPC.serverPackBuild, none, () => launcher.buildServerPack())
  handle(IPC.serverPackOpen, none, async () => {
    const exports = join(launcher.developer.workspace.directory, 'exports')
    launcher.developer.assertLocalPath(exports)
    await mkdir(exports, { recursive: true })
    await open(exports, 'Nie udało się otworzyć folderu z paczkami serwera.')
  })
  handle(
    IPC.repoOpen,
    z.tuple([z.enum(['repo', 'actions', 'commit', 'token'])]),
    async (target) => {
      await shell.openExternal(await launcher.repoUrl(target))
    }
  )

  // AI pack authoring (MCP). Main enforces developer mode; the token goes to the clipboard only.
  handle(IPC.mcpStart, none, () => launcher.startMcp())
  handle(IPC.mcpStop, none, () => launcher.stopMcp())
  handle(IPC.mcpCopyConfig, z.tuple([z.enum(['claude', 'codex'])]), (client) =>
    clipboard.writeText(launcher.mcpClientConfig(client))
  )
  handle(IPC.mcpRotateToken, none, () => launcher.rotateMcpToken())

  handle(IPC.checkUpdates, none, () => launcher.checkUpdates())
  handle(IPC.setUpdateChannel, z.tuple([updateChannelSchema]), (channel) =>
    launcher.setUpdateChannel(channel)
  )

  // Frameless window controls (fire-and-forget).
  const minimize = (event: IpcMainEvent): void => {
    if (trusted(event)) window.minimize()
  }
  const close = (event: IpcMainEvent): void => {
    if (trusted(event)) window.close()
  }
  ipcMain.on(IPC.minimize, minimize)
  ipcMain.on(IPC.close, close)

  const push = (state: LauncherState): void => {
    if (!window.isDestroyed()) window.webContents.send(IPC.state, state)
  }
  launcher.events.on('state', push)

  window.once('closed', () => {
    for (const channel of INVOKE_CHANNELS) ipcMain.removeHandler(channel)
    ipcMain.removeListener(IPC.minimize, minimize)
    ipcMain.removeListener(IPC.close, close)
    launcher.events.off('state', push)
  })
}
