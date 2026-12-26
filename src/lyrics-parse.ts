// Rich lyric parsers, following Aeri's lyrics.rs: TTML (Apple-style word/syllable timing,
// translations and transliterations), QRC (QQ Music syllable timing) and enhanced LRC.
import type { AeriLyricLine, AeriLyricWord } from './protocol'

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

const MAX_CODE_POINT = 0x10ffff

function codePointOrMatch(code: number, match: string): string {
  return Number.isInteger(code) && code >= 0 && code <= MAX_CODE_POINT
    ? String.fromCodePoint(code)
    : match
}

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower === 'amp') return '&'
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower.startsWith('#x')) {
      return codePointOrMatch(Number.parseInt(lower.slice(2), 16), match)
    }
    if (lower.startsWith('#')) {
      return codePointOrMatch(Number.parseInt(lower.slice(1), 10), match)
    }
    return match
  })
}

function stripTags(text: string): string {
  return text.replace(/<[^>]*>/g, '')
}

function parseAttrs(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    out[match[1].toLowerCase()] = decodeXml(match[2] ?? match[3] ?? '')
  }
  return out
}

function attr(attrs: Record<string, string>, name: string): string | null {
  const value = attrs[name.toLowerCase()]
  return typeof value === 'string' ? value : null
}

function attrEnding(attrs: Record<string, string>, suffix: string): string | null {
  const key = Object.keys(attrs).find((name) => name === suffix || name.endsWith(`:${suffix}`))
  return key ? attrs[key] : null
}

function parseNumeric(text: string): number | null {
  const trimmed = text.trim()
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

function parseSeconds(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  for (const [suffix, mult] of [
    ['ms', 0.001],
    ['h', 3600],
    ['m', 60],
    ['s', 1]
  ] as const) {
    if (trimmed.endsWith(suffix)) {
      const numeric = parseNumeric(trimmed.slice(0, -suffix.length))
      if (numeric !== null) return numeric * mult
    }
  }
  const rawParts = trimmed.split(':')
  if (rawParts.length > 3) return null
  const parts = rawParts.map(parseNumeric)
  if (parts.some((part) => part === null)) return null
  const nums = parts as number[]
  if (nums.length === 1) return nums[0]
  if (nums.length === 2) return nums[0] * 60 + nums[1]
  return nums[0] * 3600 + nums[1] * 60 + nums[2]
}

function fractionSeconds(fraction: string | undefined): number {
  if (!fraction) return 0
  const padded =
    fraction.length === 1 ? `${fraction}00` : fraction.length === 2 ? `${fraction}0` : fraction
  return Number(padded.slice(0, 3)) / 1000
}

function lineClockFromParts(minutes: string, seconds: string, fraction?: string): number {
  return Number(minutes) * 60 + Number(seconds) + fractionSeconds(fraction)
}

export function parseLrcLineStamps(rawLine: string): { times: number[]; body: string } {
  const stamp = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
  const times: number[] = []
  let lastEnd = 0
  let match: RegExpExecArray | null
  while ((match = stamp.exec(rawLine)) !== null) {
    times.push(lineClockFromParts(match[1], match[2], match[3]))
    lastEnd = stamp.lastIndex
  }
  return { times, body: rawLine.slice(lastEnd) }
}

type RawWord = { start: number | null; end: number | null; text: string }

function normalizeWords(words: RawWord[], lineStart: number, lineEnd: number): AeriLyricWord[] {
  const out: AeriLyricWord[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (!word.text) continue
    const start = word.start !== null && Number.isFinite(word.start) ? word.start : lineStart
    let end = word.end !== null && Number.isFinite(word.end) ? word.end : null
    if (end === null || end <= start) {
      const nextStart = words.slice(i + 1).find((w) => typeof w.start === 'number' && w.start > start)?.start
      end = nextStart ?? (lineEnd > start ? lineEnd : start + 0.08)
    }
    out.push({ start, end, text: word.text })
  }
  return out
}

type TtmlExtras = {
  translations: Map<string, { lang: string; text: string }[]>
  romanizations: Map<string, string>
}

function parseTtmlExtras(ttml: string): TtmlExtras {
  const translations = new Map<string, { lang: string; text: string }[]>()
  const romanizations = new Map<string, string>()
  const collect = (tag: 'translation' | 'transliteration', target: Map<string, string> | null) => {
    const blockRe = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'gi')
    let block: RegExpExecArray | null
    while ((block = blockRe.exec(ttml)) !== null) {
      const blockAttrs = parseAttrs(block[1])
      const lang = attr(blockAttrs, 'xml:lang') || attr(blockAttrs, 'lang') || ''
      const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi
      let textMatch: RegExpExecArray | null
      while ((textMatch = textRe.exec(block[2])) !== null) {
        const attrs = parseAttrs(textMatch[1])
        const key = attr(attrs, 'for')
        const text = decodeXml(stripTags(textMatch[2])).replace(/\s+/g, ' ').trim()
        if (!key || !text) continue
        if (target) {
          if (!target.has(key)) target.set(key, text)
          continue
        }
        const list = translations.get(key) || []
        list.push({ lang, text })
        translations.set(key, list)
      }
    }
  }
  collect('translation', null)
  collect('transliteration', romanizations)
  return { translations, romanizations }
}

