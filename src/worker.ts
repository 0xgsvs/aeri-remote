// Worker: keeps a WebSocket connection to Aeri's local remote control, mirrors its state to the
// panel and status bar, fetches the current track's cover as a data URL, and forwards commands.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  AERI_SETUP_HINT,
  createAeriClient,
  DEFAULT_AERI_URL,
  isAeriCommand,
  isAllowedCoverUrl,
  type AeriClient
} from './aeri'
import type {
  AeriBrowse,
  AeriBrowseInput,
  AeriCommand,
  AeriConnection,
  AeriCover,
  AeriLyrics,
  AeriLyricsInput,
  AeriSearch,
  AeriSearchInput,
  AeriSnapshot,
  AeriViewState
} from './protocol'
import { fetchLyrics } from './lyrics'
import { fetchBrowse, fetchSearch } from './search'

const MAX_STATUS_TEXT = 64
const MAX_TOOLTIP = 256
const MAX_COVER_BYTES = 160 * 1024
const MAX_COVER_CACHE = 24
const MAX_LYRICS_CACHE = 16
const MAX_SEARCH_CACHE = 16
const MAX_BROWSE_CACHE = 16

let client: AeriClient | null = null
let view: AeriViewState = { connection: 'connecting', error: null, snapshot: null }
let cover: AeriCover = { id: null, url: null, dataUrl: null }
let coverRequestSeq = 0
let coverAbort: AbortController | null = null
const coverCache = new Map<string, string>()
const lyricsCache = new Map<string, AeriLyrics>()
const lyricsInFlight = new Map<string, Promise<AeriLyrics>>()
const searchCache = new Map<string, AeriSearch>()
const searchInFlight = new Map<string, Promise<AeriSearch>>()
const browseCache = new Map<string, AeriBrowse>()
const browseInFlight = new Map<string, Promise<AeriBrowse>>()
let lastStatusSig = ''

function env(): Record<string, string | undefined> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process
  return proc?.env ?? {}
}

function logText(orca: OrcaWorkerApi | null, message: string): void {
  if (orca) {
    try {
      orca.log(message)
    } catch {
      // logging must never break the worker
    }
  }
}

function setView(orca: OrcaWorkerApi, next: AeriViewState): void {
  view = next
  orca.panels.post('aeri.state', view)
  updateStatusBar(orca)
}

function setCover(orca: OrcaWorkerApi, next: AeriCover): void {
  if (
    cover.id === next.id &&
    cover.url === next.url &&
    cover.dataUrl === next.dataUrl
  ) {
    return
  }
  cover = next
  orca.panels.post('aeri.cover', cover)
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

function updateStatusBar(orca: OrcaWorkerApi): void {
  const snapshot = view.snapshot
  let text = 'aeri'
  let tooltip = 'Aeri'
  let icon: 'play' | 'pause' | 'plug' | 'refresh' = 'play'
  let tone: 'neutral' | 'accent' | 'warning' = 'neutral'

  if (view.connection === 'connected') {
    if (snapshot && snapshot.title) {
      text = `${snapshot.playing ? '♪ ' : '‖ '}${truncate(snapshot.title, MAX_STATUS_TEXT - 2)}`
      const details = [snapshot.artist, snapshot.album].filter(Boolean).join(' — ')
      tooltip = `${snapshot.title}${details ? `\n${details}` : ''}\nClick to play or pause`
      icon = snapshot.playing ? 'play' : 'pause'
      tone = snapshot.playing ? 'accent' : 'neutral'
    } else {
      text = 'aeri'
      tooltip = 'Aeri: nothing playing'
      icon = 'play'
      tone = 'neutral'
    }
  } else if (view.connection === 'connecting') {
    text = 'aeri …'
    tooltip = 'Connecting to Aeri remote control'
    icon = 'refresh'
    tone = 'neutral'
  } else {
    text = 'aeri off'
    tooltip = `${view.error || `Aeri remote control is not reachable at ${DEFAULT_AERI_URL}.`}\n${AERI_SETUP_HINT}`
    icon = 'plug'
    tone = 'warning'
  }

  tooltip = truncate(tooltip, MAX_TOOLTIP)
  const sig = `${text}|${tooltip}|${icon}|${tone}`
  if (sig === lastStatusSig) return
  lastStatusSig = sig
  try {
    void orca.host
      .call('statusBar.update', { id: 'aeri', text, tooltip, icon, tone })
      .catch(() => {})
  } catch {
    // status bar is optional (e.g. browser clients)
  }
}

function cacheCover(url: string, dataUrl: string): void {
  if (coverCache.size >= MAX_COVER_CACHE) {
    const oldest = coverCache.keys().next().value
    if (oldest !== undefined) coverCache.delete(oldest)
  }
  coverCache.set(url, dataUrl)
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function fetchCover(url: string): Promise<string | null> {
  if (!isAllowedCoverUrl(url)) return null
  const cached = coverCache.get(url)
  if (cached) {
    coverCache.delete(url)
    coverCache.set(url, cached)
    return cached
  }

  const controller = new AbortController()
  coverAbort?.abort()
  coverAbort = controller
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return null
    const type = (response.headers.get('content-type') || 'image/jpeg').split(';')[0].trim()
    if (!/^image\/(jpeg|png|webp|gif|avif)$/i.test(type)) return null
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_COVER_BYTES) return null
    const dataUrl = `data:${type};base64,${bytesToBase64(new Uint8Array(buffer))}`
    cacheCover(url, dataUrl)
    return dataUrl
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    if (coverAbort === controller) coverAbort = null
  }
}

