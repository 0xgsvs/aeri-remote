// Lyrics lookup: Aeri's Better Lyrics stream (word/syllable-timed TTML, QRC and LRC from
// Better Lyrics, BiniLyrics, QQ Music, KuGou and LRCLIB) with LRCLIB direct as fallback.
import type { AeriLyricLine, AeriLyrics, AeriLyricsInput } from './protocol'
import { parseEnhancedLrc, parseQrc, parseStreamProviders, parseTtml } from './lyrics-parse'

const LRCLIB_SEARCH = 'https://lrclib.net/api/search'
const LYRICS_PROXY = 'https://lyrics.aerimusic.app/v2/lyrics'
const USER_AGENT = 'AeriRemote/0.4.0 (https://github.com/0xgsvs/aeri-remote)'
const MAX_DURATION_DRIFT_SECONDS = 3
const REQUEST_TIMEOUT_MS = 7000
const PROXY_TIMEOUT_MS = 18000

const PROVIDER_NAMES: Record<string, string> = {
  golyrics: 'Better Lyrics',
  binimum: 'BiniLyrics',
  qq: 'QQ Music',
  kugou: 'KuGou',
  lrclib: 'LRCLIB'
}

const PROVIDER_PRIORITY: Record<string, number> = {
  golyrics: 0,
  binimum: 1,
  qq: 2,
  lrclib: 3,
  kugou: 4
}

type StreamCandidate = {
  lines: AeriLyricLine[]
  rank: number
  wordSynced: boolean
  provider: string
  providerKey: string
  language: string | null
}

function nonEmptyLines(lines: AeriLyricLine[]): boolean {
  return lines.some((line) => line && typeof line.text === 'string' && line.text.trim().length > 0)
}

function lyricsFromStream(body: string, input: AeriLyricsInput): AeriLyrics | null {
  const candidates: StreamCandidate[] = []
  for (const event of parseStreamProviders(body)) {
    const results = event.results
    let lines: AeriLyricLine[] = []
    let wordSynced = false
    let language: string | null = null
    if (event.provider === 'golyrics') {
      const raw = typeof results.lyrics === 'string' ? results.lyrics : ''
      if (!raw) continue
      let ttml = raw
      try {
        const parsed = JSON.parse(raw) as { ttml?: unknown }
        if (typeof parsed.ttml === 'string') ttml = parsed.ttml
      } catch {
        // already raw TTML
      }
      const parsed = parseTtml(ttml, input.duration)
      lines = parsed.lines
      wordSynced = parsed.wordSynced
      language = parsed.language
    } else if (event.provider === 'binimum') {
      const raw = typeof results.lyrics === 'string' ? results.lyrics : ''
      if (!raw) continue
      const parsed = parseTtml(raw, input.duration)
      lines = parsed.lines
      wordSynced = parsed.wordSynced
      language = parsed.language
    } else if (event.provider === 'qq') {
      const raw = typeof results.lyrics === 'string' ? results.lyrics : ''
      if (!raw) continue
      let qrc = raw
      try {
        const parsed = JSON.parse(raw) as { lyrics?: unknown }
        if (typeof parsed.lyrics === 'string') qrc = parsed.lyrics
      } catch {
        // already raw QRC XML
      }
      lines = parseQrc(qrc, input.title, input.artist, input.duration)
      wordSynced = lines.some((line) => Array.isArray(line.words) && line.words.length > 0)
    } else if (event.provider === 'kugou') {
      const raw = typeof results.lyrics === 'string' ? results.lyrics : ''
      if (!raw) continue
      let lrc = raw
      try {
        const parsed = JSON.parse(raw) as { lyrics?: unknown }
        if (typeof parsed.lyrics === 'string') lrc = parsed.lyrics
      } catch {
        // already raw LRC
      }
      lines = parseEnhancedLrc(lrc, input.duration)
      wordSynced = lines.some((line) => Array.isArray(line.words) && line.words.length > 0)
    } else if (event.provider === 'lrclib') {
      const synced = typeof results.synced === 'string' ? results.synced : ''
      const plain = typeof results.plain === 'string' ? results.plain : ''
      if (synced) {
        lines = parseEnhancedLrc(synced, input.duration)
        wordSynced = lines.some((line) => Array.isArray(line.words) && line.words.length > 0)
      }
      if (!nonEmptyLines(lines) && plain) {
        lines = parsePlain(plain)
        wordSynced = false
      }
    } else {
      continue
    }
    if (!nonEmptyLines(lines)) continue
    const rank = wordSynced ? 0 : lines.some((line) => typeof line.time === 'number') ? 1 : 2
    candidates.push({
      lines,
      rank,
      wordSynced,
      provider: PROVIDER_NAMES[event.provider] || event.provider,
      providerKey: event.provider,
      language
    })
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => {
    const rank = a.rank - b.rank
    if (rank !== 0) return rank
    const priority =
      (PROVIDER_PRIORITY[a.providerKey] ?? 99) - (PROVIDER_PRIORITY[b.providerKey] ?? 99)
    return priority
  })
  const chosen = candidates[0]
  return {
    id: input.id,
    found: true,
    synced: chosen.rank < 2,
    wordSynced: chosen.wordSynced,
    source: 'aeri',
    provider: chosen.provider,
    language: chosen.language,
    lines: chosen.lines,
    error: null
  }
}