function pickTranslation(
  list: { lang: string; text: string }[] | undefined,
  originalLanguage: string | null
): string | null {
  if (!list || list.length === 0) return null
  const original = (originalLanguage || '').toLowerCase()
  if (!original.startsWith('en')) {
    const english = list.find((entry) => entry.lang.toLowerCase().startsWith('en'))
    if (english) return english.text
  }
  return list[0].text
}

export type ParsedTtml = {
  lines: AeriLyricLine[]
  wordSynced: boolean
  language: string | null
}

/** Parse Apple-style TTML with line/word/syllable timings, translations and transliterations. */
export function parseTtml(ttml: string, durationSeconds = 0): ParsedTtml {
  const langMatch = /<tt\b[^>]*\bxml:lang\s*=\s*["']([^"']+)["']/i.exec(ttml)
  const language = langMatch ? langMatch[1] : null
  const extras = parseTtmlExtras(ttml)
  const rawLines: { start: number; end: number; key: string | null; text: string; words: AeriLyricWord[]; rawWords: RawWord[] }[] = []
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
  let p: RegExpExecArray | null
  while ((p = pRe.exec(ttml)) !== null) {
    const attrs = parseAttrs(p[1])
    const start = parseSeconds(attr(attrs, 'begin') || '')
    if (start === null) continue
    const endRaw = parseSeconds(attr(attrs, 'end') || '')
    const inner = p[2]
    const rawWords: RawWord[] = []
    const spanRe = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi
    let span: RegExpExecArray | null
    let last = 0
    let pending = ''
    while ((span = spanRe.exec(inner)) !== null) {
      const between = decodeXml(stripTags(inner.slice(last, span.index)))
      if (between) {
        if (rawWords.length > 0) rawWords[rawWords.length - 1].text += between
        else pending += between
      }
      const spanAttrs = parseAttrs(span[1])
      const text = decodeXml(stripTags(span[2]))
      if (text) {
        const words = text.split(/(\s+)/).filter((part) => part.length > 0)
        const begin = parseSeconds(attr(spanAttrs, 'begin') || '')
        const finish = parseSeconds(attr(spanAttrs, 'end') || '')
        for (const piece of words) {
          rawWords.push({
            start: begin,
            end: finish,
            text: (pending ? pending : '') + piece
          })
          pending = ''
        }
      }
      last = spanRe.lastIndex
    }
    const tail = decodeXml(stripTags(inner.slice(last)))
    if (tail) {
      if (rawWords.length > 0) rawWords[rawWords.length - 1].text += tail
      else pending += tail
    }
    if (rawWords.length === 0 && pending) {
      rawWords.push({ start: null, end: null, text: pending })
    }
    const text = decodeXml(stripTags(inner)).replace(/[ \t]+\n/g, '\n').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const key = attrEnding(attrs, 'key')
    rawLines.push({ start, end: endRaw ?? start, key, text, words: [], rawWords })
  }
  rawLines.sort((a, b) => a.start - b.start)
  const lines: AeriLyricLine[] = []
  let wordSynced = false
  for (let i = 0; i < rawLines.length; i++) {
    const item = rawLines[i]
    const nextStart = i + 1 < rawLines.length ? rawLines[i + 1].start : null
    let lineEnd = item.end > item.start ? item.end : nextStart ?? (durationSeconds > item.start ? durationSeconds : item.start + 0.5)
    if (nextStart !== null && lineEnd > nextStart + 0.25) lineEnd = nextStart
    const hasTimedWords = item.rawWords.some((word) => word.start !== null)
    const words = hasTimedWords ? normalizeWords(item.rawWords, item.start, lineEnd) : []
    if (words.length > 0) wordSynced = true
    const translation = pickTranslation(item.key ? extras.translations.get(item.key) : undefined, language)
    const romanization = item.key ? extras.romanizations.get(item.key) || null : null
    const line: AeriLyricLine = { time: item.start, text: item.text }
    if (lineEnd > item.start) line.end = lineEnd
    if (words.length > 0) line.words = words
    if (romanization) line.romanization = romanization
    if (translation) line.translation = translation
    lines.push(line)
  }
  return { lines, wordSynced, language }
}

