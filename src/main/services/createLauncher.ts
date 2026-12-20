import { join } from 'node:path'
import { app, safeStorage, shell } from 'electron'
import Store from 'electron-store'
import { autoUpdater } from 'electron-updater'
import { z } from 'zod'
import { CommunityService } from './CommunityService'
import { LauncherService } from './LauncherService'
import { SettingsService } from './SettingsService'
import { UpdateService } from './UpdateService'
import { AccountStore } from '../auth/AccountStore'
import { MicrosoftAuthService } from '../auth/MicrosoftAuthService'
import { AuthService } from '../auth/AuthService'
import { InstanceService } from '../minecraft/InstanceService'
import { JavaService } from '../java/JavaService'
import { JavaRuntimeInstaller } from '../java/JavaRuntimeInstaller'
import { MinecraftInstallerService } from '../minecraft/MinecraftInstallerService'
import { GameProcessService } from '../minecraft/GameProcessService'
import { MinecraftLauncherAdapter } from '../minecraft/MinecraftLauncherAdapter'
import { MinecraftService } from '../minecraft/MinecraftService'
import { DeveloperPackService } from './DeveloperPackService'
import { ModpackService } from '../modpack/ModpackService'
import { ModrinthService } from '../modpack/ModrinthService'
import { PackIndexService } from '../modpack/PackIndexService'
import { PackRepoService } from '../modpack/PackRepoService'
import { PackStudioService } from '../modpack/PackStudioService'
import { ReferencePackService } from '../modpack/ReferencePackService'
import { ServerPackService } from '../modpack/ServerPackService'
import { downloadVerified } from '../shared/network'
import { UserModsService } from '../modpack/UserModsService'
import { McpServerService } from '../mcp/McpServerService'
import { McpTokenStore } from '../mcp/McpTokenStore'
import { GameLogService, gameFiles } from '../minecraft/GameLogService'
import { GitHubClient } from '../github/GitHubClient'
import { GitHubTokenStore } from '../github/GitHubTokenStore'
import { createGameControl } from '../mcp/gameTools'
import { INSTRUCTIONS, registerLauncherTools } from '../mcp/launcherTools'
import { PREPARING_STATES } from '../../shared/game'
import { LauncherError } from '../shared/LauncherError'
import { PACK_HOSTS } from './CommunityService'

const DEFAULT_COMMUNITY_URL =
  'https://raw.githubusercontent.com/luki2428/Meow-Launcher/main/launcher-config'