async function fetchAeriLyrics(
  input: AeriLyricsInput,
  fetchImpl: typeof fetch
): Promise<AeriLyrics | null> {
  if (!input.id) return null
  const form = new URLSearchParams()
  form.set('videoId', input.id)
  form.set('song', input.title)
  form.set('artist', input.artist)
  if (input.duration > 0) form.set('duration', String(Math.round(input.duration)))
  if (input.album) form.set('album', input.album)
  form.set('alwaysFetchMetadata', 'false')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS)
  try {
    const response = await fetchImpl(LYRICS_PROXY, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT
      },
      body: form.toString()
    })
    if (!response.ok) return null
    const body = await response.text()
    if (typeof body !== 'string' || !body.includes('event:')) return null
    return lyricsFromStream(body, input)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export type LrclibEntry = {
  syncedLyrics?: unknown
  plainLyrics?: unknown
  duration?: unknown
  instrumental?: unknown
}

export function titleVariants(title: string): string[] {
  const raw = title.trim()
  if (!raw) return []
  const out = [raw]
  const cleaned = raw
    .replace(
      /\s*\((?:from|feat\.?|ft\.?|with|official|lyrics?|audio|video|music video)[^)]*\)/gi,
      ' '
    )
    .replace(
      /\s*\[(?:from|feat\.?|ft\.?|with|official|lyrics?|audio|video|music video)[^\]]*\]/gi,
      ' '
    )
    .replace(/\s+-\s+topic\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned && cleaned.toLowerCase() !== raw.toLowerCase()) out.push(cleaned)
  return out
}

export function artistVariants(artist: string): string[] {
  const raw = artist.trim()
  if (!raw) return []
  const out = [raw]
  const first = raw.split(/\s*(?:,|&|feat\.?|ft\.?|with)\s*/i)[0]?.trim()
  if (first && first.toLowerCase() !== raw.toLowerCase()) out.push(first)
  return out
}

function fractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0
  if (fraction.length === 1) return Number(fraction) * 100
  if (fraction.length === 2) return Number(fraction) * 10
  return Number(fraction.slice(0, 3))
}

/** Parse LRC text into minute/second-timed lines. Metadata and untimed lines are ignored. */
export function parseLrc(text: string): AeriLyricLine[] {
  const lines: AeriLyricLine[] = []
  const stamp = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
  for (const rawLine of text.split(/\r?\n/)) {
    stamp.lastIndex = 0
    const times: number[] = []
    let match: RegExpExecArray | null
    let lastEnd = 0
    while ((match = stamp.exec(rawLine)) !== null) {
      const minutes = Number(match[1])
      const seconds = Number(match[2])
      const fraction = match[3] ? fractionToMs(match[3]) : 0
      if (Number.isFinite(minutes) && Number.isFinite(seconds)) {
        times.push(minutes * 60 + seconds + fraction / 1000)
      }
      lastEnd = stamp.lastIndex
    }
    if (times.length === 0) continue
    const lyric = rawLine.slice(lastEnd).trim()
    if (!lyric) continue
    for (const time of times) lines.push({ time, text: lyric })
  }
  lines.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
  return lines
}

export function parsePlain(text: string): AeriLyricLine[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd())
  while (lines.length > 0 && !lines[0].trim()) lines.shift()
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop()
  return lines.map((line) => ({ time: null, text: line }))
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

