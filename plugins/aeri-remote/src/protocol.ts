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

export type AeriLyricWord = {
  start: number
  end: number
  text: string
}

export type AeriLyricLine = {
  time: number | null
  text: string
  end?: number | null
  words?: AeriLyricWord[]
  translation?: string | null
  romanization?: string | null
}

export type AeriLyrics = {
  id: string | null
  found: boolean
  synced: boolean
  wordSynced?: boolean
  source: 'aeri' | 'lrclib' | null
  provider?: string | null
  language?: string | null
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
  artistId: string | null
  album: string | null
  albumId: string | null
  duration: number | null
}

export type AeriSearchCard = {
  id: string
  title: string
  subtitle: string
}

export type AeriSearch = {
  query: string
  songs: AeriSearchTrack[]
  albums: AeriSearchCard[]
  artists: AeriSearchCard[]
  playlists: AeriSearchCard[]
  error: string | null
}

export type AeriSearchInput = {
  query: string
}

export type AeriBrowseKind = 'album' | 'artist' | 'playlist' | 'songs' | 'discography'

export type AeriBrowseInput = {
  kind: AeriBrowseKind
  id: string
  params?: string | null
}

export type AeriSearchAlbumSection = {
  title: string
  items: AeriSearchCard[]
  more: { id: string; params: string | null } | null
}

export type AeriBrowse = {
  kind: AeriBrowseKind
  id: string
  title: string
  subtitle: string | null
  artist: string | null
  artistId: string | null
  tracks: AeriSearchTrack[]
  albumSections: AeriSearchAlbumSection[]
  allSongs: { id: string; params: string | null } | null
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'aeri.state': { output: AeriViewState }
    'aeri.cover': { output: AeriCover }
    'aeri.lyrics': { input: AeriLyricsInput; output: AeriLyrics }
    'aeri.search': { input: AeriSearchInput; output: AeriSearch }
    'aeri.browse': { input: AeriBrowseInput; output: AeriBrowse }
    'aeri.command': { input: AeriCommand; output: { sent: boolean } }
    'aeri.reconnect': { output: { ok: true } }
  }
  interface PluginPanelEvents {
    'aeri.state': AeriViewState
    'aeri.cover': AeriCover
  }
}
