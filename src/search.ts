// YouTube Music search and album/artist pages through its public InnerTube web endpoint
// (no account/sign-in needed).
import type {
  AeriBrowse,
  AeriBrowseInput,
  AeriBrowseKind,
  AeriSearch,
  AeriSearchAlbumSection,
  AeriSearchCard,
  AeriSearchInput,
  AeriSearchTrack
} from './protocol'

const YTM_BASE = 'https://music.youtube.com/youtubei/v1'
const YTM_CLIENT_VERSION = '1.20250101.00.00'
const REQUEST_TIMEOUT_MS = 8000
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const CLOCK = /^\d{1,3}(?::\d{2}){1,2}$/

// YouTube Music's search filters, matching the chips on music.youtube.com.
const SEARCH_FILTERS = {
  songs: 'EgWKAQIIAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D',
  albums: 'EgWKAQIYAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D',
  artists: 'EgWKAQIgAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D',
  playlists: 'EgeKAQQoADgBahIQAxAEEAkQDhAKEAUQERAQEBU%3D'
} as const

type TextRun = {
  text: string
  browseId: string | null
  pageType: string | null
  params: string | null
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function runsOf(text: unknown): TextRun[] {
  const value = asRecord(text)
  if (!value) return []
  if (Array.isArray(value.runs)) {
    return value.runs
      .map((raw) => {
        const run = asRecord(raw)
        if (!run) return null
        const endpoint = asRecord(run.navigationEndpoint)
        const browse = asRecord(endpoint?.browseEndpoint)
        const configs = asRecord(browse?.browseEndpointContextSupportedConfigs)
        const musicConfig = asRecord(configs?.browseEndpointContextMusicConfig)
        return {
          text: typeof run.text === 'string' ? run.text : '',
          browseId: typeof browse?.browseId === 'string' ? browse.browseId : null,
          pageType: typeof musicConfig?.pageType === 'string' ? musicConfig.pageType : null,
          params: typeof browse?.params === 'string' ? browse.params : null
        }
      })
      .filter((run): run is TextRun => run !== null)
  }
  if (typeof value.simpleText === 'string') {
    return [{ text: value.simpleText, browseId: null, pageType: null, params: null }]
  }
  return []
}

function runsText(text: unknown): string {
  return runsOf(text)
    .map((run) => run.text)
    .join('')
    .trim()
}

function flexColumns(row: JsonRecord): TextRun[][] {
  return asArray(row.flexColumns).map((column) => {
    const renderer = asRecord(asRecord(column)?.musicResponsiveListItemFlexColumnRenderer)
    return runsOf(renderer?.text)
  })
}

function fixedColumnTexts(row: JsonRecord): string[] {
  return asArray(row.fixedColumns)
    .map((column) => {
      const renderer = asRecord(asRecord(column)?.musicResponsiveListItemFixedColumnRenderer)
      return runsText(renderer?.text)
    })
    .filter(Boolean)
}

function findVideoId(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findVideoId(item)
      if (found) return found
    }
    return null
  }
  const record = node as JsonRecord
  if (typeof record.videoId === 'string' && VIDEO_ID.test(record.videoId)) return record.videoId
  for (const value of Object.values(record)) {
    const found = findVideoId(value)
    if (found) return found
  }
  return null
}

function parseClock(text: string): number | null {
  const trimmed = text.trim()
  if (!CLOCK.test(trimmed)) return null
  const parts = trimmed.split(':').map((part) => Number(part))
  if (parts.length < 2 || parts.some((part) => !Number.isFinite(part))) return null
  return parts.reduce((total, part) => total * 60 + part, 0)
}

function collectRenderers(node: unknown, key: string, out: JsonRecord[]): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectRenderers(item, key, out)
    return
  }
  const record = node as JsonRecord
  const renderer = record[key]
  if (renderer && typeof renderer === 'object' && !Array.isArray(renderer)) {
    out.push(renderer as JsonRecord)
  }
  for (const value of Object.values(record)) collectRenderers(value, key, out)
}

function firstRenderer(node: unknown, key: string): JsonRecord | null {
  const out: JsonRecord[] = []
  collectRenderers(node, key, out)
  return out[0] || null
}

function searchRows(body: unknown): JsonRecord[] {
  const rows: JsonRecord[] = []
  collectRenderers(body, 'musicResponsiveListItemRenderer', rows)
  return rows
}

