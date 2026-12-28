import { APP_VERSION } from '../../shared/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  AiPublicSettings,
  BrowseFile,
  BrowseFolder,
  ClipboardEntry,
  ServerMessage,
  ShelfItem,
  TaskEvent
} from '../../shared/protocol'
import { TrackpadGesture } from './trackpad'

type Tab = 'pad' | 'tasks' | 'controls' | 'drop'
type LinkState = 'offline' | 'connecting' | 'live' | 'reconnecting'

const SESSION_KEY = 'notchremote.session'
const PIN_KEY = 'notchremote.pin'

function shortModelName(model?: string): string {
  if (!model) return 'AI'
  const last = model.split('/').pop() ?? model
  if (last.includes('llama-3.3')) return 'Llama 3.3'
  if (last.includes('llama-4-scout')) return 'Llama 4'
  if (last.includes('llama-3.1')) return 'Llama 3.1'
  return last.length > 18 ? last.slice(0, 18) + '…' : last
}

const QUICK_TASKS: { label: string; text: string }[] = [
  { label: 'Screenshot', text: 'screenshot' },
  { label: 'Windows', text: 'windows' },
  { label: 'Status', text: 'status' },
  { label: 'Chrome', text: 'open chrome' },
  { label: 'Lock', text: 'lock' }
]

const FOLDERS: BrowseFolder[] = ['downloads', 'desktop', 'documents']

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'pad', label: 'Trackpad', icon: 'pad' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'controls', label: 'Controls', icon: 'controls' },
  { id: 'drop', label: 'Drop', icon: 'drop' }
]


type IconName =
  | 'pad' | 'tasks' | 'controls' | 'drop' | 'logout' | 'send' | 'prev' | 'next' | 'play'
  | 'mute' | 'voldown' | 'volup' | 'switch' | 'desktop' | 'copy' | 'paste' | 'undo' | 'close'
  | 'lock' | 'sleep' | 'file' | 'download' | 'upload' | 'refresh' | 'expand' | 'pull' | 'push'
  | 'external' | 'plus' | 'spark'

