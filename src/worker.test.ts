// Worker tests: a fake WebSocket stands in for Aeri's local remote control.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as workerModule from './worker'
import { isAllowedCoverUrl, parseSnapshot } from './aeri'
import type { AeriSnapshot } from './protocol'

type FakeEnv = { process?: { env?: Record<string, string | undefined> } }
type FakeGlobals = FakeEnv & { WebSocket?: unknown; fetch?: unknown }

class FakeSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static last: FakeSocket | null = null

  readyState = FakeSocket.CONNECTING
  readonly sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null

  constructor(readonly url: string) {
    FakeSocket.last = this
  }

  send(data: unknown): void {
    this.sent.push(String(data))
  }

  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return
    this.readyState = FakeSocket.CLOSED
    this.onclose?.()
  }

  open(): void {
    this.readyState = FakeSocket.OPEN
    this.onopen?.()
  }

  message(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }
}

function latestSocket(): FakeSocket | null {
  return FakeSocket.last
}

const snapshot: AeriSnapshot = {
  id: 'abc123def45',
  index: 3,
  title: 'Song Title',
  artist: 'Artist Name',
  album: 'Album Name',
  cover_url: 'https://yt3.googleusercontent.com/cover=s544',
  playing: true,
  liked: false,
  disliked: false,
  repeat: 'off',
  shuffle: false,
  volume: 0.7,
  position: 42,
  duration: 213,
  up_next: [
    {
      index: 4,
      id: 'next1234567',
      title: 'Next Song',
      artist: 'Next Artist',
      cover_url: null,
      duration: 180
    }
  ]
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

test('parses snapshots and allows only known image hosts', () => {
  const parsed = parseSnapshot(JSON.stringify(snapshot))
  assert.deepEqual(parsed, snapshot)
  assert.equal(parseSnapshot('not json'), null)
  assert.equal(isAllowedCoverUrl('https://yt3.googleusercontent.com/cover'), true)
  assert.equal(isAllowedCoverUrl('https://i.ytimg.com/vi/x/hq.jpg'), true)
  assert.equal(isAllowedCoverUrl('https://example.com/cover.jpg'), false)
  assert.equal(isAllowedCoverUrl('http://yt3.googleusercontent.com/cover'), false)
  assert.equal(isAllowedCoverUrl(null), false)
})

test('connects, mirrors snapshots, fetches cover art, sends commands and updates the status bar', async () => {
  const globals = globalThis as unknown as FakeGlobals
  const env = globals.process?.env
  const saved = {
    WebSocket: globals.WebSocket,
    fetch: globals.fetch,
    AERI_REMOTE_URL: env?.AERI_REMOTE_URL,
    ORCA_PLUGIN_TEST_ROOT: env?.ORCA_PLUGIN_TEST_ROOT,
    ORCA_PLUGIN_CHECK_PANELS: env?.ORCA_PLUGIN_CHECK_PANELS
  }
  if (env) {
    env.AERI_REMOTE_URL = 'ws://127.0.0.1:26540'
    delete env.ORCA_PLUGIN_TEST_ROOT
    delete env.ORCA_PLUGIN_CHECK_PANELS
  }
  globals.WebSocket = FakeSocket
  globals.fetch = async () => ({
    ok: true,
    headers: { get: () => 'image/jpeg' },
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer
  })
  FakeSocket.last = null

  try {
    const host = mockHost()
    const worker = await mountWorker(workerModule, { host })
    const socket = latestSocket()
    assert.ok(socket)
    assert.equal(socket!.url, 'ws://127.0.0.1:26540')
    assert.equal((await worker.request('aeri.state')).connection, 'connecting')

    socket!.open()
    assert.equal((await worker.request('aeri.state')).connection, 'connected')

    socket!.message(snapshot)
    await flushMicrotasks()
    const state = await worker.request('aeri.state')
    assert.equal(state.connection, 'connected')
    assert.equal(state.snapshot?.title, 'Song Title')
    assert.equal(state.snapshot?.up_next.length, 1)
    assert.deepEqual(state.snapshot, snapshot)
    assert.deepEqual(worker.refusals, [])

    const art = await worker.request('aeri.cover')
    assert.equal(art.id, snapshot.id)
    assert.equal(art.url, snapshot.cover_url)
    assert.equal(art.dataUrl, 'data:image/jpeg;base64,AQID')
    assert.ok(worker.posts.some((post) => post.event === 'aeri.cover'))

    const statusCalls = host.callsOf('statusBar.update')
    assert.ok(statusCalls.length > 0)
    const lastStatus = statusCalls[statusCalls.length - 1] as { text: string; tone: string }
    assert.equal(lastStatus.text, '♪ Song Title')
    assert.equal(lastStatus.tone, 'accent')

    assert.deepEqual(await worker.request('aeri.command', { cmd: 'toggle' }), { sent: true })
    assert.deepEqual(await worker.request('aeri.command', { cmd: 'seek', value: 10 }), {
      sent: true
    })
    assert.deepEqual(await worker.request('aeri.command', { cmd: 'move', value: 4, to: 5, id: 'next1234567' }), {
      sent: true
    })
    assert.equal(await worker.command('aeri.next'), undefined)
    assert.equal(await worker.command('aeri.prev'), undefined)
    assert.deepEqual(
      socket!.sent.map((line) => JSON.parse(line)),
      [
        { cmd: 'toggle' },
        { cmd: 'seek', value: 10 },
        { cmd: 'move', value: 4, to: 5, id: 'next1234567' },
        { cmd: 'next' },
        { cmd: 'prev' }
      ]
    )

    socket!.message({ ...snapshot, playing: false, cover_url: null })
    await flushMicrotasks()
    const paused = await worker.request('aeri.state')
    assert.equal(paused.snapshot?.playing, false)
    const noArt = await worker.request('aeri.cover')
    assert.equal(noArt.dataUrl, null)
    const pausedStatus = host.callsOf('statusBar.update').at(-1) as {
      text: string
      tone: string
    }
    assert.equal(pausedStatus.text, '‖ Song Title')
    assert.equal(pausedStatus.tone, 'neutral')

    assert.deepEqual(await worker.request('aeri.reconnect'), { ok: true })
    const second = latestSocket()
    assert.ok(second && second !== socket)
    second!.open()
    second!.message({ ...snapshot, playing: true })
    await flushMicrotasks()
    assert.equal((await worker.request('aeri.state')).snapshot?.playing, true)

    second!.close()
    assert.equal((await worker.request('aeri.state')).connection, 'disconnected')
    const offStatus = host.callsOf('statusBar.update').at(-1) as { text: string }
    assert.equal(offStatus.text, 'aeri off')
    assert.equal(
      await worker.command('aeri.toggle'),
      'Aeri remote control is not connected. Open Aeri → Settings → Connections → Stream Deck.'
    )
    assert.deepEqual(worker.refusals, [])

    await worker.deactivate()
  } finally {
    globals.WebSocket = saved.WebSocket
    globals.fetch = saved.fetch
    if (env) {
      if (saved.AERI_REMOTE_URL === undefined) delete env.AERI_REMOTE_URL
      else env.AERI_REMOTE_URL = saved.AERI_REMOTE_URL
      if (saved.ORCA_PLUGIN_TEST_ROOT === undefined) delete env.ORCA_PLUGIN_TEST_ROOT
      else env.ORCA_PLUGIN_TEST_ROOT = saved.ORCA_PLUGIN_TEST_ROOT
      if (saved.ORCA_PLUGIN_CHECK_PANELS === undefined) delete env.ORCA_PLUGIN_CHECK_PANELS
      else env.ORCA_PLUGIN_CHECK_PANELS = saved.ORCA_PLUGIN_CHECK_PANELS
    }
  }
})

test('retries failed lyrics, search and browse requests instead of caching errors', async () => {
  const globals = globalThis as unknown as FakeGlobals
  const env = globals.process?.env
  const saved = {
    WebSocket: globals.WebSocket,
    fetch: globals.fetch,
    AERI_REMOTE_URL: env?.AERI_REMOTE_URL,
    ORCA_PLUGIN_TEST_ROOT: env?.ORCA_PLUGIN_TEST_ROOT,
    ORCA_PLUGIN_CHECK_PANELS: env?.ORCA_PLUGIN_CHECK_PANELS
  }
  if (env) {
    env.AERI_REMOTE_URL = 'ws://127.0.0.1:26540'
    delete env.ORCA_PLUGIN_TEST_ROOT
    delete env.ORCA_PLUGIN_CHECK_PANELS
  }
  globals.WebSocket = FakeSocket
  let failing = true
  const calls = { lyrics: 0, search: 0, browse: 0 }
  globals.fetch = async (url: unknown) => {
    const target = String(url)
    if (target.includes('lyrics.aerimusic.app')) {
      calls.lyrics++
      if (failing) throw new Error('offline')
      return { ok: true, text: async () => '' }
    }
    if (target.includes('lrclib.net')) {
      calls.lyrics++
      if (failing) throw new Error('offline')
      return {
        ok: true,
        json: async () => [{ duration: 213, syncedLyrics: '[00:02.00]Hello', plainLyrics: 'Hello' }]
      }
    }
    if (target.includes('/search?')) {
      calls.search++
      if (failing) return new Response('offline', { status: 503 })
      return new Response('{}', { status: 200 })
    }
    if (target.includes('/browse?')) {
      calls.browse++
      if (failing) return new Response('offline', { status: 503 })
      return new Response(
        JSON.stringify({
          header: { musicResponsiveHeaderRenderer: { title: { runs: [{ text: 'Album' }] } } },
          contents: {}
        }),
        { status: 200 }
      )
    }
    throw new Error(`unexpected url ${target}`)
  }
  FakeSocket.last = null
  try {
    const worker = await mountWorker(workerModule, { host: mockHost() })
    const socket = latestSocket()
    assert.ok(socket)
    socket!.open()

    const lyricInput = {
      id: snapshot.id,
      title: 'Song Title',
      artist: 'Artist Name',
      album: 'Album Name',
      duration: 213
    }
    const failedLyrics = await worker.request('aeri.lyrics', lyricInput)
    assert.equal(failedLyrics.found, false)
    assert.match(failedLyrics.error || '', /Could not reach LRCLIB/)
    const failedSearch = await worker.request('aeri.search', { query: 'hello' })
    assert.match(failedSearch.error || '', /Could not reach YouTube Music/)
    const failedBrowse = await worker.request('aeri.browse', { kind: 'album', id: 'MPREb_x' })
    assert.match(failedBrowse.error || '', /Could not load this album/)
    const failedCounts = { ...calls }
    assert.ok(failedCounts.lyrics > 0)
    assert.ok(failedCounts.search > 0)
    assert.ok(failedCounts.browse > 0)

    failing = false
    const lyrics = await worker.request('aeri.lyrics', lyricInput)
    assert.equal(lyrics.found, true)
    assert.ok(calls.lyrics > failedCounts.lyrics, 'failed lyrics were not cached')
    const searched = await worker.request('aeri.search', { query: 'hello' })
    assert.equal(searched.error, null)
    assert.ok(calls.search > failedCounts.search, 'failed search was not cached')
    const browsed = await worker.request('aeri.browse', { kind: 'album', id: 'MPREb_x' })
    assert.equal(browsed.error, null)
    assert.ok(calls.browse > failedCounts.browse, 'failed browse was not cached')

    const successCounts = { ...calls }
    await worker.request('aeri.lyrics', lyricInput)
    await worker.request('aeri.search', { query: 'hello' })
    await worker.request('aeri.browse', { kind: 'album', id: 'MPREb_x' })
    assert.deepEqual(calls, successCounts, 'successful results stay cached')
    await worker.deactivate()
  } finally {
    globals.WebSocket = saved.WebSocket
    globals.fetch = saved.fetch
    if (env) {
      if (saved.AERI_REMOTE_URL === undefined) delete env.AERI_REMOTE_URL
      else env.AERI_REMOTE_URL = saved.AERI_REMOTE_URL
      if (saved.ORCA_PLUGIN_TEST_ROOT === undefined) delete env.ORCA_PLUGIN_TEST_ROOT
      else env.ORCA_PLUGIN_TEST_ROOT = saved.ORCA_PLUGIN_TEST_ROOT
      if (saved.ORCA_PLUGIN_CHECK_PANELS === undefined) delete env.ORCA_PLUGIN_CHECK_PANELS
      else env.ORCA_PLUGIN_CHECK_PANELS = saved.ORCA_PLUGIN_CHECK_PANELS
    }
  }
})

test('serves LRCLIB lyrics lazily and caches the result', async () => {
  const globals = globalThis as unknown as FakeGlobals
  const env = globals.process?.env
  const saved = {
    WebSocket: globals.WebSocket,
    fetch: globals.fetch,
    AERI_REMOTE_URL: env?.AERI_REMOTE_URL,
    ORCA_PLUGIN_TEST_ROOT: env?.ORCA_PLUGIN_TEST_ROOT,
    ORCA_PLUGIN_CHECK_PANELS: env?.ORCA_PLUGIN_CHECK_PANELS
  }
  if (env) {
    env.AERI_REMOTE_URL = 'ws://127.0.0.1:26540'
    delete env.ORCA_PLUGIN_TEST_ROOT
    delete env.ORCA_PLUGIN_CHECK_PANELS
  }
  globals.WebSocket = FakeSocket
  let fixtures = 0
  globals.fetch = async () => {
    fixtures++
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => [
        { duration: 213, syncedLyrics: '[00:02.00]Hello', plainLyrics: 'Hello' }
      ]
    }
  }
  FakeSocket.last = null
  try {
    const worker = await mountWorker(workerModule, { host: mockHost() })
    const socket = latestSocket()
    assert.ok(socket)
    socket!.open()
    const input = {
      id: snapshot.id,
      title: 'Song Title',
      artist: 'Artist Name',
      album: 'Album Name',
      duration: 213
    }
    const first = await worker.request('aeri.lyrics', input)
    assert.equal(first.found, true)
    assert.equal(first.synced, true)
    assert.deepEqual(first.lines, [{ time: 2, text: 'Hello' }])
    const second = await worker.request('aeri.lyrics', input)
    assert.deepEqual(second, first)
    assert.equal(fixtures, 2, 'second request comes from the cache')
    const otherAlbum = await worker.request('aeri.lyrics', { ...input, album: 'Other Album' })
    assert.deepEqual(otherAlbum, first)
    assert.equal(fixtures, 4, 'album is part of the lyrics cache key')
    await worker.deactivate()
  } finally {
    globals.WebSocket = saved.WebSocket
    globals.fetch = saved.fetch
    if (env) {
      if (saved.AERI_REMOTE_URL === undefined) delete env.AERI_REMOTE_URL
      else env.AERI_REMOTE_URL = saved.AERI_REMOTE_URL
      if (saved.ORCA_PLUGIN_TEST_ROOT === undefined) delete env.ORCA_PLUGIN_TEST_ROOT
      else env.ORCA_PLUGIN_TEST_ROOT = saved.ORCA_PLUGIN_TEST_ROOT
      if (saved.ORCA_PLUGIN_CHECK_PANELS === undefined) delete env.ORCA_PLUGIN_CHECK_PANELS
      else env.ORCA_PLUGIN_CHECK_PANELS = saved.ORCA_PLUGIN_CHECK_PANELS
    }
  }
})
