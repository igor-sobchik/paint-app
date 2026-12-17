// The bridge between the window and the main process (window.api), typed for both sides.

export interface OpenedFile {
  path: string
  name: string
  bytes: Uint8Array
}

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface CaptureSource {
  id: string
  name: string
  /** For screens: the display id (matches DisplayInfo.id). */
  displayId: string
  thumbnail: string
  appIcon: string | null
}

export interface DisplayInfo {
  id: string
  bounds: { x: number; y: number; width: number; height: number }
  scaleFactor: number
  primary: boolean
}

export interface RegionPick {
  displayId: string
  /** In the display's DIP coordinates, relative to the display's top-left. */
  /** In CSS px of the overlay window; vw / vh are that window's viewport size. */
  rect: { x: number; y: number; w: number; h: number; vw?: number; vh?: number }
  /** The region at full resolution (native capture: the overlay crops it). */
  png?: Uint8Array
}

export interface AppSettings {
  theme?: 'system' | 'light' | 'dark'
  recent?: string[]
  sidebarOpen?: boolean
  sidebarWidth?: number
  options?: Record<string, unknown>
  /** The highlighter's own colour, width, opacity, brush and line style. */
  highlightOptions?: Record<string, unknown>
  recentColors?: string[]
  [k: string]: unknown
}

export interface StartupState {
  /** Registered to start when the user signs in. */
  openAtLogin: boolean
  /** That start goes straight to the tray. */
  startHidden: boolean
  /** Closing the window keeps PaintApp running in the tray. */
  closeToTray: boolean
  /** Windows lists the entry but it is switched off in Settings > Apps > Startup. */
  disabledByOs: boolean
  supported: boolean
  /** A development checkout: the startup entry runs the last `npm run build`. */
  devBuild: boolean
}

export interface HotkeyInfo {
  /** Electron accelerator, '' when off. */
  accelerator: string
  registered: boolean
  error: 'taken' | 'invalid' | null
  defaultAccelerator: string
}

export interface MenuEvent {
  action: string
  [k: string]: unknown
}

/** A background capture: done (the tab it went to, the picture for the thumbnail) or failed. */
export type ShotNotice = { tabId: string | null; png: Uint8Array; width: number; height: number; copied: boolean } | { error: string }

/** Which text recognition: auto = the Snipping Tool's engine when installed, else Windows OCR. */
export type OcrEngine = 'auto' | 'snipping' | 'windows'

export interface OcrWord {
  text: string
  /** Corners in picture pixels: top-left, top-right, bottom-right, bottom-left (x, y each). */
  box: number[]
  /** 0..1 (Windows OCR gives none: 1). */
  conf: number
}

export interface OcrLine {
  text: string
  box: number[]
  words: OcrWord[]
}

export interface OcrResult {
  engine: 'snipping' | 'windows'
  ms: number
  w: number
  h: number
  lines: OcrLine[]
}

export interface PaintApi {
  platform: NodeJS.Platform
  version: string
  // Files
  openFiles(filters: FileFilter[]): Promise<OpenedFile[] | null>
  readFile(path: string): Promise<OpenedFile>
  /** Save dialog; returns the chosen path or null. */
  saveDialog(opts: { suggestedName: string; filters: FileFilter[]; defaultPath?: string }): Promise<string | null>
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  /** Writes a PNG to %TEMP%\PaintApp under a timestamped name; returns the full path. */
  writeTempPng(title: string, png: Uint8Array): Promise<string>
  showItem(path: string): Promise<void>
  pathForFile(file: File): string
  /** Files given on the command line at startup (opened once by the renderer). */
  startupFiles(): Promise<string[]>
  // Clipboard
  clipboardReadImage(): Promise<Uint8Array | null>
  clipboardReadText(): Promise<string>
  clipboardWriteImage(png: Uint8Array): Promise<void>
  clipboardWriteText(text: string): Promise<void>
  /** Text recognition of a PNG picture (Windows); rejects with a readable message. */
  recognizeText(png: Uint8Array, engine?: OcrEngine): Promise<OcrResult>
  // Screenshots
  captureSources(types: ('screen' | 'window')[]): Promise<CaptureSource[]>
  displays(): Promise<DisplayInfo[]>
  /** Hides the window (if asked) and waits for the delay; returns when the screen is ready to be captured. */
  capturePrepare(opts: { hideWindow: boolean; delayMs: number }): Promise<void>
  /** show: false leaves the window as it was (a cancelled hotkey capture from the tray). */
  captureRestore(opts?: { show?: boolean }): Promise<void>
  /** A background (hotkey) capture is done, or failed: a Windows notification says so. */
  shotNotify(info: ShotNotice): Promise<void>
  /** Shows a frozen-frame overlay per display; resolves with the rectangle the user drew, or null. */
  pickRegion(frames: { displayId: string; dataUrl: string }[]): Promise<RegionPick | null>
  /** The fast path: native screen copy + overlays; 'unavailable' means use the renderer capture. */
  captureRegionNative(): Promise<{ status: 'unavailable' } | { status: 'cancelled' } | { status: 'picked'; png: Uint8Array }>
  // Settings / window
  loadSettings(): Promise<AppSettings>
  saveSettings(doc: AppSettings): Promise<void>
  setTheme(theme: 'system' | 'light' | 'dark'): Promise<void>
  setTitle(title: string): Promise<void>
  /** Answer to a close request: true lets the window close. */
  closeReply(ok: boolean): void
  setFullScreen(on: boolean): Promise<void>
  showWindow(): Promise<void>
  /** The session folder: every open tab, written on change and on close. */
  saveSession(payload: { json: string; assets: { id: string; bytes: Uint8Array }[]; keep: string[] }): Promise<void>
  loadSession(): Promise<{ json: string; assets: { id: string; bytes: Uint8Array }[] } | null>
  /** Greys out native menu items by action id (e.g. cropContent). */
  setMenuState(state: Record<string, boolean>): void
  getStartup(): Promise<StartupState>
  setStartup(patch: Partial<Pick<StartupState, 'openAtLogin' | 'startHidden' | 'closeToTray'>>): Promise<StartupState>
  onStartupChanged(cb: (s: StartupState) => void): () => void
  getHotkey(): Promise<HotkeyInfo>
  setHotkey(accelerator: string): Promise<HotkeyInfo>
  /** Pauses the global hotkey while a new one is being recorded. */
  suspendHotkey(on: boolean): Promise<HotkeyInfo>
  // Events
  onMenu(cb: (ev: MenuEvent) => void): () => void
  onOpenFiles(cb: (paths: string[]) => void): () => void
  onCloseRequest(cb: () => void): () => void
  /** The main process is about to replace this window (it was not drawn): save the session now. */
  onSaveSession(cb: () => void): () => void
  /** The main window is shown (not hidden in the tray, not minimized). */
  windowVisible(): Promise<boolean>
  /** Writes an auto-closed unsaved picture to the Closed tabs folder; returns the file. */
  archiveTab(title: string, png: Uint8Array): Promise<string>
  /** Opens the Closed tabs folder in Explorer. */
  openArchive(): Promise<void>
  /** The notification of a background capture was clicked: show that tab. */
  onActivateTab(cb: (tabId: string) => void): () => void
  sessionSaved(): void
}

declare global {
  interface Window {
    api: PaintApi
  }
}

export {}
