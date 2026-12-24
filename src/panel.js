// Aeri Remote HTML panel: now playing, cover art, transport/seek/volume, toggles and Up next.
// The worker owns the WebSocket and image fetches; this page only draws state and sends commands.

const app = document.getElementById('app')
const bridge = globalThis.orca?.plugin

const ICON = {
  prev: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zm14 0v14l-11-7z"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  smallPlay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>'
}

let state = { connection: 'connecting', error: null, snapshot: null }
let cover = { id: null, url: null, dataUrl: null }
let coverVersion = 0
let failedCoverKey = ''
let actionError = null
let lastSig = ''
let seeking = false

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC[ch])
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

function unwrap(result) {
  return result && typeof result === 'object' && 'output' in result ? result.output : result
}

function request(name, input) {
  if (!bridge) return Promise.reject(new Error('Orca plugin bridge is not available.'))
  const pending = input === undefined ? bridge.request(name) : bridge.request(name, input)
  return Promise.resolve(pending).then(unwrap)
}

function clock(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '--:--'
  const total = Math.max(0, Math.floor(Number(seconds)))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function repeatLabel(repeat) {
  if (repeat === 'all') return 'Repeat: all'
  if (repeat === 'one') return 'Repeat: one'
  return 'Repeat: off'
}

function coverKey() {
  return `${cover.id || ''}|${cover.url || ''}`
}

function coverMarkup() {
  const key = coverKey()
  const usable =
    typeof cover.dataUrl === 'string' &&
    cover.dataUrl.startsWith('data:image/') &&
    failedCoverKey !== key
  if (usable) {
    return `<div class="cover"><img id="cover-img" src="${esc(cover.dataUrl)}" alt=""></div>`
  }
  return '<div class="cover" aria-hidden="true"><span class="note">♪</span></div>'
}

function renderOffline(state) {
  const connecting = state.connection === 'connecting'
  return `
    <div class="panel">
      <div class="head">
        <h1>Aeri</h1>
        <span class="badge${connecting ? '' : ' warning'}">${connecting ? 'Connecting' : 'Not connected'}</span>
      </div>
      ${
        connecting
          ? '<p class="empty">Connecting to Aeri remote control…</p>'
          : `
        <div class="callout">
          <strong>Aeri remote control is not reachable</strong>
          <p>Open Aeri, go to Settings → Connections and turn on Stream Deck. This plugin uses Aeri's local remote control at ws://127.0.0.1:26540.</p>
        </div>
        ${state.error ? `<p class="error-text">${esc(state.error)}</p>` : ''}
        <div class="retry-row">
          <button class="btn" type="button" data-act="retry">${ICON.refresh}<span>Retry</span></button>
        </div>`
      }
      ${actionError ? renderError() : ''}
    </div>`
}

function renderError() {
  return `
    <div class="callout danger">
      <strong>Command failed</strong>
      <p>${esc(actionError)}</p>
    </div>`
}

function renderTrack(item) {
  const sub = item.duration !== null && item.duration !== undefined
    ? `${item.artist || 'Unknown artist'} · ${clock(item.duration)}`
    : item.artist || 'Unknown artist'
  return `
    <button class="track" type="button" data-act="jump" data-index="${esc(item.index)}" data-id="${esc(item.id)}" title="${esc(item.title || 'Untitled')}">
      <span class="track-icon">${ICON.smallPlay}</span>
      <span class="track-text">
        <span class="track-title">${esc(item.title || 'Untitled')}</span>
        <span class="track-sub">${esc(sub)}</span>
      </span>
    </button>`
}

function renderConnected(snapshot) {
  const playing = snapshot.playing === true
  const duration = Math.max(1, Number(snapshot.duration) || 0)
  const position = Math.max(0, Math.min(Number(snapshot.position) || 0, duration))
  const volume = Math.max(0, Math.min(100, Math.round((Number(snapshot.volume) || 0) * 100)))
  const queued = Array.isArray(snapshot.up_next) ? snapshot.up_next : []
  const shown = queued.slice(0, 20)
  const activeRepeat = snapshot.repeat && snapshot.repeat !== 'off'
  const queueMeta = snapshot.index !== null && snapshot.index !== undefined
    ? `<div class="queue-id">Queue #${Number(snapshot.index) + 1}${snapshot.id ? ` · ${esc(snapshot.id)}` : ''}</div>`
    : ''

  return `
    <div class="panel">
      <div class="head">
        <h1>Aeri</h1>
        <span class="badge${playing ? ' playing' : ''}">${playing ? 'Playing' : 'Paused'}</span>
      </div>

      <div class="now">
        ${coverMarkup()}
        <div class="meta">
          <div class="title">${esc(snapshot.title || 'Nothing playing')}</div>
          <div class="artist">${esc(snapshot.artist || 'Unknown artist')}</div>
          ${snapshot.album ? `<div class="album">${esc(snapshot.album)}</div>` : ''}
          ${queueMeta}
        </div>
      </div>

      <div class="transport">
        <button class="btn icon" type="button" data-act="prev" aria-label="Previous track" title="Previous track">${ICON.prev}</button>
        <button class="btn primary" type="button" data-act="toggle" aria-label="${playing ? 'Pause' : 'Play'}" title="${playing ? 'Pause' : 'Play'}">${playing ? ICON.pause : ICON.play}<span>${playing ? 'Pause' : 'Play'}</span></button>
        <button class="btn icon" type="button" data-act="next" aria-label="Next track" title="Next track">${ICON.next}</button>
      </div>

      <div class="slider-row">
        <span class="time" id="cur">${clock(snapshot.position)}</span>
        <input id="seek" type="range" min="0" max="${duration}" step="1" value="${position}" aria-label="Seek">
        <span class="time" id="dur">${clock(snapshot.duration)}</span>
      </div>

      <div class="slider-row">
        <span class="vol-label">Vol</span>
        <input id="volume" type="range" min="0" max="100" step="1" value="${volume}" aria-label="Volume">
        <span class="vol-label" id="vol-label">${volume}%</span>
      </div>

      <div class="actions">
        <button class="btn toggle${snapshot.shuffle ? ' active' : ''}" type="button" data-act="shuffle" aria-pressed="${snapshot.shuffle === true}">Shuffle</button>
        <button class="btn toggle${activeRepeat ? ' active' : ''}" type="button" data-act="repeat" title="Cycle repeat">${repeatLabel(snapshot.repeat)}</button>
        <button class="btn toggle${snapshot.liked ? ' active' : ''}" type="button" data-act="like" aria-pressed="${snapshot.liked === true}">${snapshot.liked ? 'Liked' : 'Like'}</button>
        <button class="btn toggle${snapshot.disliked ? ' active' : ''}" type="button" data-act="dislike" aria-pressed="${snapshot.disliked === true}">${snapshot.disliked ? 'Disliked' : 'Dislike'}</button>
      </div>

      <div class="section-title">Up next</div>
      ${
        shown.length === 0
          ? '<p class="empty">Nothing queued after this track.</p>'
          : `<div class="queue">${shown.map(renderTrack).join('')}</div>`
      }
      ${queued.length > shown.length ? `<p class="more">+${queued.length - shown.length} more queued in Aeri</p>` : ''}
      ${actionError ? renderError() : ''}
    </div>`
}

function render() {
  if (state.connection !== 'connected' || !state.snapshot) return renderOffline(state)
  return renderConnected(state.snapshot)
}

function signature() {
  const p = state.snapshot
  const base = [state.connection, state.error || '', actionError || '', coverVersion]
  if (!p) return JSON.stringify(base.concat(null))
  return JSON.stringify(base.concat([
    p.id,
    p.title,
    p.artist,
    p.album,
    p.playing,
    p.liked,
    p.disliked,
    p.repeat,
    p.shuffle,
    p.volume,
    p.duration,
    p.index,
    (p.up_next || []).map((item) => [item.index, item.id, item.title, item.artist, item.duration])
  ]))
}

function updateProgress() {
  if (state.connection !== 'connected' || !state.snapshot) return
  const snapshot = state.snapshot
  const current = document.getElementById('cur')
  const duration = document.getElementById('dur')
  const seek = document.getElementById('seek')
  if (duration) duration.textContent = clock(snapshot.duration)
  if (seeking) return
  if (current) current.textContent = clock(snapshot.position)
  if (seek) {
    const max = Math.max(1, Number(snapshot.duration) || 0)
    const value = Math.max(0, Math.min(Number(snapshot.position) || 0, max))
    seek.max = String(max)
    seek.value = String(value)
  }
}

function settleCoverError() {
  const img = document.getElementById('cover-img')
  if (!img) return
  img.addEventListener(
    'error',
    () => {
      failedCoverKey = coverKey()
      coverVersion++
      lastSig = ''
      update()
    },
    { once: true }
  )
}

function update() {
  const sig = signature()
  if (sig !== lastSig || !app.firstElementChild) {
    lastSig = sig
    app.innerHTML = render()
    settleCoverError()
  }
  updateProgress()
}

function setState(next) {
  if (!next || typeof next !== 'object') return
  state = {
    connection: next.connection === 'connected' || next.connection === 'connecting' ? next.connection : 'disconnected',
    error: typeof next.error === 'string' ? next.error : null,
    snapshot: next.snapshot && typeof next.snapshot === 'object' ? next.snapshot : null
  }
  update()
}

function setCover(next) {
  if (!next || typeof next !== 'object') return
  const id = typeof next.id === 'string' ? next.id : null
  const url = typeof next.url === 'string' ? next.url : null
  const dataUrl =
    typeof next.dataUrl === 'string' && next.dataUrl.startsWith('data:image/') ? next.dataUrl : null
  if (cover.id === id && cover.url === url && cover.dataUrl === dataUrl) return
  cover = { id, url, dataUrl }
  coverVersion++
  failedCoverKey = ''
  update()
}

function setActionError(message) {
  actionError = message
  lastSig = ''
  update()
}

async function send(command) {
  setActionError(null)
  try {
    const result = await request('aeri.command', command)
    if (!result || !result.sent) {
      setActionError('Aeri did not accept that command. Check that Aeri is running and remote control is on.')
    }
  } catch (error) {
    setActionError(errorText(error))
  }
}

async function retry() {
  setActionError(null)
  try {
    await request('aeri.reconnect')
  } catch (error) {
    setActionError(errorText(error))
  }
}

app.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-act]') : null
  if (!target) return
  const act = target.getAttribute('data-act')
  if (!act) return
  if (act === 'retry') {
    void retry()
    return
  }
  if (act === 'jump') {
    const value = Number(target.getAttribute('data-index'))
    const id = target.getAttribute('data-id') || undefined
    if (Number.isFinite(value)) {
      void send(id ? { cmd: 'jump', value, id } : { cmd: 'jump', value })
    }
    return
  }
  if (['toggle', 'next', 'prev', 'shuffle', 'repeat', 'like', 'dislike'].includes(act)) {
    void send({ cmd: act })
  }
})