function Icon({ name }: { name: IconName }) {
  const common = {
    width: 22,
    height: 22,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true
  }
  switch (name) {
    case 'pad':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="4" />
          <path d="M3 15h18" />
          <path d="M12 15v5" />
        </svg>
      )
    case 'tasks':
      return (
        <svg {...common}>
          <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      )
    case 'controls':
      return (
        <svg {...common}>
          <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="8" cy="17" r="2" />
        </svg>
      )
    case 'drop':
      return (
        <svg {...common}>
          <path d="M12 3v11" />
          <path d="m8 10 4 4 4-4" />
          <path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16" />
        </svg>
      )
    case 'logout':
      return (
        <svg {...common} width={18} height={18}>
          <path d="M10 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H10" />
          <path d="M15 8l4 4-4 4M19 12H9" />
        </svg>
      )
    case 'send':
      return (
        <svg {...common} width={18} height={18} strokeWidth={2.2}>
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      )
    case 'prev':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M6 5h2.2v14H6zM19 5.8v12.4a1 1 0 0 1-1.55.83L9.6 12.83a1 1 0 0 1 0-1.66l7.85-6.2A1 1 0 0 1 19 5.8z" />
        </svg>
      )
    case 'next':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M15.8 5H18v14h-2.2zM5 5.8v12.4a1 1 0 0 0 1.55.83l7.85-6.2a1 1 0 0 0 0-1.66L6.55 4.97A1 1 0 0 0 5 5.8z" />
        </svg>
      )
    case 'play':
      return (
        <svg {...common} width={28} height={28} fill="currentColor" stroke="none">
          <path d="M8 5.6v12.8a1 1 0 0 0 1.53.85l10-6.4a1 1 0 0 0 0-1.7l-10-6.4A1 1 0 0 0 8 5.6z" />
          <rect x="14.6" y="5.5" width="0" height="0" />
        </svg>
      )
    case 'mute':
      return (
        <svg {...common} width={18} height={18}>
          <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" />
          <path d="m16 9.5 5 5M21 9.5l-5 5" />
        </svg>
      )
    case 'voldown':
      return (
        <svg {...common} width={18} height={18}>
          <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" />
          <path d="M16 12h5" />
        </svg>
      )
    case 'volup':
      return (
        <svg {...common} width={18} height={18}>
          <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" />
          <path d="M18.5 9.5v5M16 12h5" />
        </svg>
      )
    case 'switch':
      return (
        <svg {...common}>
          <rect x="3" y="6" width="12" height="12" rx="2.5" />
          <path d="M9 6V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-1" />
        </svg>
      )
    case 'desktop':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="12" rx="2.5" />
          <path d="M9 20h6M12 16v4" />
        </svg>
      )
    case 'copy':
      return (
        <svg {...common}>
          <rect x="8" y="8" width="12" height="12" rx="2.5" />
          <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
        </svg>
      )
    case 'paste':
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="17" rx="2.5" />
          <path d="M9 4.5V3.5A1.5 1.5 0 0 1 10.5 2h3A1.5 1.5 0 0 1 15 3.5v1" />
          <path d="M9 11h6M9 15h4" />
        </svg>
      )
    case 'undo':
      return (
        <svg {...common}>
          <path d="M9 7 4 12l5 5" />
          <path d="M4 12h10a6 6 0 0 1 0 12h-1" transform="translate(0 -3)" />
        </svg>
      )
    case 'close':
      return (
        <svg {...common}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
          <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
        </svg>
      )
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
          <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
        </svg>
      )
    case 'sleep':
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </svg>
      )
    case 'file':
      return (
        <svg {...common} width={18} height={18}>
          <path d="M7 3h7l4 4v14H7z" />
          <path d="M14 3v4h4" />
        </svg>
      )
    case 'download':
      return (
        <svg {...common} width={17} height={17}>
          <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
          <path d="M5 19h14" />
        </svg>
      )
    case 'upload':
      return (
        <svg {...common}>
          <path d="M12 16V5M7.5 9.5 12 5l4.5 4.5" />
          <path d="M5 19h14" />
        </svg>
      )
    case 'refresh':
      return (
        <svg {...common} width={16} height={16}>
          <path d="M20 12a8 8 0 1 1-2.34-5.66" />
          <path d="M20 4v5h-5" />
        </svg>
      )
    case 'expand':
      return (
        <svg {...common} width={16} height={16}>
          <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
        </svg>
      )
    case 'pull':
      return (
        <svg {...common} width={17} height={17}>
          <rect x="3" y="4" width="12" height="9" rx="1.5" />
          <path d="M17 10v8M14 15l3 3 3-3" />
        </svg>
      )
    case 'push':
      return (
        <svg {...common} width={17} height={17}>
          <rect x="9" y="11" width="12" height="9" rx="1.5" />
          <path d="M7 14V6M4 9l3-3 3 3" />
        </svg>
      )
    case 'external':
      return (
        <svg {...common} width={16} height={16}>
          <path d="M14 4h6v6M20 4l-8 8" />
          <path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
        </svg>
      )
    case 'plus':
      return (
        <svg {...common} width={16} height={16}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      )
    case 'spark':
      return (
        <svg {...common} width={16} height={16}>
          <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
        </svg>
      )
  }
}

function wsUrl(session: string): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws?session=${encodeURIComponent(session)}`
}

async function api(path: string, session: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${session}`)
  return fetch(path, { ...init, headers })
}

function Logo({ size = 56 }: { size?: number }) {
  return <img className="logo" src="./logo.png" width={size} height={size} alt="Top Control" />
}

