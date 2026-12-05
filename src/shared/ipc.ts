export const IPC = {
  getState: 'launcher:get-state',
  state: 'launcher:state',
  loginMicrosoft: 'accounts:login-microsoft',
  cancelLogin: 'accounts:cancel-login',
  addOffline: 'accounts:add-offline',
  selectAccount: 'accounts:select',
  removeAccount: 'accounts:remove',
  skin: 'accounts:skin',
  play: 'game:play',
  cancel: 'game:cancel',
  stop: 'game:stop',
  checkPack: 'pack:check',
  setOptional: 'pack:set-optional',
  updateSettings: 'settings:update',
  chooseDirectory: 'settings:choose-directory',
  openGameDirectory: 'open:game-directory',
  openUserMods: 'open:user-mods',
  openLogs: 'open:logs',
  openDiscord: 'open:discord',
  developerInfo: 'developer:info',
  developerGenerate: 'developer:generate',
  developerSetEnabled: 'developer:set-enabled',
  developerOpenDirectory: 'developer:open-directory',
  mcpStart: 'mcp:start',
  mcpStop: 'mcp:stop',
  mcpCopyConfig: 'mcp:copy-config',
  mcpRotateToken: 'mcp:rotate-token',
  checkUpdates: 'updates:check',
  setUpdateChannel: 'updates:set-channel',
  minimize: 'window:minimize',
  close: 'window:close'
} as const

/** Channels answered with ipcMain.handle (request/response). */
export const INVOKE_CHANNELS = Object.values(IPC).filter(
  (channel) => channel !== IPC.state && channel !== IPC.minimize && channel !== IPC.close
)
