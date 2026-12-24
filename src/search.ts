// YouTube Music search through its public InnerTube web endpoint (no account/sign-in needed).
import type { AeriSearch, AeriSearchInput, AeriSearchTrack } from './protocol'

const YTM_SEARCH_URL = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false'
const YTM_CLIENT_VERSION = '1.20250101.00.00'
// YouTube Music's "Songs" filter token.
const YTM_SONGS_PARAMS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF'
const REQUEST_TIMEOUT_MS = 8000
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const CLOCK = /^\d{1,3}(?::\d{2}){1,2}$/

function runsText(text: unknown): string {
  if (!text || typeof text !== 'object') return ''
  const value = text as { runs?: unknown; simpleText?: unknown }
  if (Array.isArray(value.runs)) {
    return value.runs
      .map((run) =>
        run && typeof run === 'object' && typeof (run as { text?: unknown }).text === 'string'
          ? (run as { text: string }).text
          : ''
      )
      .join('')
      .trim()
  }
  return typeof value.simpleText === 'string' ? value.simpleText.trim() : ''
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
  const record = node as Record<string, unknown>
  if (typeof record.videoId === 'string' && VIDEO_ID.test(record.videoId)) return record.videoId
  for (const value of Object.values(record)) {
    const found = findVideoId(value)
    if (found) return found
  }
  return null
}

function parseClock(text: string): number | null {
  const parts = text.split(':').map((part) => Number(part))
  if (parts.length < 2 || parts.some((part) => !Number.isFinite(part))) return null
  return parts.reduce((total, part) => total * 60 + part, 0)
}

function collectRows(node: unknown, out: Record<string, unknown>[]): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectRows(item, out)
    return
  }
  const record = node as Record<string, unknown>
  const row = record.musicResponsiveListItemRenderer
  if (row && typeof row === 'object' && !Array.isArray(row)) {
    out.push(row as Record<string, unknown>)
  }
  for (const value of Object.values(record)) collectRows(value, out)
}

function parseRow(row: Record<string, unknown>): AeriSearchTrack | null {
  const columns = row.flexColumns
  if (!Array.isArray(columns) || columns.length === 0) return null
  const texts: string[] = []
  for (const column of columns) {
    if (!column || typeof column !== 'object') continue
    const renderer = (column as Record<string, unknown>).musicResponsiveListItemFlexColumnRenderer
    if (!renderer || typeof renderer !== 'object') continue
    const text = runsText((renderer as Record<string, unknown>).text)
    if (text) texts.push(text)
  }
  const title = texts[0] || ''
  if (!title) return null
  const id = findVideoId(row)
  if (!id) return null

  const meta = texts[1] || ''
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
  return { id, title, artist, album, duration }
}

/** Extract song rows from a YouTube Music `search` InnerTube response. */
export function parseSearchResponse(body: unknown): AeriSearchTrack[] {
  const rows: Record<string, unknown>[] = []
  collectRows(body, rows)
  const seen = new Set<string>()
  const out: AeriSearchTrack[] = []
  for (const row of rows) {
    const track = parseRow(row)
    if (!track || seen.has(track.id)) continue
    seen.add(track.id)
    out.push(track)
    if (out.length >= 20) break
  }
  return out
}

export async function fetchSearch(
  rawInput: AeriSearchInput,
  fetchImpl: typeof fetch = fetch
): Promise<AeriSearch> {
  const query = typeof rawInput?.query === 'string' ? rawInput.query.trim() : ''
  if (!query) return { query: '', results: [], error: null }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetchImpl(YTM_SEARCH_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        'User-Agent': BROWSER_USER_AGENT
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: YTM_CLIENT_VERSION,
            hl: 'en',
            gl: 'US'
          }
        },
        query,
        params: YTM_SONGS_PARAMS
      })
    })
    if (!response.ok) {
      return {
        query,
        results: [],
        error: `YouTube Music search failed (HTTP ${response.status}).`
      }
    }
    const body = (await response.json()) as unknown
    return { query, results: parseSearchResponse(body), error: null }
  } catch {
    return {
      query,
      results: [],
      error: 'Could not reach YouTube Music search. Check your connection and try again.'
    }
  } finally {
    clearTimeout(timer)
  }
}