export function App() {
  const params = useMemo(() => new URLSearchParams(location.search), [])
  const [pin, setPin] = useState(params.get('pin') ?? localStorage.getItem(PIN_KEY) ?? '')
  const [session, setSession] = useState(localStorage.getItem(SESSION_KEY) ?? '')
  const [paired, setPaired] = useState(false)
  const [link, setLink] = useState<LinkState>(session ? 'connecting' : 'offline')
  const [status, setStatus] = useState('Enter the PIN from the PC notch')
  const [tab, setTab] = useState<Tab>('pad')
  const [typed, setTyped] = useState('')
  const [clip, setClip] = useState('')
  const [history, setHistory] = useState<ClipboardEntry[]>([])
  const [shelf, setShelf] = useState<ShelfItem[]>([])
  const [tasks, setTasks] = useState<TaskEvent[]>([])
  const [taskText, setTaskText] = useState('')
  const [ai, setAi] = useState<AiPublicSettings | null>(null)
  const [endpoint, setEndpoint] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [folder, setFolder] = useState<BrowseFolder>('downloads')
  const [files, setFiles] = useState<BrowseFile[]>([])
  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const sessionRef = useRef(session)
  const reconnectTimer = useRef<number | null>(null)
  const reconnectAttempt = useRef(0)
  const intentionalClose = useRef(false)
  const feedEndRef = useRef<HTMLDivElement | null>(null)
  const [padEl, setPadEl] = useState<HTMLDivElement | null>(null)
  const [tapped, setTapped] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [showAi, setShowAi] = useState(false)

  sessionRef.current = session

  const send = (payload: unknown) => {
    const socket = socketRef.current
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload))
    }
  }

  const clearReconnect = () => {
    if (reconnectTimer.current !== null) {
      window.clearTimeout(reconnectTimer.current)
      reconnectTimer.current = null
    }
  }

  const connect = (nextSession: string) => {
    if (!nextSession) {
      return
    }
    intentionalClose.current = false
    clearReconnect()
    socketRef.current?.close()
    setLink((current) => (current === 'live' ? 'reconnecting' : current === 'offline' ? 'connecting' : current))
    const socket = new WebSocket(wsUrl(nextSession))
    socketRef.current = socket
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ type: 'auth', session: nextSession }))
    })
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage
      if (message.type === 'auth.ok') {
        reconnectAttempt.current = 0
        setPaired(true)
        setLink('live')
        setStatus(`Connected as ${message.device.name}`)
      }
      if (message.type === 'auth.error') {
        intentionalClose.current = true
        setPaired(false)
        setLink('offline')
        localStorage.removeItem(SESSION_KEY)
        setSession('')
        setStatus(message.error)
      }
      if (message.type === 'kicked') {
        intentionalClose.current = true
        setPaired(false)
        setLink('offline')
        setSession('')
        localStorage.removeItem(SESSION_KEY)
        setStatus('Disconnected from the PC')
      }
      if (message.type === 'clipboard') {
        setClip(message.text)
        setHistory(message.history)
      }
      if (message.type === 'shelf') {
        setShelf(message.items)
      }
      if (message.type === 'screenshot') {
        setStatus(`Screenshot saved: ${message.name}`)
      }
      if (message.type === 'task.log') {
        setTasks(message.events)
      }
      if (message.type === 'task.event') {
        setTasks((current) => [...current.filter((item) => item.id !== message.event.id), message.event])
      }
      if (message.type === 'error') {
        setStatus(message.error)
      }
    })
    socket.addEventListener('close', () => {
      if (intentionalClose.current || socketRef.current !== socket) {
        return
      }
      if (!sessionRef.current) {
        setLink('offline')
        return
      }
      setLink('reconnecting')
      setStatus('Reconnecting to the PC…')
      const delay = Math.min(5000, 500 * 2 ** reconnectAttempt.current)
      reconnectAttempt.current += 1
      reconnectTimer.current = window.setTimeout(() => {
        connect(sessionRef.current)
      }, delay)
    })
  }

  const logout = () => {
    intentionalClose.current = true
    clearReconnect()
    socketRef.current?.close()
    localStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(PIN_KEY)
    setSession('')
    setPin('')
    setPaired(false)
    setLink('offline')
    setStatus('Enter the PIN from the PC notch')
  }

  useEffect(() => {
    if (!session) {
      return
    }
    void api('/api/session', session)
      .then(async (res) => {
        if (!res.ok) {
          localStorage.removeItem(SESSION_KEY)
          setSession('')
          setPaired(false)
          setLink('offline')
          return
        }
        connect(session)
        const aiRes = await api('/api/ai', session)
        if (aiRes.ok) {
          const next = (await aiRes.json()) as AiPublicSettings
          setAi(next)
          setEndpoint(next.endpoint)
          setModel(next.model)
        }
      })
      .catch(() => {
        setLink('reconnecting')
        setStatus('Could not reach the PC')
        reconnectTimer.current = window.setTimeout(() => connect(session), 1200)
      })
    return () => {
      intentionalClose.current = true
      clearReconnect()
      socketRef.current?.close()
    }
  }, [session])

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === 'visible' && sessionRef.current) {
        const socket = socketRef.current
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          connect(sessionRef.current)
        }
      }
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
    }
  }, [])

  useEffect(() => {
    if (tab === 'tasks') {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [tasks, tab])

  const refreshFiles = async (nextFolder = folder) => {
    if (!session) {
      return
    }
    const res = await api(`/api/files?folder=${encodeURIComponent(nextFolder)}`, session)
    if (res.ok) {
      const body = (await res.json()) as { files: BrowseFile[] }
      setFiles(body.files)
    }
  }

  useEffect(() => {
    if (tab === 'drop' && session && paired) {
      void refreshFiles(folder)
    }
  }, [tab, session, paired, folder])

  useEffect(() => {
    if (!padEl || !paired || tab !== 'pad') {
      return
    }

    const gesture = new TrackpadGesture()
    const emit = (actions: ReturnType<TrackpadGesture['pointerUp']>) => {
      for (const action of actions) {
        send(action)
        if (action.type === 'mouse.click') {
          setTapped(true)
          window.setTimeout(() => setTapped(false), 120)
        }
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      event.preventDefault()
      try {
        padEl.setPointerCapture(event.pointerId)
      } catch {
        // iOS Safari can reject capture if the pointer already ended.
      }
      emit(gesture.pointerDown(event.pointerId, event.clientX, event.clientY))
    }
    const onPointerMove = (event: PointerEvent) => {
      event.preventDefault()
      emit(gesture.pointerMove(event.pointerId, event.clientX, event.clientY))
    }
    const onPointerUp = (event: PointerEvent) => {
      event.preventDefault()
      emit(gesture.pointerUp(event.pointerId))
    }
    const onPointerCancel = (event: PointerEvent) => {
      gesture.pointerCancel(event.pointerId)
    }

    const listenerOptions: AddEventListenerOptions = { passive: false }
    padEl.addEventListener('pointerdown', onPointerDown, listenerOptions)
    padEl.addEventListener('pointermove', onPointerMove, listenerOptions)
    padEl.addEventListener('pointerup', onPointerUp, listenerOptions)
    padEl.addEventListener('pointercancel', onPointerCancel, listenerOptions)
    return () => {
      padEl.removeEventListener('pointerdown', onPointerDown, listenerOptions)
      padEl.removeEventListener('pointermove', onPointerMove, listenerOptions)
      padEl.removeEventListener('pointerup', onPointerUp, listenerOptions)
      padEl.removeEventListener('pointercancel', onPointerCancel, listenerOptions)
    }
  }, [padEl, paired, tab])

  const pair = async () => {
    setStatus('Pairing…')
    const res = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin, deviceName: navigator.userAgent.includes('iPhone') ? 'iPhone' : 'Phone' })
    })
    const body = (await res.json()) as { session?: string; error?: string }
    if (!res.ok || !body.session) {
      setStatus(body.error ?? 'Pairing failed')
      return
    }
    localStorage.setItem(SESSION_KEY, body.session)
    localStorage.setItem(PIN_KEY, pin)
    setSession(body.session)
  }

  const uploadFiles = async (picked: FileList | null) => {
    if (!picked || !session) return
    const data = new FormData()
    for (const file of picked) {
      data.append('file', file)
    }
    const res = await api('/api/shelf/upload', session, { method: 'POST', body: data })
    if (res.ok) {
      const body = (await res.json()) as { items: ShelfItem[] }
      setShelf(body.items)
      setStatus('Uploaded to PC shelf')
    } else {
      setStatus('Upload failed')
    }
  }

  const uploadToDownloads = async (picked: FileList | null) => {
    if (!picked?.[0] || !session) return
    const data = new FormData()
    data.append('file', picked[0])
    const res = await api('/api/files/upload', session, { method: 'POST', body: data })
    if (res.ok) {
      setStatus('Saved to PC Downloads')
      setFolder('downloads')
      await refreshFiles('downloads')
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      setStatus(body.error ?? 'Download upload failed')
    }
  }

  const openOnPc = async (file: BrowseFile) => {
    if (!session) return
    const res = await api('/api/files/open', session, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folder: file.folder, name: file.name })
    })
    setStatus(res.ok ? `Opened ${file.name} on the PC` : `Could not open ${file.name}`)
  }

  const runTask = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) {
      return
    }
    send({ type: 'task.run', text: trimmed })
    setTaskText('')
  }

  const saveAi = async () => {
    if (!session) {
      return
    }
    const res = await api('/api/ai', session, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint,
        model,
        apiKey: apiKey || undefined
      })
    })
    if (res.ok) {
      const next = (await res.json()) as AiPublicSettings
      setAi(next)
      setApiKey('')
      setStatus(next.configured ? 'AI settings saved' : 'AI settings updated')
    } else {
      setStatus('Could not save AI settings')
    }
  }

  const TILES: { label: string; icon: IconName; tone?: string; run: () => void }[] = [
    { label: 'Alt+Tab', icon: 'switch', run: () => send({ type: 'key.combo', combo: 'alt+tab' }) },
    { label: 'Show Desktop', icon: 'desktop', run: () => send({ type: 'key.combo', combo: 'win+d' }) },
    { label: 'Copy', icon: 'copy', run: () => send({ type: 'key.combo', combo: 'ctrl+c' }) },
    { label: 'Paste', icon: 'paste', run: () => send({ type: 'key.combo', combo: 'ctrl+v' }) },
    { label: 'Undo', icon: 'undo', run: () => send({ type: 'key.combo', combo: 'ctrl+z' }) },
    { label: 'Close Window', icon: 'close', run: () => send({ type: 'key.combo', combo: 'alt+f4' }) },
    { label: 'Lock PC', icon: 'lock', tone: 'warn', run: () => send({ type: 'power', action: 'lock' }) },
    { label: 'Sleep', icon: 'sleep', tone: 'warn', run: () => send({ type: 'power', action: 'sleep' }) }
  ]

  const recentTasks = [...new Set(tasks.filter((event) => event.role === 'user').map((event) => event.text))]
    .slice(-8)
    .reverse()

  const linkLabel =
    link === 'live' ? 'Online' : link === 'reconnecting' ? 'Reconnecting' : link === 'connecting' ? 'Connecting' : 'Offline'


  if (!session) {
    return (
      <main className="pair-screen">
        <div className="pair-stack">
          <Logo size={96} />
          <h1 className="pair-title">Top Control</h1>
          <p className="pair-sub">{status}</p>
          <input
            className="pin-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && pin.length === 4) void pair()
            }}
            placeholder="PIN"
            aria-label="4-digit PIN"
          />
          <button className="primary connect" onClick={() => void pair()} disabled={pin.length !== 4}>
            Connect
          </button>
        </div>
      </main>
    )
  }

  if (!paired) {
    return (
      <main className="pair-screen">
        <div className="pair-stack">
          <Logo size={96} />
          <h1 className="pair-title">Top Control</h1>
          <p className="pair-sub">{status}</p>
          <span className={'pill-status ' + link}>
            <i />
            {linkLabel}
          </span>
          <button className="ghost-btn" onClick={logout}>
            Forget this phone
          </button>
        </div>
      </main>
    )
  }

  const statusLabel = link === 'live' ? 'Online' : link === 'reconnecting' ? 'Reconnecting' : linkLabel

  return (
    <main className={'app tab-' + tab}>
      <header className="topbar">
        <div className="topbar-brand">
          <Logo size={30} />
          <strong>Top Control</strong>
        </div>
        <div className="topbar-actions">
          <span className={'pill-status ' + link}>
            <i />
            {statusLabel}
          </span>
          <button className="icon-btn" onClick={logout} aria-label="Log out" title="Log out">
            <Icon name="logout" />
          </button>
        </div>
      </header>

      {tab === 'pad' ? (
        <section className={'pane pad-pane' + (showKeys ? ' keys-open' : '')}>
          <div ref={setPadEl} className={'trackpad ' + (tapped ? 'tapped' : '')}>
            <span className="pad-hint">Tap to click · Two fingers to scroll</span>
          </div>
          <div className="click-bar">
            <button onClick={() => send({ type: 'mouse.click', button: 'left' })}>Left</button>
            <span className="click-divider" />
            <button onClick={() => send({ type: 'mouse.click', button: 'right' })}>Right</button>
          </div>
          <form
            className="type-bar"
            onSubmit={(event) => {
              event.preventDefault()
              if (!typed) return
              send({ type: 'key.type', text: typed })
              setTyped('')
            }}
          >
            <input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="Type to PC…"
              aria-label="Type to PC"
            />
            <button type="submit" className="send-btn" aria-label="Send text" disabled={!typed}>
              <Icon name="send" />
            </button>
            <button
              type="button"
              className={'keys-toggle ' + (showKeys ? 'on' : '')}
              onClick={() => setShowKeys((value) => !value)}
              aria-pressed={showKeys}
            >
              Keys
            </button>
          </form>
          {showKeys ? (
            <div className="keys-row" aria-label="Keys">
              <button onClick={() => send({ type: 'key.tap', key: 'enter' })}>Enter</button>
              <button onClick={() => send({ type: 'key.tap', key: 'backspace' })}>Backspace</button>
              <button onClick={() => send({ type: 'key.tap', key: 'escape' })}>Esc</button>
              <button onClick={() => send({ type: 'key.tap', key: 'paste' })}>Paste</button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'tasks' ? (
        <section className="pane tasks-pane">
          <div className="feed">
            {tasks.length === 0 ? (
              <div className="empty-feed">
                <Logo size={52} />
                <strong>Run a task on your PC</strong>
                <span>Try “screenshot”, “windows”, “open chrome” or “google cats”.</span>
              </div>
            ) : null}
            {tasks.map((event) => {
              const mine = event.role === 'user'
              const hasWindows = Boolean(event.windows?.length)
              const hasFiles = Boolean(event.files?.length)
              const shot = event.imageUrl ? event.imageUrl + '?session=' + encodeURIComponent(session) : null
              return (
                <article key={event.id} className={'bubble ' + (mine ? 'mine' : 'pc') + ' role-' + event.role}>
                  {hasWindows || (hasFiles && !mine) ? null : event.text ? <p>{event.text}</p> : null}
                  {hasWindows ? (
                    <div className="window-list">
                      {event.windows!.map((item) => (
                        <div key={item.pid + '-' + item.title} className="window-row">
                          <span className="app-glyph">{(item.process || item.title || '?').slice(0, 1).toUpperCase()}</span>
                          <div className="window-meta">
                            <strong>{item.process || item.title}</strong>
                            <span>{item.title}</span>
                          </div>
                          <button className="mini-btn" onClick={() => runTask('focus ' + item.process)}>
                            Focus
                          </button>
                          <button
                            className="mini-btn close"
                            aria-label={'Close ' + item.title}
                            onClick={() => runTask('close ' + item.pid)}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {hasFiles ? (
                    <div className="window-list">
                      {event.files!.map((item) => (
                        <div key={item.folder + '-' + item.name} className="window-row">
                          <span className="app-glyph">
                            <Icon name="file" />
                          </span>
                          <div className="window-meta">
                            <strong>{item.name}</strong>
                            <span>
                              {item.folder} · {Math.max(1, Math.round(item.size / 1024))} KB
                            </span>
                          </div>
                          <button className="mini-btn" onClick={() => void openOnPc(item)}>
                            Open
                          </button>
                          <a
                            className="mini-btn"
                            aria-label={'Download ' + item.name}
                            href={
                              '/api/files/download?folder=' +
                              encodeURIComponent(item.folder) +
                              '&name=' +
                              encodeURIComponent(item.name) +
                              '&session=' +
                              encodeURIComponent(session)
                            }
                          >
                            <Icon name="download" />
                          </a>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {shot ? (
                    <div className="shot">
                      <img src={shot} alt="PC screenshot" onClick={() => setZoomUrl(shot)} />
                      <div className="shot-actions">
                        <button className="mini-btn" onClick={() => runTask('screenshot')} aria-label="Refresh screenshot">
                          <Icon name="refresh" />
                        </button>
                        <button className="mini-btn" onClick={() => setZoomUrl(shot)} aria-label="Fullscreen screenshot">
                          <Icon name="expand" />
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              )
            })}
            <div ref={feedEndRef} />
          </div>

          <div className="composer-wrap">
            {showAi ? (
              <div className="ai-card">
                <div className="card-head">
                  <strong>AI Settings</strong>
                  <button className="mini-btn" onClick={() => setShowAi(false)} aria-label="Close AI settings">
                    ×
                  </button>
                </div>
                <p className="muted">
                  Optional. Built-in commands work with no key. Gemini, OpenRouter, Groq, OpenAI, or Ollama at
                  http://localhost:11434/v1.
                </p>
                <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="API endpoint" />
                <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model name" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={ai?.hasKey ? 'API key saved' : 'API key'}
                />
                <div className="row">
                  <button className="primary" onClick={() => void saveAi()}>
                    Save AI settings
                  </button>
                  <button className="danger" onClick={() => send({ type: 'task.stop' })}>
                    Stop task
                  </button>
                </div>
                <p className="muted">{ai?.configured ? 'AI ready · ' + ai.model : 'AI mode is off'} · Top Control v{APP_VERSION}</p>
              </div>
            ) : null}
            <div className="chip-row" aria-label="Quick tasks">
              <button
                className={'chip ' + (showAi ? 'on' : '')}
                onClick={() => setShowAi((value) => !value)}
                aria-label="AI settings"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <Icon name="spark" />
                <span>{ai?.configured ? `AI · ${shortModelName(ai.model)}` : 'AI Off · Set up'}</span>
              </button>
              {QUICK_TASKS.map((chip) => (
                <button key={chip.text} className="chip" onClick={() => runTask(chip.text)}>
                  {chip.label}
                </button>
              ))}
              {recentTasks
                .filter((text) => !QUICK_TASKS.some((chip) => chip.text === text))
                .map((text) => (
                  <button key={'recent-' + text} className="chip recent" onClick={() => runTask(text)}>
                    {text}
                  </button>
                ))}
            </div>
            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault()
                runTask(taskText)
              }}
            >
              <input
                value={taskText}
                onChange={(event) => setTaskText(event.target.value)}
                placeholder="Run a task on your PC…"
                aria-label="Run a task on your PC"
              />
              <button type="submit" className="send-btn" aria-label="Run" disabled={!taskText.trim()}>
                <Icon name="send" />
              </button>
            </form>
          </div>
        </section>
      ) : null}

      {tab === 'controls' ? (
        <section className="pane controls-pane">
          <div className="card media-card">
            <div className="media-deck">
              <button className="media-side" onClick={() => send({ type: 'media', action: 'prev' })} aria-label="Previous">
                <Icon name="prev" />
              </button>
              <button
                className="media-play"
                onClick={() => send({ type: 'media', action: 'playpause' })}
                aria-label="Play or pause"
              >
                <Icon name="play" />
              </button>
              <button className="media-side" onClick={() => send({ type: 'media', action: 'next' })} aria-label="Next">
                <Icon name="next" />
              </button>
            </div>
            <div className="volume-row">
              <button onClick={() => send({ type: 'media', action: 'mute' })}>
                <Icon name="mute" />
                <span>Mute</span>
              </button>
              <button onClick={() => send({ type: 'media', action: 'voldown' })} aria-label="Volume down">
                <Icon name="voldown" />
              </button>
              <button onClick={() => send({ type: 'media', action: 'volup' })} aria-label="Volume up">
                <Icon name="volup" />
              </button>
            </div>
          </div>

          <div className="tile-grid">
            {TILES.map((tile) => (
              <button key={tile.label} className={'tile ' + (tile.tone ?? '')} onClick={() => tile.run()}>
                <span className="tile-icon">
                  <Icon name={tile.icon} />
                </span>
                <span className="tile-label">{tile.label}</span>
              </button>
            ))}
          </div>

          <button className="more-toggle" onClick={() => setShowMore((value) => !value)} aria-expanded={showMore}>
            {showMore ? 'Fewer keys' : 'More keys'}
          </button>
          {showMore ? (
            <div className="more-grid">
              <button onClick={() => send({ type: 'key.combo', combo: 'esc' })}>Esc</button>
              <button onClick={() => send({ type: 'key.combo', combo: 'enter' })}>Enter</button>
              <button onClick={() => send({ type: 'key.tap', key: 'nextTab' })}>Next tab</button>
              <button onClick={() => send({ type: 'key.tap', key: 'prevTab' })}>Prev tab</button>
              <button onClick={() => send({ type: 'key.tap', key: 'nextSlide' })}>Next slide</button>
              <button onClick={() => send({ type: 'key.tap', key: 'prevSlide' })}>Prev slide</button>
              <button onClick={() => send({ type: 'key.tap', key: 'screenshot' })}>Screenshot</button>
              <button onClick={() => send({ type: 'key.tap', key: 'altTab' })}>Switch window</button>
              <button className="danger" onClick={() => runTask('restart')}>
                Restart
              </button>
              <button className="danger" onClick={() => runTask('shutdown')}>
                Shut down
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'drop' ? (
        <section className="pane drop-pane">
          <div className="card">
            <div className="card-head">
              <strong>Clipboard</strong>
            </div>
            <textarea
              className="clip-box"
              value={clip}
              onChange={(event) => setClip(event.target.value)}
              placeholder="Clipboard text"
              rows={3}
            />
            <div className="row">
              <button className="tactile" onClick={() => send({ type: 'clipboard.pull' })}>
                <Icon name="pull" />
                Pull from PC
              </button>
              <button className="tactile primary" onClick={() => send({ type: 'clipboard.push', text: clip })}>
                <Icon name="push" />
                Send to PC
              </button>
            </div>
            {history.length > 0 ? (
              <div className="history-list">
                {history.slice(0, 4).map((entry) => (
                  <button key={entry.id} className="history" onClick={() => setClip(entry.text)}>
                    {entry.text}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="card">
            <div className="card-head">
              <strong>Files</strong>
              <button className="mini-btn" onClick={() => void refreshFiles()} aria-label="Refresh files">
                <Icon name="refresh" />
              </button>
            </div>
            <label className="dropzone">
              <Icon name="upload" />
              <span>Upload to PC Downloads</span>
              <input type="file" onChange={(event) => void uploadToDownloads(event.target.files)} />
            </label>
            <div className="seg">
              {FOLDERS.map((item) => (
                <button key={item} className={folder === item ? 'on' : ''} onClick={() => setFolder(item)}>
                  {item}
                </button>
              ))}
            </div>
            {files.length === 0 ? <p className="muted">No recent files in {folder}.</p> : null}
            <div className="file-list">
              {files.map((item) => (
                <div key={item.folder + '-' + item.name} className="file-row">
                  <span className="app-glyph">
                    <Icon name="file" />
                  </span>
                  <div className="window-meta">
                    <strong>{item.name}</strong>
                    <span>{Math.max(1, Math.round(item.size / 1024))} KB</span>
                  </div>
                  <button className="mini-btn" onClick={() => void openOnPc(item)} aria-label={'Open ' + item.name + ' on PC'}>
                    <Icon name="external" />
                  </button>
                  <a
                    className="mini-btn"
                    aria-label={'Download ' + item.name}
                    href={
                      '/api/files/download?folder=' +
                      encodeURIComponent(item.folder) +
                      '&name=' +
                      encodeURIComponent(item.name) +
                      '&session=' +
                      encodeURIComponent(session)
                    }
                  >
                    <Icon name="download" />
                  </a>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <strong>Shelf</strong>
              <label className="mini-btn upload-mini" aria-label="Upload photos or files">
                <Icon name="plus" />
                <input type="file" multiple onChange={(event) => void uploadFiles(event.target.files)} />
              </label>
            </div>
            {shelf.length === 0 ? <p className="muted">No files yet.</p> : null}
            <div className="file-list">
              {shelf.map((item) => (
                <a key={item.id} className="file-row" href={'/api/shelf/' + item.id + '?session=' + encodeURIComponent(session)}>
                  <span className="app-glyph">
                    <Icon name="file" />
                  </span>
                  <div className="window-meta">
                    <strong>{item.name}</strong>
                    <span>
                      {item.source} · {Math.max(1, Math.round(item.size / 1024))} KB
                    </span>
                  </div>
                  <span className="mini-btn">
                    <Icon name="download" />
                  </span>
                </a>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <nav className="dock" aria-label="Tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={tab === item.id ? 'active' : ''}
            onClick={() => setTab(item.id)}
            aria-current={tab === item.id ? 'page' : undefined}
          >
            <span className="dock-icon">
              <Icon name={item.icon} />
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {zoomUrl ? (
        <button className="zoom" onClick={() => setZoomUrl(null)}>
          <img src={zoomUrl} alt="Fullscreen PC screenshot" />
        </button>
      ) : null}
    </main>
  )
}