function browseEndpointOf(node: unknown): { id: string; pageType: string | null; params: string | null } | null {
  const record = asRecord(node)
  const endpoint = asRecord(record?.browseEndpoint)
  if (!endpoint) return null
  const id = typeof endpoint.browseId === 'string' ? endpoint.browseId : ''
  if (!id) return null
  const configs = asRecord(endpoint.browseEndpointContextSupportedConfigs)
  const musicConfig = asRecord(configs?.browseEndpointContextMusicConfig)
  return {
    id,
    pageType: typeof musicConfig?.pageType === 'string' ? musicConfig.pageType : null,
    params: typeof endpoint.params === 'string' ? endpoint.params : null
  }
}

function runBrowse(run: TextRun | undefined): string | null {
  return run && run.browseId ? run.browseId : null
}

function parseSongRow(row: JsonRecord): AeriSearchTrack | null {
  const columns = flexColumns(row)
  if (columns.length === 0) return null
  const title = runsText({ runs: columns[0] })
  if (!title) return null
  const id = findVideoId(row)
  if (!id) return null

  const metaRuns = columns[1] || []
  const meta = runsText({ runs: metaRuns })
  const parts = meta
    .split(/\s*•\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
  let duration: number | null = null
  if (parts.length > 0 && CLOCK.test(parts[parts.length - 1])) {
    duration = parseClock(parts.pop() as string)
  }
  const artist = parts[0] || 'Unknown artist'
  const album = parts.length > 1 ? parts.slice(1).join(' • ') : null

  let artistId: string | null = null
  let albumId: string | null = null
  for (const run of metaRuns) {
    if (!run.browseId) continue
    if (!artistId && run.pageType === 'MUSIC_PAGE_TYPE_ARTIST') artistId = run.browseId
    if (
      !albumId &&
      (run.pageType === 'MUSIC_PAGE_TYPE_ALBUM' || run.pageType === 'MUSIC_PAGE_TYPE_AUDIOBOOK')
    ) {
      albumId = run.browseId
    }
  }
  return { id, title, artist, artistId, album, albumId, duration }
}

function parseSongRows(body: unknown): AeriSearchTrack[] {
  const seen = new Set<string>()
  const out: AeriSearchTrack[] = []
  for (const row of searchRows(body)) {
    const track = parseSongRow(row)
    if (!track || seen.has(track.id)) continue
    seen.add(track.id)
    out.push(track)
    if (out.length >= 20) break
  }
  return out
}

function parseCardRows(body: unknown, kinds: string[]): AeriSearchCard[] {
  const seen = new Set<string>()
  const out: AeriSearchCard[] = []
  for (const row of searchRows(body)) {
    const target = browseEndpointOf(row.navigationEndpoint)
    if (!target || (target.pageType && !kinds.includes(target.pageType))) continue
    const columns = flexColumns(row)
    if (columns.length === 0) continue
    const title = runsText({ runs: columns[0] })
    if (!title) continue
    const subtitle = runsText({ runs: columns[1] || [] })
    if (seen.has(target.id)) continue
    seen.add(target.id)
    out.push({ id: target.id, title, subtitle })
    if (out.length >= 10) break
  }
  return out
}

export function parseSearchSongs(body: unknown): AeriSearchTrack[] {
  return parseSongRows(body)
}

export function parseSearchAlbums(body: unknown): AeriSearchCard[] {
  return parseCardRows(body, ['MUSIC_PAGE_TYPE_ALBUM', 'MUSIC_PAGE_TYPE_AUDIOBOOK'])
}

export function parseSearchArtists(body: unknown): AeriSearchCard[] {
  return parseCardRows(body, ['MUSIC_PAGE_TYPE_ARTIST'])
}

export function parseSearchPlaylists(body: unknown): AeriSearchCard[] {
  return parseCardRows(body, ['MUSIC_PAGE_TYPE_PLAYLIST'])
}

function contextPayload(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: YTM_CLIENT_VERSION,
        hl: 'en',
        gl: 'US'
      }
    },
    ...extra
  }
}

async function postInnerTube(
  path: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch
): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetchImpl(`${YTM_BASE}/${path}?prettyPrint=false`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        'User-Agent': BROWSER_USER_AGENT
      },
      body: JSON.stringify(payload)
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return (await response.json()) as unknown
  } finally {
    clearTimeout(timer)
  }
}

async function searchFiltered(
  query: string,
  filter: string,
  fetchImpl: typeof fetch
): Promise<unknown> {
  return postInnerTube('search', contextPayload({ query, params: filter }), fetchImpl)
}