/** Builds the service graph. Call once, after app 'ready' (safeStorage needs it). */
export function createLauncher(): LauncherService {
  const directory = app.getPath('userData')
  // A prerelease build (X.Y.Z-beta.N) was installed on purpose: put it on the beta channel and
  // remember that, unless the user already picked a channel themselves.
  const prerelease = app.getVersion().includes('-')
  const settings = new SettingsService(directory, prerelease ? 'beta' : 'stable')
  if (prerelease) settings.rememberChannel()
  const accounts = new AccountStore(
    settings,
    new Store<{ sessions: Record<string, string> }>({
      cwd: directory,
      name: 'sessions',
      defaults: { sessions: {} }
    }),
    safeStorage
  )
  const clientId =
    process.env.MICROSOFT_CLIENT_ID || import.meta.env.MAIN_VITE_MICROSOFT_CLIENT_ID || ''
  const auth = new AuthService(accounts, new MicrosoftAuthService(accounts, clientId))
  // Files the assistant deletes from the pack go to the system trash, not straight away.
  const developer = new DeveloperPackService(settings, (path) => shell.trashItem(path))
  const instances = new InstanceService(
    () => settings.getSettings().installationDirectory,
    developer
  )
  const community = new CommunityService(
    process.env.LAUNCHER_COMMUNITY_URL ||
      import.meta.env.MAIN_VITE_COMMUNITY_URL ||
      DEFAULT_COMMUNITY_URL
  )
  const processes = new GameProcessService()
  const modpack = new ModpackService(instances, () => settings.getSettings().optionalMods)
  const userMods = new UserModsService(instances)
  const minecraft = new MinecraftService(
    instances,
    auth,
    new JavaService(instances, new JavaRuntimeInstaller()),
    new MinecraftInstallerService(),
    new MinecraftLauncherAdapter(processes, () => settings.getSettings()),
    processes,
    modpack,
    userMods,
    () => settings.getSettings().userModsEnabled,
    // Developer mode uses its local manifest only; never mix in the remote pack.
    { packSource: async () => (developer.enabled ? developer.source() : community.packSource()) }
  )
  const updates = new UpdateService(
    autoUpdater,
    () => minecraft.busy,
    () => settings.getSettings().updateChannel
  )
  const modrinth = new ModrinthService(`MeowLauncher/${app.getVersion()} (pack-studio)`)
  const studio = new PackStudioService(developer, modrinth)
  const references = new ReferencePackService(developer.workspace, developer, modrinth)
  const secrets = new Store<{ mcpToken: string | null; githubToken: string | null }>({
    cwd: directory,
    name: 'developer-secrets',
    defaults: { mcpToken: null, githubToken: null }
  })
  const githubTokens = new GitHubTokenStore(secrets, safeStorage)
  const repo = new PackRepoService({
    developer,
    workspace: developer.workspace,
    studio,
    github: new GitHubClient(() => githubTokens.get(), `MeowLauncher/${app.getVersion()}`),
    tokens: githubTokens
  })
  const serverPack = new ServerPackService({
    developer,
    workspace: developer.workspace,
    modpack,
    modrinth,
    studio,
    gameDirectory: () => instances.game('main'),
    assertNoLinks: (path) => instances.assertNoLinks(path),
    download: async (file, destination) => {
      if (!file.url)
        throw new LauncherError('SERVER_PACK_SOURCE', `Plik ${file.path} nie ma adresu pobierania.`)
      await downloadVerified(
        file.url,
        PACK_HOSTS,
        destination,
        { sha256: file.sha256, sha512: file.sha512 },
        file.size,
        () => {}
      )
    },
    sync: async () => {
      const status = await repo.status()
      if (!status.base) return null
      return {
        repo: status.repo,
        branch: status.branch,
        commit: status.base.commit,
        matches: status.local.added + status.local.modified + status.local.removed === 0
      }
    },
    preparing: () => PREPARING_STATES.includes(minecraft.getState().state),
    launcherVersion: app.getVersion()
  })
  // The tools act only while developer mode is on, and the mode cannot change while the game is
  // busy, so the instance is always the developer one.
  const game = createGameControl(minecraft, () => launcher)
  const logs = new GameLogService({
    gameDirectory: () => instances.game('main'),
    assertNoLinks: (path) => instances.assertNoLinks(path)
  })
  const mcp = new McpServerService({
    version: app.getVersion(),
    tokens: new McpTokenStore(secrets, safeStorage),
    allowed: () => developer.enabled,
    instructions: INSTRUCTIONS,
    register: (server, onCall) =>
      registerLauncherTools(server, onCall, {
        allowed: () => developer.enabled,
        studio,
        workspace: developer.workspace,
        index: new PackIndexService({
          gameDirectory: () => instances.game('main'),
          overrideMods: () => join(developer.workspace.overridesDirectory, 'mods'),
          minecraft: () => developer.read().minecraft,
          neoforge: () => {
            const loader = developer.read().loader
            return loader.type === 'neoforge' ? loader.version : null
          },
          manifestMods: () =>
            developer
              .read()
              .files.filter((file) => /^mods\/[^/]+\.jar$/i.test(file.path))
              .map((file) => file.path.slice('mods/'.length)),
          assertNoLinks: (path) => instances.assertNoLinks(path)
        }),
        references,
        game,
        logs,
        gameFiles: gameFiles({
          gameDirectory: () => instances.game('main'),
          assertNoLinks: (path) => instances.assertNoLinks(path)
        }),
        changes: () => repo.changes(),
        serverPack: () => serverPack.plan(),
        preparing: () => PREPARING_STATES.includes(minecraft.getState().state)
      })
  })
  const launcher = new LauncherService({
    version: app.getVersion(),
    settings,
    auth,
    instances,
    minecraft,
    developer,
    modpack,
    userMods,
    community,
    updates,
    studio,
    repo,
    serverPack,
    mcp,
    microsoftAvailable:
      z.uuid().safeParse(clientId).success &&
      safeStorage.isEncryptionAvailable() &&
      !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  })
  return launcher
}
