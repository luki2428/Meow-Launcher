import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { LauncherAPI } from '../shared/api'
import { IPC } from '../shared/ipc'
import type { LauncherState } from '../shared/state'

// Fixed, narrow API: no generic invoke, no channel names or ipcRenderer reach the page.
const launcher: LauncherAPI = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  onState: (callback) => {
    const listener = (_event: IpcRendererEvent, state: LauncherState): void => callback(state)
    ipcRenderer.on(IPC.state, listener)
    return () => {
      ipcRenderer.removeListener(IPC.state, listener)
    }
  },
  accounts: {
    loginMicrosoft: () => ipcRenderer.invoke(IPC.loginMicrosoft),
    cancelLogin: () => ipcRenderer.invoke(IPC.cancelLogin),
    addOffline: (username) => ipcRenderer.invoke(IPC.addOffline, username),
    select: (id) => ipcRenderer.invoke(IPC.selectAccount, id),
    remove: (id) => ipcRenderer.invoke(IPC.removeAccount, id),
    skin: (id) => ipcRenderer.invoke(IPC.skin, id)
  },
  game: {
    play: (options) =>
      ipcRenderer.invoke(IPC.play, options?.offlinePack === true ? { offlinePack: true } : {}),
    cancel: () => ipcRenderer.invoke(IPC.cancel),
    stop: () => ipcRenderer.invoke(IPC.stop)
  },
  pack: {
    check: () => ipcRenderer.invoke(IPC.checkPack),
    setOptional: (id, enabled) => ipcRenderer.invoke(IPC.setOptional, id, enabled)
  },
  settings: {
    update: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
    chooseDirectory: () => ipcRenderer.invoke(IPC.chooseDirectory)
  },
  open: {
    gameDirectory: () => ipcRenderer.invoke(IPC.openGameDirectory),
    userMods: () => ipcRenderer.invoke(IPC.openUserMods),
    logs: () => ipcRenderer.invoke(IPC.openLogs),
    discord: () => ipcRenderer.invoke(IPC.openDiscord)
  },
  developer: {
    info: () => ipcRenderer.invoke(IPC.developerInfo),
    generate: (options) => ipcRenderer.invoke(IPC.developerGenerate, options),
    setEnabled: (enabled) => ipcRenderer.invoke(IPC.developerSetEnabled, enabled),
    openDirectory: () => ipcRenderer.invoke(IPC.developerOpenDirectory)
  },
  mcp: {
    start: () => ipcRenderer.invoke(IPC.mcpStart),
    stop: () => ipcRenderer.invoke(IPC.mcpStop),
    copyConfig: (client) => ipcRenderer.invoke(IPC.mcpCopyConfig, client),
    rotateToken: () => ipcRenderer.invoke(IPC.mcpRotateToken)
  },
  updates: {
    check: () => ipcRenderer.invoke(IPC.checkUpdates),
    setChannel: (channel) => ipcRenderer.invoke(IPC.setUpdateChannel, channel)
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.minimize),
    close: () => ipcRenderer.send(IPC.close)
  }
}

contextBridge.exposeInMainWorld('launcher', launcher)