export async function fetchSearch(
  rawInput: AeriSearchInput,
  fetchImpl: typeof fetch = fetch
): Promise<AeriSearch> {
  const query = typeof rawInput?.query === 'string' ? rawInput.query.trim() : ''
  if (!query) return { query: '', songs: [], albums: [], artists: [], playlists: [], error: null }
  const [songsBody, albumsBody, artistsBody, playlistsBody] = await Promise.all([
    searchFiltered(query, SEARCH_FILTERS.songs, fetchImpl).catch(() => null),
    searchFiltered(query, SEARCH_FILTERS.albums, fetchImpl).catch(() => null),
    searchFiltered(query, SEARCH_FILTERS.artists, fetchImpl).catch(() => null),
    searchFiltered(query, SEARCH_FILTERS.playlists, fetchImpl).catch(() => null)
  ])
  if (songsBody === null && albumsBody === null && artistsBody === null && playlistsBody === null) {
    return {
      query,
      songs: [],
      albums: [],
      artists: [],
      playlists: [],
      error: 'Could not reach YouTube Music search. Check your connection and try again.'
    }
  }
  return {
    query,
    songs: songsBody ? parseSearchSongs(songsBody) : [],
    albums: albumsBody ? parseSearchAlbums(albumsBody) : [],
    artists: artistsBody ? parseSearchArtists(artistsBody) : [],
    playlists: playlistsBody ? parseSearchPlaylists(playlistsBody) : [],
    error: null
  }
}

function findShelfRows(body: unknown, keys: string[]): unknown[] {
  for (const key of keys) {
    const shelf = firstRenderer(body, key)
    if (shelf && Array.isArray(shelf.contents)) return asArray(shelf.contents)
  }
  return []
}

function artistSongRow(row: JsonRecord, fallbackArtist: string, fallbackArtistId: string): AeriSearchTrack | null {
  const columns = flexColumns(row)
  const name = runsText({ runs: columns[0] || [] })
  if (!name) return null
  const videoId = findVideoId(row)
  if (!videoId) return null
  const artistRuns = columns[1] || []
  const artist = runsText({ runs: artistRuns }) || fallbackArtist
  const artistId =
    runBrowse(artistRuns.find((run) => run.browseId && run.pageType === 'MUSIC_PAGE_TYPE_ARTIST')) ||
    fallbackArtistId
  const albumRuns = columns[3] || []
  const album = runsText({ runs: albumRuns }) || null
  const albumId =
    runBrowse(
      albumRuns.find(
        (run) =>
          run.browseId &&
          (run.pageType === 'MUSIC_PAGE_TYPE_ALBUM' || run.pageType === 'MUSIC_PAGE_TYPE_AUDIOBOOK')
      )
    ) || null
  const duration =
    fixedColumnTexts(row)
      .map(parseClock)
      .find((value) => value !== null) ??
    columns
      .flat()
      .map((run) => parseClock(run.text))
      .find((value) => value !== null) ??
    null
  return { id: videoId, title: name, artist, artistId, album, albumId, duration }
}

function parseAlbumPage(body: unknown, id: string): AeriBrowse {
  const header = firstRenderer(body, 'musicResponsiveHeaderRenderer')
  const title = runsText(header?.title)
  const subtitle = runsText(header?.subtitle) || null
  const straplineRuns = runsOf(header?.straplineTextOne)
  const artist = straplineRuns
    .map((run) => run.text)
    .join('')
    .trim() || null
  const artistId = runBrowse(straplineRuns.find((run) => run.browseId && run.pageType === 'MUSIC_PAGE_TYPE_ARTIST')) || null

  const seen = new Set<string>()
  const tracks: AeriSearchTrack[] = []
  for (const raw of findShelfRows(body, ['musicShelfRenderer'])) {
    const row = asRecord(asRecord(raw)?.musicResponsiveListItemRenderer)
    if (!row) continue
    const columns = flexColumns(row)
    const name = runsText({ runs: columns[0] || [] })
    if (!name) continue
    const videoId = findVideoId(row)
    if (!videoId || seen.has(videoId)) continue
    seen.add(videoId)
    const duration = fixedColumnTexts(row).map(parseClock).find((value) => value !== null) ?? null
    tracks.push({
      id: videoId,
      title: name,
      artist: artist || 'Unknown artist',
      artistId,
      album: title || null,
      albumId: id,
      duration
    })
  }
  return {
    kind: 'album',
    id,
    title: title || 'Album',
    subtitle,
    artist,
    artistId,
    tracks,
    albumSections: [],
    allSongs: null,
    error: null
  }
}

