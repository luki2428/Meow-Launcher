import { app, safeStorage } from 'electron'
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
import { UserModsService } from '../modpack/UserModsService'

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
  const developer = new DeveloperPackService(settings)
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
    { packSource: async () => (developer.enabled ? null : community.packSource()) }
  )
  const updates = new UpdateService(
    autoUpdater,
    () => minecraft.busy,
    () => settings.getSettings().updateChannel
  )
  return new LauncherService({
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
    microsoftAvailable:
      z.uuid().safeParse(clientId).success &&
      safeStorage.isEncryptionAvailable() &&
      !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  })
}
