// YouTube Music search parsing tests (no network: fetch is stubbed).
import { assert, test } from 'orca/testing'
import { fetchSearch, parseSearchResponse } from './search'

function row(options: {
  title: string
  meta: string
  videoId?: string
  plays?: string
}): unknown {
  const runs = [{ text: options.title }]
  const metaRuns = [{ text: options.meta }]
  return {
    musicResponsiveListItemRenderer: {
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: metaRuns } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: options.plays || '1K plays' }] } } }
      ],
      ...(options.videoId ? { playlistItemData: { videoId: options.videoId } } : {})
    }
  }
}

function responseWith(rows: unknown[]): unknown {
  return {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{ musicShelfRenderer: { contents: rows } }]
                }
              }
            }
          }
        ]
      }
    }
  }
}

test('parses song rows with artist, album and duration', () => {
  const results = parseSearchResponse(
    responseWith([
      row({ title: 'Shape of You', meta: 'Ed Sheeran • ÷ (Deluxe) • 3:54', videoId: 'xTvyyoF_LZY' }),
      row({ title: 'Solo Song', meta: 'Some Artist • 2:05', videoId: 'abcdefghijk' })
    ])
  )
  assert.deepEqual(results, [
    { id: 'xTvyyoF_LZY', title: 'Shape of You', artist: 'Ed Sheeran', album: '÷ (Deluxe)', duration: 234 },
    { id: 'abcdefghijk', title: 'Solo Song', artist: 'Some Artist', album: null, duration: 125 }
  ])
})

test('skips rows without a valid video id, deduplicates, and caps at 20', () => {
  const rows: unknown[] = [row({ title: 'Missing id', meta: 'Artist • 3:00' })]
  for (let i = 0; i < 25; i++) {
    const id = `vid${String(i).padStart(8, '0')}`
    rows.push(row({ title: `Song ${i}`, meta: `Artist ${i} • Album ${i} • 3:${String(i % 60).padStart(2, '0')}`, videoId: id }))
  }
  rows.push(row({ title: 'Duplicate', meta: 'Artist • 3:00', videoId: 'vid00000000' }))
  const results = parseSearchResponse(responseWith(rows))
  assert.equal(results.length, 20)
  assert.equal(results[0].id, 'vid00000000')
  assert.equal(results[19].title, 'Song 19')
  assert.equal(results.some((item) => item.title === 'Duplicate' || item.title === 'Missing id'), false)
})

test('fetchSearch posts a songs-filtered InnerTube query and parses results', async () => {
  let seenUrl = ''
  let seenInit: RequestInit | undefined
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(url)
    seenInit = init
    return new Response(
      JSON.stringify(
        responseWith([row({ title: 'Shape of You', meta: 'Ed Sheeran • Shape of You • 3:54', videoId: 'xTvyyoF_LZY' })])
      ),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )
  }) as typeof fetch
  const result = await fetchSearch({ query: '  shape of you  ' }, fakeFetch)
  assert.equal(result.error, null)
  assert.equal(result.query, 'shape of you')
  assert.equal(result.results.length, 1)
  assert.equal(result.results[0].duration, 234)
  assert.equal(seenUrl, 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false')
  assert.equal(seenInit?.method, 'POST')
  const body = JSON.parse(String(seenInit?.body))
  assert.equal(body.query, 'shape of you')
  assert.equal(body.params, 'EgWKAQIIAWoMEA4QChADEAQQCRAF')
  assert.equal(body.context.client.clientName, 'WEB_REMIX')
})

test('fetchSearch reports HTTP errors and skips empty queries', async () => {
  const empty = await fetchSearch({ query: '   ' })
  assert.deepEqual(empty, { query: '', results: [], error: null })
  const failing = (async () => new Response('nope', { status: 503 })) as typeof fetch
  const failed = await fetchSearch({ query: 'test' }, failing)
  assert.equal(failed.results.length, 0)
  assert.match(failed.error || '', /HTTP 503/)
})