export function pickLrclibResult(
  results: unknown,
  durationSeconds: number
): { synced: string | null; plain: string | null; duration: number | null } | null {
  if (!Array.isArray(results)) return null
  const candidates: {
    synced: string | null
    plain: string | null
    duration: number | null
    diff: number
  }[] = []
  for (const raw of results) {
    if (!raw || typeof raw !== 'object') continue
    const entry = raw as LrclibEntry
    if (entry.instrumental === true) continue
    const synced = nonEmptyText(entry.syncedLyrics)
    const plain = nonEmptyText(entry.plainLyrics)
    if (!synced && !plain) continue
    const duration =
      typeof entry.duration === 'number' && Number.isFinite(entry.duration)
        ? entry.duration
        : null
    const diff =
      duration !== null && durationSeconds > 0 ? Math.abs(duration - durationSeconds) : null
    if (diff !== null && diff > MAX_DURATION_DRIFT_SECONDS) continue
    candidates.push({ synced, plain, duration, diff: diff ?? 999 })
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => {
    const syncRank = (item: { synced: string | null }) => (item.synced ? 0 : 1)
    return syncRank(a) - syncRank(b) || a.diff - b.diff
  })
  const best = candidates[0]
  return { synced: best.synced, plain: best.plain, duration: best.duration }
}

function buildLyrics(
  id: string | null,
  syncedText: string | null,
  plainText: string | null,
  error: string | null = null
): AeriLyrics {
  let lines: AeriLyricLine[] = []
  let synced = false
  if (syncedText) {
    lines = parseLrc(syncedText)
    synced = lines.length > 0
  }
  if (lines.length === 0 && plainText) {
    lines = parsePlain(plainText)
  }
  return {
    id,
    found: lines.length > 0,
    synced,
    wordSynced: false,
    source: lines.length > 0 ? 'lrclib' : null,
    provider: lines.length > 0 ? 'LRCLIB' : null,
    language: null,
    lines,
    error
  }
}

function emptyLyrics(id: string | null, error: string | null = null): AeriLyrics {
  return {
    id,
    found: false,
    synced: false,
    wordSynced: false,
    source: null,
    provider: null,
    language: null,
    lines: [],
    error
  }
}

function normalizeQuery(input: AeriLyricsInput): AeriLyricsInput {
  return {
    id: typeof input.id === 'string' && input.id ? input.id : null,
    title: typeof input.title === 'string' ? input.title.trim() : '',
    artist: typeof input.artist === 'string' ? input.artist.trim() : '',
    album: typeof input.album === 'string' && input.album.trim() ? input.album.trim() : null,
    duration:
      typeof input.duration === 'number' && Number.isFinite(input.duration)
        ? Math.max(0, input.duration)
        : 0
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }
    })
  } finally {
    clearTimeout(timer)
  }
}

/** Ask LRCLIB for synced or plain lyrics. Only the current track's metadata is sent. */
export async function fetchLyrics(
  rawInput: AeriLyricsInput,
  fetchImpl: typeof fetch = fetch
): Promise<AeriLyrics> {
  const input = normalizeQuery(rawInput)
  if (!input.title || !input.artist) return emptyLyrics(input.id)

  const rich = await fetchAeriLyrics(input, fetchImpl)
  if (rich && rich.found) return rich

  const titles = titleVariants(input.title)
  const artists = artistVariants(input.artist)
  const attempts: { title: string; artist: string }[] = []
  const seen = new Set<string>()
  for (const title of titles) {
    for (const artist of artists) {
      const key = `${title.toLowerCase()}|${artist.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      attempts.push({ title, artist })
      if (attempts.length >= 4) break
    }
    if (attempts.length >= 4) break
  }

  let hadError = false
  for (const attempt of attempts) {
    const url = new URL(LRCLIB_SEARCH)
    url.searchParams.set('track_name', attempt.title)
    url.searchParams.set('artist_name', attempt.artist)
    if (input.album) url.searchParams.set('album_name', input.album)
    try {
      const response = await fetchWithTimeout(fetchImpl, url.toString())
      if (!response.ok) {
        hadError = true
        continue
      }
      const body = (await response.json()) as unknown
      const picked = pickLrclibResult(body, input.duration)
      if (picked) {
        const lyrics = buildLyrics(input.id, picked.synced, picked.plain)
        if (lyrics.found) return lyrics
      }
    } catch {
      hadError = true
    }
  }
  return emptyLyrics(input.id, hadError ? 'Could not reach LRCLIB.' : null)
}