app.addEventListener('input', (event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  if (target.id === 'seek') {
    seeking = true
    const current = document.getElementById('cur')
    if (current) current.textContent = clock(Number(target.value))
  } else if (target.id === 'volume') {
    const label = document.getElementById('vol-label')
    if (label) label.textContent = `${target.value}%`
  }
})

app.addEventListener('change', (event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  if (target.id === 'seek') {
    seeking = false
    const value = Math.max(0, Math.round(Number(target.value) || 0))
    const current = document.getElementById('cur')
    if (current) current.textContent = clock(value)
    void send({ cmd: 'seek', value })
  } else if (target.id === 'volume') {
    const value = Math.max(0, Math.min(1, (Number(target.value) || 0) / 100))
    void send({ cmd: 'set_volume', value })
  }
})

if (bridge) {
  bridge.on('aeri.state', (payload) => setState(unwrap(payload)))
  bridge.on('aeri.cover', (payload) => setCover(unwrap(payload)))
  void request('aeri.state')
    .then(setState)
    .catch((error) => setState({ connection: 'disconnected', error: errorText(error), snapshot: null }))
  void request('aeri.cover')
    .then(setCover)
    .catch(() => {})
} else {
  setState({ connection: 'disconnected', error: 'Orca plugin bridge is not available.', snapshot: null })
}

update()
