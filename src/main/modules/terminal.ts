/**
 * Терминал с OpenCode внутри Ники (вкладка «Кодер»).
 *
 * Один pty-процесс opencode-cli на всё приложение живёт здесь, в main:
 * переключение вкладок в интерфейсе его не убивает — renderer лишь
 * переподключается и получает накопленный буфер вывода (attach).
 */
import { app, type BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { spawnSync } from 'child_process'
import * as pty from 'node-pty'
import { logger } from './logger'

/** Буфер вывода ограничен, чтобы долгая сессия не съела память. */
const BUFFER_LIMIT = 200_000

let proc: pty.IPty | null = null
let buffer = ''
let cwd = ''
let getWin: () => BrowserWindow | null = () => null

export interface CodeStatus {
  cliPath: string | null
  running: boolean
  cwd: string
  buffer: string
}

export function initTerminal(getWindow: () => BrowserWindow | null): void {
  getWin = getWindow
  app.on('will-quit', () => stopSession())
}

/**
 * Ищем opencode-cli: сначала в комплекте настольного приложения OpenCode,
 * затем в PATH (если пользователь поставил CLI отдельно).
 */
export function findOpenCodeCli(): string | null {
  const home = app.getPath('home')
  const bundled = join(home, 'AppData', 'Local', 'Programs', 'ai.opencode.desktop', 'resources', 'opencode-cli.exe')
  if (existsSync(bundled)) return bundled
  try {
    const r = spawnSync('where', ['opencode'], { encoding: 'utf8' })
    const first = (r.stdout || '').split(/\r?\n/)[0]?.trim()
    if (r.status === 0 && first && existsSync(first)) return first
  } catch { /* where недоступен — значит, и в PATH его нет */ }
  return null
}

function send(channel: string, payload: unknown): void {
  const win = getWin()
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

export function status(): CodeStatus {
  return { cliPath: findOpenCodeCli(), running: !!proc, cwd, buffer }
}

/** Renderer подключается к сессии: получает состояние и весь буфер вывода. */
export function attach(): CodeStatus {
  return status()
}

export function startSession(dir: string): { ok: boolean; message: string } {
  const cli = findOpenCodeCli()
  if (!cli) {
    return {
      ok: false,
      message: 'Не нашла opencode-cli. Установи настольное приложение OpenCode ' +
        '(CLI идёт в комплекте: resources\\opencode-cli.exe) или добавь opencode в PATH.'
    }
  }
  stopSession()
  try {
    proc = pty.spawn(cli, [dir], {
      name: 'xterm-256color',
      cols: 120,
      rows: 32,
      cwd: dir,
      env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>
    })
  } catch (err) {
    proc = null
    logger.error('code', `spawn failed: ${String(err)}`)
    return { ok: false, message: `Не удалось запустить OpenCode: ${String(err)}` }
  }
  cwd = dir
  buffer = ''
  proc.onData((chunk) => {
    buffer = (buffer + chunk).slice(-BUFFER_LIMIT)
    send('code:data', chunk)
  })
  proc.onExit(({ exitCode }) => {
    proc = null
    send('code:exit', { code: exitCode, cwd })
    logger.info('code', `opencode exited (${exitCode}) from ${cwd}`)
  })
  logger.info('code', `opencode started in ${dir} (${cli})`)
  return { ok: true, message: `OpenCode запущен в ${dir}` }
}

export function input(data: string): void {
  if (proc) proc.write(data)
}

export function resize(cols: number, rows: number): void {
  if (proc && cols > 0 && rows > 0) {
    try { proc.resize(cols, rows) } catch { /* процесс уже завершился */ }
  }
}

export function stopSession(): void {
  if (proc) {
    try { proc.kill() } catch { /* уже завершился */ }
    proc = null
  }
}