function refreshCover(orca: OrcaWorkerApi, snapshot: AeriSnapshot): void {
  const id = snapshot.id
  const url = snapshot.cover_url
  if (cover.id === id && cover.url === url) return
  const seq = ++coverRequestSeq
  if (coverAbort) {
    coverAbort.abort()
    coverAbort = null
  }
  const empty: AeriCover = { id, url, dataUrl: null }
  if (!id || !url || !isAllowedCoverUrl(url)) {
    setCover(orca, empty)
    return
  }
  const cached = coverCache.get(url)
  if (cached) {
    coverCache.delete(url)
    coverCache.set(url, cached)
    setCover(orca, { id, url, dataUrl: cached })
    return
  }
  setCover(orca, empty)
  void fetchCover(url).then((dataUrl) => {
    if (seq !== coverRequestSeq || !dataUrl) return
    if (view.snapshot?.id === id && view.snapshot.cover_url === url) {
      setCover(orca, { id, url, dataUrl })
    }
  })
}

function sendCommand(command: AeriCommand): boolean {
  return client?.send(command) ?? false
}

function lyricsCacheKey(input: AeriLyricsInput): string {
  const id = typeof input.id === 'string' && input.id ? input.id : ''
  return [
    id,
    String(input.title || '').trim().toLowerCase(),
    String(input.artist || '').trim().toLowerCase(),
    typeof input.duration === 'number' ? Math.round(input.duration) : 0
  ].join('|')
}

async function getLyrics(input: AeriLyricsInput): Promise<AeriLyrics> {
  const key = lyricsCacheKey(input)
  const cached = lyricsCache.get(key)
  if (cached) {
    lyricsCache.delete(key)
    lyricsCache.set(key, cached)
    return cached
  }
  const pending = lyricsInFlight.get(key)
  if (pending) return pending
  const job = fetchLyrics(input)
    .then((result) => {
      if (lyricsCache.size >= MAX_LYRICS_CACHE) {
        const oldest = lyricsCache.keys().next().value
        if (oldest !== undefined) lyricsCache.delete(oldest)
      }
      lyricsCache.set(key, result)
      return result
    })
    .finally(() => {
      lyricsInFlight.delete(key)
    })
  lyricsInFlight.set(key, job)
  return job
}

function searchQueryKey(input: AeriSearchInput): string {
  return typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''
}

async function getSearch(input: AeriSearchInput): Promise<AeriSearch> {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query) return { query: '', songs: [], albums: [], artists: [], playlists: [], error: null }
  const key = searchQueryKey(input)
  const cached = searchCache.get(key)
  if (cached) {
    searchCache.delete(key)
    searchCache.set(key, cached)
    return cached
  }
  const pending = searchInFlight.get(key)
  if (pending) return pending
  const job = fetchSearch({ query })
    .then((result) => {
      if (searchCache.size >= MAX_SEARCH_CACHE) {
        const oldest = searchCache.keys().next().value
        if (oldest !== undefined) searchCache.delete(oldest)
      }
      searchCache.set(key, result)
      return result
    })
    .finally(() => {
      searchInFlight.delete(key)
    })
  searchInFlight.set(key, job)
  return job
}

function browseKind(kind: unknown): 'album' | 'artist' | 'playlist' | 'songs' | 'discography' {
  return kind === 'artist' || kind === 'songs' || kind === 'discography' || kind === 'playlist'
    ? kind
    : 'album'
}

function browseKey(input: AeriBrowseInput): string {
  const kind = browseKind(input?.kind)
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  const params = typeof input?.params === 'string' ? input.params : ''
  return `${kind}:${id}:${params}`
}

