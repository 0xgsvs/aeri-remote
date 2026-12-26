// Lyrics parsing and LRCLIB selection tests (no network: fetch is stubbed).
import { assert, test } from 'orca/testing'
import {
  artistVariants,
  fetchLyrics,
  parseLrc,
  parsePlain,
  pickLrclibResult,
  titleVariants
} from './lyrics'

test('parses LRC timestamps, multiple stamps per line and ignores metadata', () => {
  const lines = parseLrc(
    [
      '[ar:Some Artist]',
      '[ti:Song]',
      '[00:01.50]First line',
      '[00:10.25][01:02.00]Repeated line',
      '[00:20]No fraction',
      '[00:30.123]  Spaced  ',
      'plain untimed line'
    ].join('\n')
  )
  assert.deepEqual(lines, [
    { time: 1.5, text: 'First line' },
    { time: 10.25, text: 'Repeated line' },
    { time: 20, text: 'No fraction' },
    { time: 30.123, text: 'Spaced' },
    { time: 62, text: 'Repeated line' }
  ])
})

test('parses plain lyrics and trims outer blank lines', () => {
  assert.deepEqual(parsePlain('\nline one\n\nline two\n\n'), [
    { time: null, text: 'line one' },
    { time: null, text: '' },
    { time: null, text: 'line two' }
  ])
})

test('builds search variants for titles and artists', () => {
  assert.deepEqual(titleVariants('Bulreddy (From "Sita")'), ['Bulreddy (From "Sita")', 'Bulreddy'])
  assert.deepEqual(titleVariants('Song [Official Video]'), ['Song [Official Video]', 'Song'])
  assert.deepEqual(titleVariants('Plain Title'), ['Plain Title'])
  assert.deepEqual(artistVariants('A, B & C'), ['A, B & C', 'A'])
  assert.deepEqual(artistVariants('Solo Artist'), ['Solo Artist'])
})

test('chooses a synced result near the duration, refusing instrumental and far matches', () => {
  const picked = pickLrclibResult(
    [
      { duration: 200, plainLyrics: 'plain', syncedLyrics: null },
      { duration: 203, plainLyrics: null, syncedLyrics: '[00:01.00]sync', instrumental: false },
      { duration: 200, plainLyrics: null, syncedLyrics: '[00:01.00]instrumental', instrumental: true },
      { duration: 300, plainLyrics: null, syncedLyrics: '[00:01.00]too long' }
    ],
    200
  )
  assert.equal(picked?.synced, '[00:01.00]sync')
  assert.equal(picked?.plain, null)
  assert.equal(pickLrclibResult([{ duration: 300, plainLyrics: 'far' }], 100), null)
})

test('fetches lyrics from LRCLIB and parses the best match', async () => {
  const asked: string[] = []
  const fakeFetch = (async (url: string) => {
    asked.push(url)
    return {
      ok: true,
      json: async () => [
        { trackName: 'Song', artistName: 'Artist', duration: 213, syncedLyrics: '[00:02.00]Hello' }
      ]
    }
  }) as unknown as typeof fetch
  const result = await fetchLyrics(
    {
      id: 'abc123def45',
      title: 'Song (From "Film")',
      artist: 'Artist, Featured',
      album: 'Album',
      duration: 213
    },
    fakeFetch
  )
  assert.equal(result.found, true)
  assert.equal(result.synced, true)
  assert.equal(result.source, 'lrclib')
  assert.deepEqual(result.lines, [{ time: 2, text: 'Hello' }])
  assert.ok(asked.length >= 1)
  assert.ok(asked.some((url) => url.includes('track_name=Song')))
})

test('fetches word-timed lyrics from the Better Lyrics stream first', async () => {
  const seen: { url: string; body: string }[] = []
  const sse = [
    'event: metadata',
    'data: {"song":"Song","artist":"Artist","duration":"20","videoId":"abc123def45"}',
    '',
    'event: provider',
    'data: {"provider":"golyrics","results":{"lyrics":"{\\"ttml\\":\\"<tt xml:lang=\\\\\\"en\\\\\\"><body><p begin=\\\\\\"1.0\\\\\\" end=\\\\\\"3.0\\\\\\"><span begin=\\\\\\"1.0\\\\\\" end=\\\\\\"1.5\\\\\\">Hel</span><span begin=\\\\\\"1.5\\\\\\" end=\\\\\\"2.5\\\\\\">lo</span></p></body></tt>\\"}"}}',
    '',
    'event: done',
    'data: {}',
    ''
  ].join('\n')
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, body: String(init?.body || '') })
    return {
      ok: true,
      text: async () => sse
    }
  }) as unknown as typeof fetch
  const result = await fetchLyrics(
    { id: 'abc123def45', title: 'Song', artist: 'Artist', album: null, duration: 20 },
    fakeFetch
  )
  assert.equal(result.found, true)
  assert.equal(result.source, 'aeri')
  assert.equal(result.provider, 'Better Lyrics')
  assert.equal(result.wordSynced, true)
  assert.equal(result.lines.length, 1)
  assert.equal(result.lines[0].words?.length, 2)
  assert.equal(result.lines[0].words?.[0].text, 'Hel')
  assert.equal(result.lines[0].words?.[0].start, 1)
  assert.equal(result.lines[0].words?.[0].end, 1.5)
  assert.match(seen[0].url, /lyrics\.aerimusic\.app/)
  assert.match(seen[0].body, /videoId=abc123def45/)
})

test('reports no lyrics when LRCLIB has nothing or fails', async () => {
  const emptyFetch = (async () => ({ ok: true, json: async () => [] })) as unknown as typeof fetch
  const none = await fetchLyrics(
    { id: null, title: 'None', artist: 'Nobody', album: null, duration: 100 },
    emptyFetch
  )
  assert.equal(none.found, false)
  assert.equal(none.error, null)

  const failingFetch = (async () => {
    throw new Error('offline')
  }) as unknown as typeof fetch
  const failed = await fetchLyrics(
    { id: 'x', title: 'Song', artist: 'Artist', album: null, duration: 100 },
    failingFetch
  )
  assert.equal(failed.found, false)
  assert.equal(failed.error, 'Could not reach LRCLIB.')
})
