// Types shared by the panel script and worker, plus declarations that type plugin.request.

export type AeriRepeat = 'off' | 'all' | 'one'

export type AeriQueueItem = {
  index: number
  id: string
  title: string
  artist: string
  cover_url: string | null
  duration: number | null
}

export type AeriSnapshot = {
  id: string | null
  index: number | null
  title: string
  artist: string
  album: string | null
  cover_url: string | null
  playing: boolean
  liked: boolean
  disliked: boolean
  repeat: AeriRepeat
  shuffle: boolean
  volume: number
  position: number
  duration: number
  up_next: AeriQueueItem[]
}

export type AeriConnection = 'connecting' | 'connected' | 'disconnected'

export type AeriViewState = {
  connection: AeriConnection
  error: string | null
  snapshot: AeriSnapshot | null
}

export type AeriCover = {
  id: string | null
  url: string | null
  dataUrl: string | null
}

export type AeriCommand =
  | { cmd: 'toggle' | 'next' | 'prev' | 'volume_up' | 'volume_down' | 'shuffle' }
  | { cmd: 'like' | 'dislike'; value?: boolean }
  | { cmd: 'repeat'; value?: AeriRepeat }
  | { cmd: 'set_volume'; value: number }
  | { cmd: 'seek'; value: number }
  | { cmd: 'jump'; value: number; id?: string }
  | { cmd: 'enqueue'; value: string; next?: boolean }
  | { cmd: 'remove'; value: number; id?: string }
  | { cmd: 'move'; value: number; to: number; id?: string }

export type AeriLyricLine = {
  time: number | null
  text: string
}

export type AeriLyrics = {
  id: string | null
  found: boolean
  synced: boolean
  source: 'lrclib' | null
  lines: AeriLyricLine[]
  error: string | null
}

export type AeriLyricsInput = {
  id: string | null
  title: string
  artist: string
  album: string | null
  duration: number
}

export type AeriSearchTrack = {
  id: string
  title: string
  artist: string
  album: string | null
  duration: number | null
}

export type AeriSearch = {
  query: string
  results: AeriSearchTrack[]
  error: string | null
}

export type AeriSearchInput = {
  query: string
}

declare module 'orca' {
  interface PluginRequests {
    'aeri.state': { output: AeriViewState }
    'aeri.cover': { output: AeriCover }
    'aeri.lyrics': { input: AeriLyricsInput; output: AeriLyrics }
    'aeri.search': { input: AeriSearchInput; output: AeriSearch }
    'aeri.command': { input: AeriCommand; output: { sent: boolean } }
    'aeri.reconnect': { output: { ok: true } }
  }
  interface PluginPanelEvents {
    'aeri.state': AeriViewState
    'aeri.cover': AeriCover
  }
}
