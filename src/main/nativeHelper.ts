// A tiny native helper program (Windows): C# source compiled once on the user's machine with the
// C# compiler that ships with Windows (csc.exe, .NET Framework 4), cached in the profile folder by
// a hash of its source, started on first use, kept running, and asked over stdin one line at a time
// (one answer line per request). Used by the screen capture (nativeCapture.ts) and the text
// recognition (ocr.ts). Anything going wrong makes callers fall back or report it.

import { app } from 'electron'
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export function cscPath(): string | null {
  const win = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows'
  for (const fw of ['Framework64', 'Framework']) {
    const p = join(win, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe')
    if (existsSync(p)) return p
  }
  return null
}

/** The folder of the compiled helpers (and what they keep, like the OCR engine copy). */
export function nativeDir(): string {
  return process.env.PA_NATIVE_DIR || join(app.getPath('userData'), 'native')
}

export interface HelperSpec {
  /** File name stem: `<name>-<hash>.exe`. */
  name: string
  source: string
  /** Compiler references, besides the default ones (`-r:` values). */
  references: () => string[]
  /** Command-line arguments of the running helper. */
  args?: () => string[]
  /** How long the first "ping" may take. */
  startTimeoutMs?: number
}

export class NativeHelper {
  private proc: ChildProcessWithoutNullStreams | null = null
  private waiters: ((line: string | null) => void)[] = []
  private starting: Promise<boolean> | null = null
  /** After a failed start, wait before trying again (no compile loop). */
  private retryAfter = 0
  /** Why the last start failed (for messages). */
  lastError: string | null = null

  constructor(private readonly spec: HelperSpec) {}

  protected debug(...a: unknown[]): void {
    if (process.env.PA_DEBUG) console.error(`[${this.spec.name}]`, ...a)
  }

  /** Running and answering (no compile or start-up needed). */
  get isReady(): boolean {
    return this.supported && !!this.proc && this.proc.exitCode === null && !this.proc.killed && !this.starting
  }

  get supported(): boolean {
    return process.platform === 'win32' && !process.env.PA_NO_NATIVE
  }

  /** Starts the helper if needed; true when it answers. */
  ensure(): Promise<boolean> {
    if (!this.supported) return Promise.resolve(false)
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return Promise.resolve(true)
    if (Date.now() < this.retryAfter) return Promise.resolve(false)
    if (!this.starting) this.starting = this.start().finally(() => (this.starting = null))
    return this.starting
  }

  private async start(): Promise<boolean> {
    const t0 = Date.now()
    try {
      const exe = await this.compile()
      const proc = spawn(exe, this.spec.args?.() ?? [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      this.proc = proc
      proc.stdout.setEncoding('utf8')
      createInterface({ input: proc.stdout }).on('line', (line) => this.waiters.shift()?.(line))
      proc.stderr.on('data', (d) => this.debug('helper stderr', String(d)))
      proc.on('exit', (code) => {
        this.debug('helper exited', code)
        if (this.proc === proc) this.proc = null
        for (const w of this.waiters.splice(0)) w(null)
      })
      proc.on('error', (e) => this.debug('helper error', e))
      const pong = await this.request('ping', this.spec.startTimeoutMs ?? 8000)
      if (pong !== 'pong') throw new Error(`no answer (${pong})`)
      this.debug('helper ready in', Date.now() - t0, 'ms')
      this.lastError = null
      return true
    } catch (e) {
      this.debug('helper unavailable:', e)
      this.lastError = (e as Error).message
      this.kill()
      this.retryAfter = Date.now() + 60_000
      return false
    }
  }

  /** The compiled helper, cached by a hash of its source (recompiled when the source changes). */
  private async compile(): Promise<string> {
    const { name, source } = this.spec
    const refs = this.spec.references()
    const hash = createHash('sha1').update(source).update(refs.join('|')).digest('hex').slice(0, 10)
    const dir = nativeDir()
    const exe = join(dir, `${name}-${hash}.exe`)
    if (existsSync(exe)) return exe
    const csc = cscPath()
    if (!csc) throw new Error('csc.exe (.NET Framework 4) not found')
    mkdirSync(dir, { recursive: true })
    const tag = `${process.pid}-${Date.now()}`
    const src = join(dir, `${name}-${tag}.cs`)
    const tmp = join(dir, `${name}-${tag}.exe`)
    writeFileSync(src, source)
    try {
      const args = ['-nologo', '-target:exe', '-optimize+', ...refs.map((r) => `-r:${r}`), `-out:${tmp}`, src]
      await new Promise<void>((res, rej) =>
        execFile(csc, args, { timeout: 60_000, windowsHide: true }, (err, stdout) => (err ? rej(new Error(`csc failed: ${err.message} ${stdout}`)) : res()))
      )
      try {
        renameSync(tmp, exe)
      } catch {
        // Another copy (a test run) compiled it at the same time: use theirs.
        if (!existsSync(exe)) throw new Error('compiled helper missing')
      }
    } finally {
      rmSync(src, { force: true })
      rmSync(tmp, { force: true })
    }
    this.debug('compiled', exe)
    return exe
  }

  /** Sends one request line; the answer line, or null (not running, timed out: then it is restarted next time). */
  protected request(cmd: string, timeoutMs: number): Promise<string | null> {
    return new Promise((resolve) => {
      const proc = this.proc
      if (!proc) return resolve(null)
      let done = false
      const waiter = (line: string | null) => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(line)
      }
      const timer = setTimeout(() => {
        if (done) return
        done = true
        this.waiters = this.waiters.filter((w) => w !== waiter)
        // A late answer would be read as the reply to the next request: start over.
        this.kill()
        resolve(null)
      }, timeoutMs)
      this.waiters.push(waiter)
      try {
        proc.stdin.write(cmd + '\n', 'utf8')
      } catch {
        waiter(null)
      }
    })
  }

  private kill(): void {
    const p = this.proc
    this.proc = null
    if (!p) return
    try {
      p.stdin.write('quit\n')
    } catch {
      /* gone */
    }
    setTimeout(() => {
      if (p.exitCode === null) p.kill()
    }, 500)
  }

  stop(): void {
    this.kill()
  }
}