function parseArtistAlbumSections(body: unknown): AeriSearchAlbumSection[] {
  const carousels: JsonRecord[] = []
  collectRenderers(body, 'musicCarouselShelfRenderer', carousels)
  const sections: AeriSearchAlbumSection[] = []
  for (const carousel of carousels) {
    const header = asRecord(asRecord(carousel.header)?.musicCarouselShelfBasicHeaderRenderer)
    const title = runsText(header?.title)
    if (!/album|single/i.test(title)) continue
    const items: AeriSearchCard[] = []
    const seen = new Set<string>()
    for (const raw of asArray(carousel.contents)) {
      const item = asRecord(asRecord(raw)?.musicTwoRowItemRenderer)
      if (!item) continue
      const target = browseEndpointOf(item.navigationEndpoint)
      if (!target) continue
      if (
        target.pageType &&
        target.pageType !== 'MUSIC_PAGE_TYPE_ALBUM' &&
        target.pageType !== 'MUSIC_PAGE_TYPE_AUDIOBOOK'
      ) {
        continue
      }
      const name = runsText(item.title)
      if (!name || seen.has(target.id)) continue
      seen.add(target.id)
      items.push({ id: target.id, title: name, subtitle: runsText(item.subtitle) })
      if (items.length >= 10) break
    }
    const moreContent = asRecord(header?.moreContentButton)
    const moreButton = asRecord(moreContent?.buttonRenderer)
    const moreTarget = browseEndpointOf(moreButton?.navigationEndpoint)
    const more = moreTarget ? { id: moreTarget.id, params: moreTarget.params } : null
    if (items.length > 0) sections.push({ title, items, more })
  }
  return sections
}

function parseArtistPage(body: unknown, id: string): AeriBrowse {
  const header =
    firstRenderer(body, 'musicImmersiveHeaderRenderer') ||
    firstRenderer(body, 'musicResponsiveHeaderRenderer')
  const title = runsText(header?.title) || 'Artist'
  const shelf = firstRenderer(body, 'musicShelfRenderer')
  const titleRuns = runsOf(shelf?.title)
  const allSongsRun = titleRuns.find((run) => run.browseId && run.pageType === 'MUSIC_PAGE_TYPE_PLAYLIST')
  const allSongs = allSongsRun?.browseId
    ? { id: allSongsRun.browseId, params: allSongsRun.params }
    : null
  const seen = new Set<string>()
  const tracks: AeriSearchTrack[] = []
  for (const raw of asArray(shelf?.contents)) {
    const row = asRecord(asRecord(raw)?.musicResponsiveListItemRenderer)
    if (!row) continue
    const track = artistSongRow(row, title, id)
    if (!track || seen.has(track.id)) continue
    seen.add(track.id)
    tracks.push(track)
  }
  return {
    kind: 'artist',
    id,
    title,
    subtitle: 'Artist',
    artist: title,
    artistId: id,
    tracks,
    albumSections: parseArtistAlbumSections(body),
    allSongs,
    error: null
  }
}

function parseSongsPage(body: unknown, id: string): AeriBrowse {
  const header = firstRenderer(body, 'musicHeaderRenderer')
  const title = runsText(header?.title) || 'Top songs'
  const rows = findShelfRows(body, ['musicPlaylistShelfRenderer', 'musicShelfRenderer'])
  const seen = new Set<string>()
  const tracks: AeriSearchTrack[] = []
  for (const raw of rows) {
    const row = asRecord(asRecord(raw)?.musicResponsiveListItemRenderer)
    if (!row) continue
    const track = artistSongRow(row, 'Artist', '')
    if (!track || seen.has(track.id)) continue
    seen.add(track.id)
    tracks.push(track)
  }
  return {
    kind: 'songs',
    id,
    title,
    subtitle: tracks.length > 0 ? `${tracks.length} songs` : null,
    artist: null,
    artistId: null,
    tracks,
    albumSections: [],
    allSongs: null,
    error: null
  }
}

