// Client for Aeri's opt-in local remote control WebSocket (Settings -> Connections -> Stream Deck).
// No Node imports: uses the WebSocket global provided by the worker runtime, so the same file runs in
// Node and in Orca's worker process.
import type {
  AeriCommand,
  AeriQueueItem,
  AeriRepeat,
  AeriSnapshot
} from './protocol'

export const DEFAULT_AERI_URL = 'ws://127.0.0.1:26540'
export const AERI_SETUP_HINT =
  'Open Aeri, go to Settings → Connections, turn on Stream Deck, and make sure Aeri is running.'

// Aeri reports cover art URLs from YouTube's image hosts. Keep the worker from becoming a
// general-purpose image fetcher.
const COVER_HOST = /^https:\/\/([a-z0-9-]+\.)*(googleusercontent\.com|ggpht\.com|ytimg\.com)\//i

export function isAllowedCoverUrl(url: unknown): url is string {
  return typeof url === 'string' && COVER_HOST.test(url)
}

export type AeriConnection = 'connecting' | 'connected' | 'disconnected'

export type AeriClientHandlers = {
  onStatus(status: AeriConnection, error: string | null): void
  onSnapshot(snapshot: AeriSnapshot): void
  log?(message: string): void
}

export type AeriClient = {
  send(command: AeriCommand): boolean
  reconnect(): void
  stop(): void
  status(): AeriConnection
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function parseQueueItem(raw: unknown): AeriQueueItem | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.id !== 'string' || typeof o.index !== 'number' || !Number.isFinite(o.index)) {
    return null
  }
  return {
    index: o.index,
    id: o.id,
    title: typeof o.title === 'string' ? o.title : '',
    artist: typeof o.artist === 'string' ? o.artist : '',
    cover_url: stringOrNull(o.cover_url),
    duration:
      typeof o.duration === 'number' && Number.isFinite(o.duration) ? o.duration : null
  }
}

function parseRepeat(value: unknown): AeriRepeat {
  return value === 'all' || value === 'one' ? value : 'off'
}

/** Parse the JSON text frame Aeri sends on connect and on every change. */
export function parseSnapshot(raw: unknown): AeriSnapshot | null {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  const upNext = Array.isArray(o.up_next)
    ? o.up_next.map(parseQueueItem).filter((item): item is AeriQueueItem => item !== null)
    : []
  return {
    id: stringOrNull(o.id),
    index:
      typeof o.index === 'number' && Number.isFinite(o.index) ? o.index : null,
    title: typeof o.title === 'string' ? o.title : '',
    artist: typeof o.artist === 'string' ? o.artist : '',
    album: stringOrNull(o.album),
    cover_url: stringOrNull(o.cover_url),
    playing: o.playing === true,
    liked: o.liked === true,
    disliked: o.disliked === true,
    repeat: parseRepeat(o.repeat),
    shuffle: o.shuffle === true,
    volume: finiteNumber(o.volume, 1),
    position: finiteNumber(o.position, 0),
    duration: finiteNumber(o.duration, 0),
    up_next: upNext
  }
}

export function isAeriCommand(value: unknown): value is AeriCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const cmd = (value as { cmd?: unknown }).cmd
  return (
    typeof cmd === 'string' &&
    [
      'toggle',
      'next',
      'prev',
      'volume_up',
      'volume_down',
      'like',
      'dislike',
      'shuffle',
      'repeat',
      'set_volume',
      'seek',
      'jump',
      'enqueue',
      'remove',
      'move'
    ].includes(cmd)
  )
}

/**
 * Connect to Aeri and keep reconnecting while the plugin runs. Aeri's socket is loopback only
 * and refuses browser Origin headers; Node's WebSocket does not send one.
 */
export function createAeriClient(url: string, handlers: AeriClientHandlers): AeriClient {
  let socket: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let currentStatus: AeriConnection = 'disconnected'
  let lastLoggedError: string | null = null
  let attempt = 0

  const log = (message: string): void => {
    if (handlers.log) handlers.log(message)
  }

  const setStatus = (status: AeriConnection, error: string | null): void => {
    currentStatus = status
    if (status === 'disconnected') {
      const message = error || `Aeri remote control is not reachable at ${url}. ${AERI_SETUP_HINT}`
      if (message !== lastLoggedError) {
        lastLoggedError = message
        log(`Aeri disconnected: ${message}`)
      }
    } else if (status === 'connected') {
      lastLoggedError = null
    }
    handlers.onStatus(status, status === 'disconnected' ? error || `Not reachable at ${url}` : null)
  }

  const clearReconnect = (): void => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const scheduleReconnect = (): void => {
    if (stopped) return
    clearReconnect()
    const delay = Math.min(5000, 1000 + attempt * 500)
    attempt++
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (!stopped) connect()
    }, delay)
  }

  const connect = (): void => {
    if (stopped) return
    clearReconnect()
    if (socket) {
      try {
        socket.close()
      } catch {
        // ignore
      }
      socket = null
    }
    setStatus('connecting', null)
    let opened = false
    try {
      socket = new WebSocket(url)
    } catch (error) {
      setStatus('disconnected', error instanceof Error ? error.message : String(error))
      scheduleReconnect()
      return
    }
    const active = socket
    active.onopen = () => {
      if (stopped || active !== socket) return
      opened = true
      attempt = 0
      setStatus('connected', null)
    }
    active.onmessage = (event: MessageEvent) => {
      if (stopped || active !== socket) return
      if (typeof event.data !== 'string') return
      const snapshot = parseSnapshot(event.data)
      if (snapshot) handlers.onSnapshot(snapshot)
    }
    active.onclose = () => {
      if (active !== socket) return
      socket = null
      if (stopped) return
      const reason = opened
        ? `Aeri closed the remote control connection at ${url}. ${AERI_SETUP_HINT}`
        : `Aeri remote control is not reachable at ${url}. ${AERI_SETUP_HINT}`
      setStatus('disconnected', reason)
      scheduleReconnect()
    }
    active.onerror = () => {
      // onclose follows; keeping the error handler avoids an uncaught error event.
    }
  }

  connect()

  return {
    send(command: AeriCommand): boolean {
      if (!socket || socket.readyState !== 1) return false
      try {
        socket.send(JSON.stringify(command))
        return true
      } catch {
        return false
      }
    },
    reconnect(): void {
      if (stopped) return
      attempt = 0
      connect()
    },
    stop(): void {
      stopped = true
      clearReconnect()
      const active = socket
      socket = null
      if (active) {
        try {
          active.close()
        } catch {
          // ignore
        }
      }
    },
    status(): AeriConnection {
      return currentStatus
    }
  }
}