async function getBrowse(input: AeriBrowseInput): Promise<AeriBrowse> {
  const kind = browseKind(input?.kind)
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  const params = typeof input?.params === 'string' && input.params ? input.params : null
  if (!id) {
    const title =
      kind === 'artist'
        ? 'Artist'
        : kind === 'songs'
          ? 'Songs'
          : kind === 'discography'
            ? 'Albums'
            : kind === 'playlist'
              ? 'Playlist'
              : 'Album'
    return {
      kind,
      id: '',
      title,
      subtitle: null,
      artist: null,
      artistId: null,
      tracks: [],
      albumSections: [],
      allSongs: null,
      error: 'Missing album, artist or songs id.'
    }
  }
  const key = browseKey(input)
  const cached = browseCache.get(key)
  if (cached) {
    browseCache.delete(key)
    browseCache.set(key, cached)
    return cached
  }
  const pending = browseInFlight.get(key)
  if (pending) return pending
  const job = fetchBrowse({ kind, id, params })
    .then((result) => {
      if (browseCache.size >= MAX_BROWSE_CACHE) {
        const oldest = browseCache.keys().next().value
        if (oldest !== undefined) browseCache.delete(oldest)
      }
      browseCache.set(key, result)
      return result
    })
    .finally(() => {
      browseInFlight.delete(key)
    })
  browseInFlight.set(key, job)
  return job
}

function commandOrMessage(command: AeriCommand): string | undefined {
  if (sendCommand(command)) return undefined
  return 'Aeri remote control is not connected. Open Aeri → Settings → Connections → Stream Deck.'
}

export default function activate(orca: OrcaWorkerApi): void {
  view = { connection: 'connecting', error: null, snapshot: null }
  cover = { id: null, url: null, dataUrl: null }
  coverRequestSeq = 0
  coverAbort = null
  coverCache.clear()
  lyricsCache.clear()
  lyricsInFlight.clear()
  searchCache.clear()
  searchInFlight.clear()
  browseCache.clear()
  browseInFlight.clear()
  lastStatusSig = ''
  client = null

  orca.panels.handle('aeri.state', () => view)
  orca.panels.handle('aeri.cover', () => cover)
  orca.panels.handle('aeri.lyrics', (input) => getLyrics(input))
  orca.panels.handle('aeri.search', (input) => getSearch(input))
  orca.panels.handle('aeri.browse', (input) => getBrowse(input))
  orca.panels.handle('aeri.command', (command) => {
    if (!isAeriCommand(command)) return { sent: false }
    return { sent: sendCommand(command) }
  })
  orca.panels.handle('aeri.reconnect', () => {
    client?.reconnect()
    return { ok: true as const }
  })

  orca.commands.register('aeri.toggle', () => commandOrMessage({ cmd: 'toggle' }))
  orca.commands.register('aeri.next', () => commandOrMessage({ cmd: 'next' }))
  orca.commands.register('aeri.prev', () => commandOrMessage({ cmd: 'prev' }))
  orca.commands.register('aeri.like', () => commandOrMessage({ cmd: 'like' }))
  orca.commands.register('aeri.dislike', () => commandOrMessage({ cmd: 'dislike' }))
  orca.commands.register('aeri.shuffle', () => commandOrMessage({ cmd: 'shuffle' }))
  orca.commands.register('aeri.repeat', () => commandOrMessage({ cmd: 'repeat' }))
  orca.commands.register('aeri.volumeUp', () => commandOrMessage({ cmd: 'volume_up' }))
  orca.commands.register('aeri.volumeDown', () => commandOrMessage({ cmd: 'volume_down' }))

  const environment = env()
  const explicitUrl = environment.AERI_REMOTE_URL
  const testWithoutUrl =
    Boolean(environment.ORCA_PLUGIN_TEST_ROOT || environment.ORCA_PLUGIN_CHECK_PANELS) &&
    !explicitUrl

  if (testWithoutUrl) {
    // Plugin checks/tests must not depend on the user's running Aeri; worker tests that exercise
    // the socket set AERI_REMOTE_URL explicitly.
    view = { connection: 'disconnected', error: null, snapshot: null }
    updateStatusBar(orca)
    return
  }

  let previousConnection: AeriConnection | null = null
  client = createAeriClient(explicitUrl || DEFAULT_AERI_URL, {
    log: (message) => logText(orca, message),
    onStatus(connection, error) {
      if (previousConnection !== connection) {
        if (connection === 'connected') logText(orca, 'Aeri connected')
        else if (connection === 'disconnected') logText(orca, 'Aeri disconnected')
        previousConnection = connection
      }
      setView(orca, { connection, error, snapshot: view.snapshot })
    },
    onSnapshot(snapshot) {
      setView(orca, { connection: 'connected', error: null, snapshot })
      refreshCover(orca, snapshot)
    }
  })
}

/** Orca awaits this before stopping the worker (up to 2 s). */
export function deactivate(): void {
  coverRequestSeq++
  if (coverAbort) {
    coverAbort.abort()
    coverAbort = null
  }
  client?.stop()
  client = null
  lyricsInFlight.clear()
  searchInFlight.clear()
  browseInFlight.clear()
}
