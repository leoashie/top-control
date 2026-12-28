import { useEffect, useMemo, useState, type DragEvent } from 'react'
import type { HubState } from '../../shared/protocol'
import logo from './logo.png'

type Tab = 'pair' | 'clipboard' | 'shelf' | 'controls' | 'tasks' | 'settings'

const TABS: { id: Tab; label: string }[] = [
  { id: 'pair', label: 'Pair' },
  { id: 'clipboard', label: 'Clip' },
  { id: 'shelf', label: 'Shelf' },
  { id: 'controls', label: 'Keys' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'settings', label: 'Set' }
]

function formatRemaining(expiresAt: number): string {
  const ms = Math.max(0, expiresAt - Date.now())
  const total = Math.ceil(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function App() {
  const [expanded, setExpanded] = useState(false)
  const [tab, setTab] = useState<Tab>('pair')
  const [state, setState] = useState<HubState | null>(null)
  const [now, setNow] = useState(Date.now())
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [endpoint, setEndpoint] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')

  useEffect(() => {
    if (!window.notch) {
      setError('Notch bridge unavailable')
      return
    }
    void window.notch.getState().then((next) => {
      setState(next)
      setEndpoint(next.ai.endpoint)
      setModel(next.ai.model)
    })
    const stopState = window.notch.onState((next) => {
      setState(next)
    })
    const stopTab = window.notch.onOpenTab((next) => {
      if (next === 'pair' || next === 'clipboard' || next === 'shelf' || next === 'controls' || next === 'tasks' || next === 'settings') {
        setTab(next)
        setExpanded(true)
        void window.notch.setExpanded(true)
      }
    })
    return () => {
      stopState()
      stopTab()
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])

  const setOpen = async (next: boolean) => {
    setExpanded(next)
    await window.notch?.setExpanded(next)
  }

  const remaining = useMemo(() => (state ? formatRemaining(state.pinExpiresAt) : '0:00'), [state, now])

  const onDrop = async (event: DragEvent) => {
    event.preventDefault()
    setDragOver(false)
    const files = [...event.dataTransfer.files]
    const paths = files
      .map((file) => window.notch.pathForFile(file))
      .filter((path) => path.length > 0)
    if (paths.length > 0) {
      setState(await window.notch.addFiles(paths))
      setTab('shelf')
      await setOpen(true)
    }
  }

  if (!state) {
    return (
      <div className="stage">
        <div className="pill collapsed">
          <img className="notch-logo" src={logo} alt="" />
          <span>Top Control</span>
        </div>
      </div>
    )
  }

  const shareUrl = state.urls[0]
  const internetLabel =
    state.internetStatus === 'ready'
      ? 'Internet Access is on'
      : state.internetStatus === 'starting'
        ? 'Starting Cloudflare tunnel…'
        : state.internetStatus === 'error'
          ? state.internetError ?? 'Internet Access failed'
          : 'Same Wi-Fi only'

  return (
    <div
      className="stage"
      onDragOver={(event) => {
        event.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => void onDrop(event)}
    >
      {!expanded ? (
        <button
          className={`pill collapsed ${state.connected ? 'live' : ''}`}
          onClick={() => void setOpen(true)}
          onMouseEnter={() => void setOpen(true)}
        >
          <img className="notch-logo" src={logo} alt="" />
          <span>Top Control</span>
          <span className={`dot ${state.connected ? 'on' : ''}`} />
          <span className="pin-mini">{state.pin}</span>
        </button>
      ) : (
        <section className={`hub ${dragOver ? 'drop' : ''}`}>
          <header className="hub-head">
            <button className="pill mini" onClick={() => void setOpen(false)}>
              <img className="notch-logo" src={logo} alt="" />
              Top Control
              <span className={`dot ${state.connected ? 'on' : ''}`} />
            </button>
            <div className="head-actions">
              {state.mockNative ? <span className="badge">mock input</span> : null}
              <button className="ghost" onClick={() => void window.notch.quit()}>
                Quit
              </button>
            </div>
          </header>

          <nav className="tabs">
            {TABS.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? 'active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {error ? <p className="error">{error}</p> : null}

          {tab === 'pair' ? (
            <div className="panel">
              <img className="qr" src={state.qrDataUrl} alt="Pairing QR code" />
              <div className="pin-block">
                <span className="label">Pairing PIN</span>
                <strong className="pin">{state.pin}</strong>
                <span className="muted">Rotates in {remaining}</span>
              </div>
              <p className="url">{shareUrl}</p>
              <p className="muted">
                {state.connected
                  ? `${state.connected.name} is connected`
                  : state.internetStatus === 'ready'
                    ? 'Scan from anywhere. The 4-digit PIN is still required.'
                    : 'Scan with your phone on the same Wi-Fi'}
              </p>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={state.internetEnabled || state.internetStatus === 'starting'}
                  disabled={state.internetStatus === 'starting'}
                  onChange={(event) => void window.notch.setInternet(event.target.checked).then(setState)}
                />
                <span>Internet Access (Anywhere)</span>
              </label>
              <p className="muted">{internetLabel}</p>
              <div className="row">
                <button onClick={() => void window.notch.rotatePin().then(setState)}>New PIN</button>
                <button
                  className="danger"
                  disabled={!state.connected}
                  onClick={() => void window.notch.disconnect().then(setState)}
                >
                  Disconnect
                </button>
              </div>
            </div>
          ) : null}

          {tab === 'clipboard' ? (
            <div className="panel list">
              {state.clipboard.length === 0 ? <p className="muted">Copy text on this PC to fill history.</p> : null}
              {state.clipboard.map((entry) => (
                <article key={entry.id} className="card">
                  <p>{entry.text}</p>
                  <div className="row">
                    <button onClick={() => void window.notch.copyClipboard(entry.id).then(setState)}>Copy</button>
                    <button onClick={() => void window.notch.pushClipboard(entry.id).then(setState)}>
                      Push to phone
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : null}

          {tab === 'shelf' ? (
            <div className="panel list">
              <div className={`dropzone ${dragOver ? 'hot' : ''}`}>Drop files here to park them</div>
              <p className="muted">
                {state.connected
                  ? 'Connected phone can download these from the Drop tab.'
                  : 'Pair a phone to download shelf files.'}
              </p>
              {state.shelf.length === 0 ? <p className="muted">Shelf is empty.</p> : null}
              {state.shelf.map((item) => (
                <article key={item.id} className="card">
                  <strong>{item.name}</strong>
                  <span className="muted">
                    {item.source === 'phone' ? 'From phone' : 'From PC'} · {Math.max(1, Math.round(item.size / 1024))} KB
                  </span>
                </article>
              ))}
            </div>
          ) : null}

          {tab === 'controls' ? (
            <div className="panel grid">
              <button onClick={() => void window.notch.control('media', 'prev').then(setState)}>Prev</button>
              <button onClick={() => void window.notch.control('media', 'playpause').then(setState)}>Play / Pause</button>
              <button onClick={() => void window.notch.control('media', 'next').then(setState)}>Next</button>
              <button onClick={() => void window.notch.control('media', 'voldown').then(setState)}>Vol −</button>
              <button onClick={() => void window.notch.control('media', 'mute').then(setState)}>Mute</button>
              <button onClick={() => void window.notch.control('media', 'volup').then(setState)}>Vol +</button>
              <button className="danger wide" onClick={() => void window.notch.control('power', 'lock').then(setState)}>
                Lock PC
              </button>
              {state.lastAction ? <p className="muted wide">Last action: {state.lastAction}</p> : null}
            </div>
          ) : null}

          {tab === 'tasks' ? (
            <div className="panel list">
              <p className="muted">Live task activity from the phone remote.</p>
              {state.tasks.length === 0 ? <p className="muted">No tasks yet.</p> : null}
              {state.tasks
                .slice()
                .reverse()
                .map((event) => (
                  <article key={event.id} className="card">
                    <strong>{event.role}</strong>
                    <p>{event.text}</p>
                  </article>
                ))}
              <h2>AI Settings</h2>
              <p className="muted">
                Optional. Built-in commands work with no key. Use Gemini, OpenRouter, Groq, OpenAI, or local Ollama.
              </p>
              <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="API endpoint" />
              <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model name" />
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={state.ai.hasKey ? 'API key saved' : 'API key'}
              />
              <button
                onClick={() =>
                  void window.notch
                    .saveAi({
                      endpoint,
                      model,
                      apiKey: apiKey || undefined
                    })
                    .then((next) => {
                      setState(next)
                      setApiKey('')
                    })
                }
              >
                Save AI settings
              </button>
              <p className="muted">{state.ai.configured ? `AI ready · ${state.ai.model}` : 'AI mode is off'}</p>
            </div>
          ) : null}

          {tab === 'settings' ? (
            <div className="panel list">
              <h2>Settings · v{state.version}</h2>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={state.openAtLogin}
                  onChange={(event) => void window.notch.setOpenAtLogin(event.target.checked).then(setState)}
                />
                <span>Start with Windows</span>
              </label>
              <p className="muted">Launch Top Control automatically when you sign in.</p>
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                <span className="muted">
                  {state.update?.updateAvailable
                    ? `Update available: v${state.update.latestVersion}`
                    : state.update?.latestVersion
                      ? `Up to date (v${state.version})`
                      : `Version ${state.version}`}
                </span>
                <div className="row">
                  {state.update?.updateAvailable && state.update.downloadUrl ? (
                    <a
                      href={state.update.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#4ade80', fontSize: 12, textDecoration: 'underline', alignSelf: 'center' }}
                    >
                      Download
                    </a>
                  ) : null}
                  <button onClick={() => void window.notch.checkUpdate().then(setState)}>Check updates</button>
                </div>
              </div>
              <h2>AI Settings</h2>
              <p className="muted">
                Optional. Built-in commands work with no key. Use Gemini, OpenRouter, Groq, OpenAI, or local Ollama.
              </p>
              <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="API endpoint" />
              <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model name" />
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={state.ai.hasKey ? 'API key saved' : 'API key'}
              />
              <button
                onClick={() =>
                  void window.notch
                    .saveAi({
                      endpoint,
                      model,
                      apiKey: apiKey || undefined
                    })
                    .then((next) => {
                      setState(next)
                      setApiKey('')
                    })
                }
              >
                Save AI settings
              </button>
              <p className="muted">{state.ai.configured ? `AI ready · ${state.ai.model}` : 'AI mode is off'}</p>
            </div>
          ) : null}
        </section>
      )}
    </div>
  )
}