function qrcContent(text: string): string {
  const index = text.indexOf('LyricContent="')
  if (index < 0) return text
  const start = index + 'LyricContent="'.length
  const end = text.indexOf('"', start)
  if (end < 0) return text
  return decodeXml(text.slice(start, end).replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
}

function skipQrcLine(text: string, title: string, artist: string, index: number): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9\u3000-\u9fff\uac00-\ud7af]/g, '')
  const normText = normalized(trimmed)
  const normTitle = normalized(title)
  const normArtist = normalized(artist)
  if (index === 0 && normTitle && normText.includes(normTitle)) {
    return true
  }
  if (index < 6 && normTitle && normArtist && normText.includes(normTitle) && normText.includes(normArtist)) {
    return true
  }
  if (
    /^(lyrics|composed|produced|written|arranged|mixed|mastered|vocals?|guitar|bass|drums|作词|作詞|作曲|编曲|編曲|制作|製作|词|曲|词曲|詞曲)(?![a-z0-9_])/i.test(
      trimmed
    )
  ) {
    return true
  }
  return false
}

/** Parse QQ Music's QRC XML/syllable format. */
export function parseQrc(
  text: string,
  title = '',
  artist = '',
  durationSeconds = 0
): AeriLyricLine[] {
  if (!text) return []
  const content = qrcContent(text)
  const lines: AeriLyricLine[] = []
  let index = 0
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^\[[A-Za-z]+:/.test(line)) continue
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(line)
    if (!header) continue
    const headerStart = Number(header[1]) / 1000
    const headerDuration = Number(header[2]) / 1000
    const rest = header[3]
    const words: AeriLyricWord[] = []
    const tokenRe = /([^()]*)\((\d+),(\d+)\)/g
    let token: RegExpExecArray | null
    while ((token = tokenRe.exec(rest)) !== null) {
      const wordText = decodeXml(token[1])
      const start = Number(token[2]) / 1000
      const end = (Number(token[2]) + Number(token[3])) / 1000
      if (wordText) words.push({ start, end, text: wordText })
    }
    let lineText = words.map((word) => word.text).join('').trim()
    if (!lineText) {
      lineText = decodeXml(rest.replace(/\([^)]*\)/g, '')).trim()
    }
    if (skipQrcLine(lineText, title, artist, index)) continue
    index += 1
    const validWords = words.filter((word) => word.end > word.start || word.text.trim().length > 0)
    const start =
      validWords.length > 0 ? Math.min(headerStart, validWords[0].start) : headerStart
    const end =
      validWords.length > 0
        ? Math.max(...validWords.map((word) => word.end))
        : start + (headerDuration > 0 ? headerDuration : 0.5)
    const entry: AeriLyricLine = { time: start, text: lineText }
    if (end > start) entry.end = end
    if (validWords.length > 0) entry.words = validWords
    lines.push(entry)
  }
  lines.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
  return lines
}

