import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { PaintApi } from './api'

const on = <T>(channel: string, cb: (payload: T) => void) => {
  const h = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: PaintApi = {
  platform: process.platform,
  version: process.env.PAINTAPP_VERSION ?? '0.1.0',
  openFiles: (filters) => ipcRenderer.invoke('files:open', filters),
  readFile: (path) => ipcRenderer.invoke('files:read', path),
  saveDialog: (opts) => ipcRenderer.invoke('files:save-dialog', opts),
  writeFile: (path, bytes) => ipcRenderer.invoke('files:write', path, bytes),
  writeTempPng: (title, png) => ipcRenderer.invoke('files:write-temp', title, png),
  showItem: (path) => ipcRenderer.invoke('files:show-item', path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  startupFiles: () => ipcRenderer.invoke('files:startup'),
  clipboardReadImage: () => ipcRenderer.invoke('clipboard:read-image'),
  clipboardReadText: () => ipcRenderer.invoke('clipboard:read-text'),
  clipboardWriteImage: (png) => ipcRenderer.invoke('clipboard:write-image', png),
  clipboardWriteText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  recognizeText: (png, engine) => ipcRenderer.invoke('ocr:recognize', png, engine),
  captureSources: (types) => ipcRenderer.invoke('shot:sources', types),
  displays: () => ipcRenderer.invoke('shot:displays'),
  capturePrepare: (opts) => ipcRenderer.invoke('shot:prepare', opts),
  captureRestore: (opts) => ipcRenderer.invoke('shot:restore', opts),
  shotNotify: (info) => ipcRenderer.invoke('shot:notify', info),
  pickRegion: (frames) => ipcRenderer.invoke('shot:pick-region', frames),
  captureRegionNative: () => ipcRenderer.invoke('shot:region-native'),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (doc) => ipcRenderer.invoke('settings:save', doc),
  setTheme: (theme) => ipcRenderer.invoke('app:set-theme', theme),
  setTitle: (title) => ipcRenderer.invoke('app:set-title', title),
  closeReply: (ok) => ipcRenderer.send('app:close-reply', ok),
  setFullScreen: (on) => ipcRenderer.invoke('app:set-fullscreen', on),
  showWindow: () => ipcRenderer.invoke('app:show-window'),
  saveSession: (payload) => ipcRenderer.invoke('session:save', payload),
  loadSession: () => ipcRenderer.invoke('session:load'),
  setMenuState: (state) => ipcRenderer.send('app:menu-state', state),
  getStartup: () => ipcRenderer.invoke('startup:get'),
  setStartup: (patch) => ipcRenderer.invoke('startup:set', patch),
  onStartupChanged: (cb) => on('startup:changed', cb),
  getHotkey: () => ipcRenderer.invoke('hotkey:get'),
  setHotkey: (accelerator) => ipcRenderer.invoke('hotkey:set', accelerator),
  suspendHotkey: (on) => ipcRenderer.invoke('hotkey:suspend', on),
  onMenu: (cb) => on('menu', cb),
  onOpenFiles: (cb) => on('files:open-paths', cb),
  onCloseRequest: (cb) => on('app:close-request', cb),
  onSaveSession: (cb) => on('app:save-session', cb),
  windowVisible: () => ipcRenderer.invoke('app:window-visible'),
  archiveTab: (title, png) => ipcRenderer.invoke('tabs:archive', title, png),
  openArchive: () => ipcRenderer.invoke('tabs:open-archive'),
  onActivateTab: (cb) => on('app:activate-tab', cb),
  sessionSaved: () => ipcRenderer.send('app:session-saved')
}

contextBridge.exposeInMainWorld('api', api)