function parsePlaylistPage(body: unknown, id: string): AeriBrowse {
  const header = firstRenderer(body, 'musicResponsiveHeaderRenderer')
  const title = runsText(header?.title) || 'Playlist'
  const subtitleParts = [runsText(header?.subtitle), runsText(header?.secondSubtitle)].filter(Boolean)
  const rows = findShelfRows(body, ['musicPlaylistShelfRenderer', 'musicShelfRenderer'])
  const seen = new Set<string>()
  const tracks: AeriSearchTrack[] = []
  for (const raw of rows) {
    const row = asRecord(asRecord(raw)?.musicResponsiveListItemRenderer)
    if (!row) continue
    const columns = flexColumns(row)
    const name = runsText({ runs: columns[0] || [] })
    if (!name) continue
    const videoId = findVideoId(row)
    if (!videoId || seen.has(videoId)) continue
    seen.add(videoId)
    const artistRuns = columns[1] || []
    const artist = runsText({ runs: artistRuns }) || 'Unknown artist'
    const artistId =
      runBrowse(artistRuns.find((run) => run.browseId && run.pageType === 'MUSIC_PAGE_TYPE_ARTIST')) ||
      null
    const albumRuns = columns[2] || []
    const album = runsText({ runs: albumRuns }) || null
    const albumId =
      runBrowse(
        albumRuns.find(
          (run) =>
            run.browseId &&
            (run.pageType === 'MUSIC_PAGE_TYPE_ALBUM' || run.pageType === 'MUSIC_PAGE_TYPE_AUDIOBOOK')
        )
      ) || null
    const duration =
      fixedColumnTexts(row)
        .map(parseClock)
        .find((value) => value !== null) ??
      columns
        .flat()
        .map((run) => parseClock(run.text))
        .find((value) => value !== null) ??
      null
    tracks.push({ id: videoId, title: name, artist, artistId, album, albumId, duration })
  }
  return {
    kind: 'playlist',
    id,
    title,
    subtitle: subtitleParts.length ? subtitleParts.join(' · ') : null,
    artist: null,
    artistId: null,
    tracks,
    albumSections: [],
    allSongs: null,
    error: null
  }
}

function parseDiscographyPage(body: unknown, id: string): AeriBrowse {
  const header = firstRenderer(body, 'musicHeaderRenderer')
  const title = runsText(header?.title) || ''
  const rows: JsonRecord[] = []
  collectRenderers(body, 'musicTwoRowItemRenderer', rows)
  const items: AeriSearchCard[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const target = browseEndpointOf(row.navigationEndpoint)
    if (!target) continue
    if (
      target.pageType &&
      target.pageType !== 'MUSIC_PAGE_TYPE_ALBUM' &&
      target.pageType !== 'MUSIC_PAGE_TYPE_AUDIOBOOK'
    ) {
      continue
    }
    const name = runsText(row.title)
    if (!name || seen.has(target.id)) continue
    seen.add(target.id)
    items.push({ id: target.id, title: name, subtitle: runsText(row.subtitle) })
    if (items.length >= 200) break
  }
  return {
    kind: 'discography',
    id,
    title,
    subtitle: null,
    artist: title || null,
    artistId: null,
    tracks: [],
    albumSections: [{ title: '', items, more: null }],
    allSongs: null,
    error: null
  }
}

function emptyBrowse(kind: AeriBrowseKind, id: string, error: string): AeriBrowse {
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
    id,
    title,
    subtitle: null,
    artist: null,
    artistId: null,
    tracks: [],
    albumSections: [],
    allSongs: null,
    error
  }
}

export function parseAlbumBrowse(body: unknown, id: string): AeriBrowse {
  return parseAlbumPage(body, id)
}

export function parseArtistBrowse(body: unknown, id: string): AeriBrowse {
  return parseArtistPage(body, id)
}

export function parseSongsBrowse(body: unknown, id: string): AeriBrowse {
  return parseSongsPage(body, id)
}

export function parseDiscographyBrowse(body: unknown, id: string): AeriBrowse {
  return parseDiscographyPage(body, id)
}

export function parsePlaylistBrowse(body: unknown, id: string): AeriBrowse {
  return parsePlaylistPage(body, id)
}

export async function fetchBrowse(
  rawInput: AeriBrowseInput,
  fetchImpl: typeof fetch = fetch
): Promise<AeriBrowse> {
  const kind: AeriBrowseKind =
    rawInput?.kind === 'artist'
      ? 'artist'
      : rawInput?.kind === 'songs'
        ? 'songs'
        : rawInput?.kind === 'discography'
          ? 'discography'
          : rawInput?.kind === 'playlist'
            ? 'playlist'
            : 'album'
  const id = typeof rawInput?.id === 'string' ? rawInput.id.trim() : ''
  if (!id) return emptyBrowse(kind, id, 'Missing album, artist or songs id.')
  const params = typeof rawInput?.params === 'string' && rawInput.params ? rawInput.params : null
  try {
    const body = await postInnerTube(
      'browse',
      contextPayload(params ? { browseId: id, params } : { browseId: id }),
      fetchImpl
    )
    if (kind === 'artist') return parseArtistPage(body, id)
    if (kind === 'songs') return parseSongsPage(body, id)
    if (kind === 'discography') return parseDiscographyPage(body, id)
    if (kind === 'playlist') return parsePlaylistPage(body, id)
    return parseAlbumPage(body, id)
  } catch {
    return emptyBrowse(
      kind,
      id,
      `Could not load this ${kind} from YouTube Music. Check your connection and try again.`
    )
  }
}