/** Parse LRC including enhanced `<mm:ss.xx>` word timestamps. */
export function parseEnhancedLrc(text: string, durationSeconds = 0): AeriLyricLine[] {
  const entries: { line: AeriLyricLine; rawWords: RawWord[] }[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const { times, body } = parseLrcLineStamps(rawLine)
    if (times.length === 0) continue
    const wordStamp = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g
    const words: RawWord[] = []
    let lastWordEnd = 0
    let pendingWordText = ''
    let hasWords = false
    let wm: RegExpExecArray | null
    while ((wm = wordStamp.exec(body)) !== null) {
      hasWords = true
      const before = decodeXml(body.slice(lastWordEnd, wm.index))
      if (words.length > 0) words[words.length - 1].text += before
      else pendingWordText += before
      const start = lineClockFromParts(wm[1], wm[2], wm[3])
      words.push({ start, end: null, text: '' })
      lastWordEnd = wordStamp.lastIndex
    }
    const tailText = decodeXml(body.slice(lastWordEnd))
    if (hasWords && words.length > 0) {
      if (pendingWordText) words[0].text = pendingWordText + words[0].text
      if (tailText) words[words.length - 1].text += tailText
    }
    const plainText = decodeXml(body.replace(/<[^>]*>/g, '')).trim()
    if (!plainText) continue
    let wordIndex = -1
    if (hasWords && words.length > 0) {
      const wordTime = words[0].start
      let best = Number.POSITIVE_INFINITY
      if (wordTime !== null) {
        for (let i = 0; i < times.length; i++) {
          const distance = Math.abs(times[i] - wordTime)
          if (distance < best) {
            best = distance
            wordIndex = i
          }
        }
      }
    }
    for (let i = 0; i < times.length; i++) {
      entries.push({
        line: { time: times[i], text: plainText },
        rawWords: i === wordIndex ? words : []
      })
    }
  }
  entries.sort((a, b) => (a.line.time ?? 0) - (b.line.time ?? 0))
  for (let i = 0; i < entries.length; i++) {
    const { line, rawWords } = entries[i]
    const time = line.time ?? 0
    const next = i + 1 < entries.length ? entries[i + 1].line.time : durationSeconds
    const nextTime = next !== null && next !== undefined ? next : time + 10
    const lineEnd = Math.max(time, nextTime)
    if (line.end === undefined && lineEnd > time) line.end = lineEnd
    if (rawWords.length > 0) {
      const words = normalizeWords(rawWords, time, lineEnd)
      if (words.length > 0) {
        line.words = words
        if (words[0].start < time) line.time = words[0].start
        for (let w = 0; w < words.length; w++) {
          const word = words[w]
          const following = words[w + 1]?.start ?? lineEnd
          if (word.end <= word.start || word.end > following) {
            word.end = Math.max(word.start + 0.05, following)
          }
        }
      }
    }
  }
  return entries.map((entry) => entry.line)
}

export type StreamProvider = {
  provider: string
  results: JsonRecord
}

export function parseStreamProviders(body: string): StreamProvider[] {
  const out: StreamProvider[] = []
  const blocks = body.split(/\r?\n\r?\n/)
  for (const block of blocks) {
    let event = ''
    let data = ''
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (event !== 'provider') continue
    if (!data || data === '[DONE]') continue
    try {
      const parsed = asRecord(JSON.parse(data))
      const provider = typeof parsed?.provider === 'string' ? parsed.provider : ''
      const results = asRecord(parsed?.results)
      if (!provider || !results) continue
      const existing = out.findIndex((item) => item.provider === provider)
      const entry = { provider, results }
      if (existing >= 0) out[existing] = entry
      else out.push(entry)
    } catch {
      // ignore malformed stream events
    }
  }
  return out
}
