/**
 * Кодер: живой OpenCode прямо внутри Ники.
 *
 * В main-процессе живёт один pty с opencode-cli (модуль terminal.ts);
 * здесь — только терминал xterm, который к нему подключается. При уходе
 * со вкладки сессия не умирает: буфер хранится в main и подливается при
 * возврате через code:attach.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { FolderOpen, Play, RotateCcw, Square } from 'lucide-react'
import { kira } from '@/api'
import { useAppStore } from '@/state/appStore'

export function CodeView() {
  const { settings, saveSettings } = useAppStore()
  const [folder, setFolder] = useState(settings?.codeProjectFolder ?? '')
  const [running, setRunning] = useState(false)
  const [exited, setExited] = useState(false)
  const [cliMissing, setCliMissing] = useState(false)
  const [cwd, setCwd] = useState('')
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const folderRef = useRef(folder)
  folderRef.current = folder

  const start = useCallback(async (dir: string) => {
    if (!dir) return
    setExited(false)
    const r = await kira.code.start(dir)
    if (r.ok) {
      setRunning(true)
      setCliMissing(false)
      setCwd(dir)
      termRef.current?.reset()
    } else {
      setCliMissing(true)
      termRef.current?.write(`\r\n\x1b[31m${r.message}\x1b[0m\r\n`)
    }
  }, [])

  // терминал создаём один раз на монтирование вкладки
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const term = new Terminal({
      fontSize: Math.max(11, (settings?.fontSize ?? 14) - 1),
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      cursorBlink: true,
      scrollback: 5000,
      theme: {
        background: '#0a0a12',
        foreground: '#d7d7e8',
        cursor: '#8b5cf6',
        selectionBackground: 'rgba(139, 92, 246, 0.35)'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    const offData = kira.code.onData((chunk) => term.write(chunk))
    const offExit = kira.code.onExit((info) => {
      setRunning(false)
      setExited(true)
      setCwd(info.cwd)
      term.write(`\r\n\x1b[2m— OpenCode завершил работу (код ${info.code ?? '?'}) —\x1b[0m\r\n`)
    })
    term.onData((data) => void kira.code.input(data))

    // подключаемся к живой сессии (или узнаём, что её нет) и подливаем буфер
    void kira.code.attach().then((st) => {
      setRunning(st.running)
      setCwd(st.cwd)
      setCliMissing(!st.cliPath)
      if (st.buffer) term.write(st.buffer)
      if (!st.running && folderRef.current) void start(folderRef.current)
    })

    // подгоняем размер терминала под контейнер и сообщаем его pty
    const ro = new ResizeObserver(() => {
      if (!termRef.current || !fitRef.current) return
      try {
        fitRef.current.fit()
        void kira.code.resize(termRef.current.cols, termRef.current.rows)
      } catch { /* терминал уже закрыт */ }
    })
    ro.observe(host)

    return () => {
      ro.disconnect()
      offData()
      offExit()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      // сессию НЕ останавливаем: она живёт в main и переживает переключение вкладок
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickFolder = useCallback(async () => {
    const picked = await kira.files.pickFolder()
    if (!picked) return
    setFolder(picked)
    const s = useAppStore.getState().settings
    if (s) void saveSettings({ ...s, codeProjectFolder: picked })
    await start(picked)
  }, [saveSettings, start])

  const restart = useCallback(() => { void start(folder) }, [folder, start])

  const stop = useCallback(async () => {
    await kira.code.stop()
    setRunning(false)
    setExited(true)
  }, [])

  return (
    <div className="view-container" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <h2 className="section-title">Кодер</h2>
        <span className="badge">
          {running ? 'сессия активна' : exited ? 'сессия завершена' : 'остановлен'}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <span
            title={cwd || folder}
            style={{ fontSize: 12, color: 'var(--text-2)', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {cwd || folder || 'папка не выбрана'}
          </span>
          <button className="btn" onClick={() => void pickFolder()}>
            <FolderOpen size={14} /> Папка проекта
          </button>
          <button className="btn" onClick={restart} disabled={!folder}>
            <RotateCcw size={14} /> Перезапуск
          </button>
          {running ? (
            <button className="btn btn-danger" onClick={() => void stop()}>
              <Square size={14} /> Стоп
            </button>
          ) : (
            <button className="btn btn-primary" onClick={restart} disabled={!folder}>
              <Play size={14} /> Запустить
            </button>
          )}
        </div>
      </div>

      {cliMissing && (
        <div style={{ marginBottom: 10, padding: '10px 14px', borderRadius: 10, border: '1px solid var(--err)', color: 'var(--err)', fontSize: 13 }}>
          Не найден <b>opencode-cli</b>. Установи настольное приложение OpenCode
          (CLI идёт в комплекте: <code>resources\opencode-cli.exe</code>) или добавь <code>opencode</code> в PATH.
        </div>
      )}

      <div
        ref={hostRef}
        style={{ flex: 1, minHeight: 0, borderRadius: 12, border: '1px solid var(--border)', overflow: 'hidden', background: '#0a0a12', padding: '6px 8px' }}
      />
    </div>
  )
}
