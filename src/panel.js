// Aeri Remote HTML panel: now playing, cover art, transport/seek/volume, toggles, Up next and
// an expanded detail view with synced lyrics. The DOM is built once and updated in place so
// one-second position pushes never replace the cover image or reset scroll positions.

const app = document.getElementById('app')
const bridge = globalThis.orca?.plugin

const ICON = {
  prev: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zm14 0v14l-11-7z"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  smallPlay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
}

const DETAIL_KEY = 'aeri.detail'
let state = { connection: 'connecting', error: null, snapshot: null }
let cover = { id: null, url: null, dataUrl: null }
let coverVersion = 0
let failedCoverKey = ''
let actionError = null
let detail = (() => {
  try {
    return localStorage.getItem(DETAIL_KEY) === '1'
  } catch {
    return false
  }
})()
let connectedBuilt = false
let offlineSig = ''
let queueSig = ''
let lastBadge = ''
let lastTransport = ''
let lastVolume = ''
let lastCur = ''
let lastDur = ''
let lastSeekMax = ''
let lastSeekValue = ''
let lastActionError = ''
let seeking = false
let seekPendingUntil = 0
let volumeDragging = false
let volumePendingUntil = 0
let lyrics = { key: null, status: 'idle', data: null, error: null }
let lyricsSeq = 0
let lyricsRenderedKey = null
let lyricsActiveIndex = -2
let lyricsFollow = true
let lyricsIgnoreScrollUntil = 0

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC[ch])
}

function $(id) {
  return document.getElementById(id)
}

function setText(element, value) {
  if (element && element.textContent !== value) element.textContent = value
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

function trackKey(snapshot) {
  if (snapshot.id) return `id:${snapshot.id}`
  return `meta:${snapshot.title || ''}|${snapshot.artist || ''}|${snapshot.album || ''}|${snapshot.duration || 0}`
}

/* ------------------------------------------------------------------ offline */

function renderOffline() {
  const connecting = state.connection === 'connecting'
  return `
    <div class="panel offline">
      <div class="head">
        <div class="head-left"><h1>Aeri</h1></div>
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
      ${actionError ? `<div class="callout danger"><strong>Command failed</strong><p>${esc(actionError)}</p></div>` : ''}
    </div>`
}

function updateOffline() {
  const sig = `${state.connection}|${state.error || ''}|${actionError || ''}`
  if (sig === offlineSig && app.firstElementChild) return
  offlineSig = sig
  connectedBuilt = false
  queueSig = ''
  app.innerHTML = renderOffline()
}

/* ------------------------------------------------------------------ connected skeleton */

function buildConnectedSkeleton() {
  app.innerHTML = `
    <div class="panel${detail ? ' detail' : ''}" id="panel">
      <div class="head">
        <div class="head-left">
          <button class="btn icon back" id="back-btn" type="button" data-act="toggle-detail" aria-label="Back" title="Back to Up next">${ICON.back}</button>
          <h1>Aeri</h1>
        </div>
        <span class="badge" id="badge"></span>
      </div>

      <button class="now" id="now" type="button" data-act="toggle-detail" aria-expanded="${detail}" title="Show song details and lyrics">
        <span class="cover" id="cover"></span>
        <span class="meta">
          <span class="title" id="title"></span>
          <span class="artist" id="artist"></span>
          <span class="album" id="album"></span>
          <span class="queue-id" id="queue-id"></span>
        </span>
      </button>

      <div class="transport">
        <button class="btn icon" type="button" data-act="prev" aria-label="Previous track" title="Previous track">${ICON.prev}</button>
        <button class="btn primary" type="button" data-act="toggle" id="transport-toggle" aria-label="Play" title="Play"></button>
        <button class="btn icon" type="button" data-act="next" aria-label="Next track" title="Next track">${ICON.next}</button>
      </div>

      <div class="slider-row">
        <span class="time" id="cur">0:00</span>
        <input id="seek" type="range" min="0" max="1" step="1" value="0" aria-label="Seek">
        <span class="time" id="dur">0:00</span>
      </div>

      <div class="slider-row">
        <span class="vol-label">Vol</span>
        <input id="volume" type="range" min="0" max="100" step="1" value="100" aria-label="Volume">
        <span class="vol-label" id="vol-label">100%</span>
      </div>

      <div class="actions">
        <button class="btn toggle" type="button" data-act="shuffle" id="act-shuffle" aria-pressed="false" title="Toggle shuffle">Shuffle</button>
        <button class="btn toggle" type="button" data-act="repeat" id="act-repeat" title="Cycle repeat">Repeat: off</button>
        <button class="btn toggle" type="button" data-act="like" id="act-like" aria-pressed="false" title="Like / unlike">Like</button>
        <button class="btn toggle" type="button" data-act="dislike" id="act-dislike" aria-pressed="false" title="Dislike / undo dislike">Dislike</button>
      </div>

      <div id="action-error"></div>

      <div class="queue-section" id="queue-section">
        <div class="section-title">Up next</div>
        <div class="queue" id="queue"></div>
        <p class="more" id="queue-more"></p>
      </div>

      <div class="lyrics-section" id="lyrics-section">
        <div class="lyrics-head">
          <div class="section-title">Lyrics</div>
          <button class="btn sync" id="sync-lyrics" type="button" data-act="sync-lyrics" title="Scroll back to the current lyric line" hidden>${ICON.refresh}<span>Sync lyrics</span></button>
        </div>
        <div class="lyrics" id="lyrics"></div>
      </div>
    </div>`

  connectedBuilt = true
  offlineSig = ''
  queueSig = ''
  lastBadge = ''
  lastTransport = ''
  lastVolume = ''
  lastCur = ''
  lastDur = ''
  lastSeekMax = ''
  lastSeekValue = ''
  lastActionError = ''
  lyricsFollow = true
  lyricsIgnoreScrollUntil = 0
  const coverBox = $('cover')
  if (coverBox) coverBox.dataset.coverVersion = ''
  lyricsRenderedKey = null
  lyricsActiveIndex = -2
  const lyricsBox = $('lyrics')
  if (lyricsBox) {
    lyricsBox.addEventListener('scroll', onLyricsScroll, { passive: true })
    lyricsBox.addEventListener('wheel', markLyricsUnfollowed, { passive: true })
    lyricsBox.addEventListener('touchmove', markLyricsUnfollowed, { passive: true })
    lyricsBox.addEventListener('pointerdown', (event) => {
      if (event.target === lyricsBox) markLyricsUnfollowed()
    })
  }
  updateSyncVisibility()
}

/* ------------------------------------------------------------------ connected updates */

function updateCover() {
  const box = $('cover')
  if (!box) return
  const usable =
    typeof cover.dataUrl === 'string' &&
    cover.dataUrl.startsWith('data:image/') &&
    failedCoverKey !== coverKey()
  const version = `${coverVersion}|${usable ? 'img' : 'note'}`
  if (box.dataset.coverVersion === version) return
  box.dataset.coverVersion = version
  if (usable) {
    box.innerHTML = `<img id="cover-img" src="${esc(cover.dataUrl)}" alt="">`
    const img = $('cover-img')
    if (img) {
      img.addEventListener(
        'error',
        () => {
          failedCoverKey = coverKey()
          coverVersion++
          updateCover()
        },
        { once: true }
      )
    }
  } else {
    box.innerHTML = '<span class="note" aria-hidden="true">♪</span>'
  }
}

function queueMarkup(items) {
  const shown = items.slice(0, 20)
  if (shown.length === 0) return '<p class="empty">Nothing queued after this track.</p>'
  return shown
    .map((item, idx) => {
      const title = item.title || 'Untitled'
      const sub =
        item.duration !== null && item.duration !== undefined
          ? `${item.artist || 'Unknown artist'} · ${clock(item.duration)}`
          : item.artist || 'Unknown artist'
      const canUp = idx > 0
      const canDown = idx < items.length - 1
      return `
        <div class="track-row">
          <button class="track" type="button" data-act="jump" data-index="${esc(item.index)}" data-id="${esc(item.id)}" title="Play ${esc(title)}">
            <span class="track-icon">${ICON.smallPlay}</span>
            <span class="track-text">
              <span class="track-title">${esc(title)}</span>
              <span class="track-sub">${esc(sub)}</span>
            </span>
          </button>
          <span class="track-tools">
            <button class="tool" type="button" data-act="move-up" data-index="${esc(item.index)}" data-id="${esc(item.id)}" aria-label="Move ${esc(title)} up" title="Move up"${canUp ? '' : ' disabled'}>${ICON.up}</button>
            <button class="tool" type="button" data-act="move-down" data-index="${esc(item.index)}" data-id="${esc(item.id)}" aria-label="Move ${esc(title)} down" title="Move down"${canDown ? '' : ' disabled'}>${ICON.down}</button>
            <button class="tool danger" type="button" data-act="remove" data-index="${esc(item.index)}" data-id="${esc(item.id)}" aria-label="Remove ${esc(title)} from queue" title="Remove from queue">${ICON.remove}</button>
          </span>
        </div>`
    })
    .join('')
}

function updateQueue(snapshot) {
  const items = Array.isArray(snapshot.up_next) ? snapshot.up_next : []
  const sig = JSON.stringify(items.map((item) => [item.index, item.id, item.title, item.artist, item.duration]))
  if (sig === queueSig) return
  queueSig = sig
  const queue = $('queue')
  if (queue) {
    const scrollTop = queue.scrollTop
    queue.innerHTML = queueMarkup(items)
    queue.scrollTop = scrollTop
  }
  const more = $('queue-more')
  if (more) {
    const extra = items.length - 20
    more.textContent = extra > 0 ? `+${extra} more queued in Aeri` : ''
  }
}

function updateActionError() {
  const message = actionError || ''
  if (message === lastActionError) return
  lastActionError = message
  const box = $('action-error')
  if (!box) return
  box.innerHTML = message
    ? `<div class="callout danger"><strong>Command failed</strong><p>${esc(message)}</p></div>`
    : ''
}

function updateToggleButton(id, active, label, title) {
  const button = $(id)
  if (!button) return
  const className = `btn toggle${active ? ' active' : ''}`
  if (button.className !== className) button.className = className
  setText(button, label)
  if (title && button.title !== title) button.title = title
  const pressed = active ? 'true' : 'false'
  if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed)
}

function updateProgress() {
  if (state.connection !== 'connected' || !state.snapshot) return
  const snapshot = state.snapshot
  const duration = Number(snapshot.duration) || 0
  const position = Math.max(0, Math.min(Number(snapshot.position) || 0, Math.max(1, duration)))
  const durText = clock(snapshot.duration)
  if (durText !== lastDur) {
    lastDur = durText
    setText($('dur'), durText)
  }
  const pendingSeek = seeking || Date.now() < seekPendingUntil
  if (!pendingSeek) {
    const curText = clock(snapshot.position)
    if (curText !== lastCur) {
      lastCur = curText
      setText($('cur'), curText)
    }
    const max = String(Math.max(1, duration))
    const value = String(position)
    const seek = $('seek')
    if (seek) {
      if (lastSeekMax !== max) {
        lastSeekMax = max
        seek.max = max
      }
      if (lastSeekValue !== value) {
        lastSeekValue = value
        seek.value = value
      }
    }
  }
  updateLyricsActive()
}

function updateConnected() {
  if (!connectedBuilt || !$('panel')) buildConnectedSkeleton()
  const snapshot = state.snapshot
  const panel = $('panel')
  if (panel) panel.classList.toggle('detail', detail)
  const now = $('now')
  if (now) {
    now.setAttribute('aria-expanded', String(detail))
    now.title = detail ? 'Back to Up next' : 'Show song details and lyrics'
  }

  const badgeText = snapshot.playing ? 'Playing' : 'Paused'
  const badgeClass = `badge${snapshot.playing ? ' playing' : ''}`
  const badge = $('badge')
  if (badge) {
    setText(badge, badgeText)
    if (badge.className !== badgeClass) badge.className = badgeClass
  }
  lastBadge = badgeText

  setText($('title'), snapshot.title || 'Nothing playing')
  setText($('artist'), snapshot.artist || 'Unknown artist')
  const album = $('album')
  if (album) {
    const albumText = snapshot.album || ''
    setText(album, albumText)
    album.hidden = !albumText
  }
  const queueId = $('queue-id')
  if (queueId) {
    const text =
      snapshot.index !== null && snapshot.index !== undefined
        ? `Queue #${Number(snapshot.index) + 1}${snapshot.id ? ` · ${snapshot.id}` : ''}`
        : ''
    setText(queueId, text)
    queueId.hidden = !text
  }

  updateCover()

  const transportState = snapshot.playing ? 'playing' : 'paused'
  const toggle = $('transport-toggle')
  if (toggle && transportState !== lastTransport) {
    lastTransport = transportState
    toggle.dataset.state = transportState
    const label = snapshot.playing ? 'Pause' : 'Play'
    toggle.innerHTML = `${snapshot.playing ? ICON.pause : ICON.play}<span>${label}</span>`
    toggle.setAttribute('aria-label', label)
    toggle.title = label
  }

  const volumeValue = Math.max(0, Math.min(100, Math.round((Number(snapshot.volume) || 0) * 100)))
  if (!volumeDragging && Date.now() >= volumePendingUntil) {
    const volumeText = `${volumeValue}%`
    if (volumeText !== lastVolume) {
      lastVolume = volumeText
      const input = $('volume')
      if (input) input.value = String(volumeValue)
      setText($('vol-label'), volumeText)
    }
  }

  updateToggleButton('act-shuffle', snapshot.shuffle === true, 'Shuffle', 'Toggle shuffle')
  updateToggleButton('act-repeat', Boolean(snapshot.repeat && snapshot.repeat !== 'off'), repeatLabel(snapshot.repeat), 'Cycle repeat')
  updateToggleButton('act-like', snapshot.liked === true, snapshot.liked ? 'Liked' : 'Like', 'Like / unlike')
  updateToggleButton('act-dislike', snapshot.disliked === true, snapshot.disliked ? 'Disliked' : 'Dislike', 'Dislike / undo dislike')

  updateActionError()
  updateQueue(snapshot)
  if (detail) ensureLyrics(snapshot)
  updateProgress()
}

/* ------------------------------------------------------------------ lyrics */

function setLyrics(snapshot) {
  const key = trackKey(snapshot)
  if (lyrics.key === key && lyrics.status !== 'idle') return
  lyrics = { key, status: 'loading', data: null, error: null }
  lyricsActiveIndex = -2
  renderLyrics()
  const seq = ++lyricsSeq
  void request('aeri.lyrics', {
    id: snapshot.id || null,
    title: snapshot.title || '',
    artist: snapshot.artist || '',
    album: snapshot.album || null,
    duration: Number(snapshot.duration) || 0
  }).then(
    (data) => {
      if (seq !== lyricsSeq || lyrics.key !== key) return
      lyrics = { key, status: 'loaded', data, error: null }
      renderLyrics()
      updateLyricsActive(true)
    },
    (error) => {
      if (seq !== lyricsSeq || lyrics.key !== key) return
      lyrics = { key, status: 'error', data: null, error: errorText(error) }
      renderLyrics()
    }
  )
}

function ensureLyrics(snapshot) {
  if (!detail) return
  const key = trackKey(snapshot)
  if (lyrics.key === key && lyrics.status !== 'idle') {
    if (lyricsRenderedKey !== key) {
      renderLyrics()
      updateLyricsActive(true)
    }
    return
  }
  setLyrics(snapshot)
}

function renderLyrics() {
  const box = $('lyrics')
  if (!box) return
  lyricsRenderedKey = lyrics.key
  lyricsActiveIndex = -2
  lyricsFollow = true
  lyricsIgnoreScrollUntil = 0
  updateSyncVisibility()
  if (lyrics.status === 'idle' || lyrics.status === 'loading') {
    box.innerHTML = '<p class="empty">Looking up lyrics…</p>'
    return
  }
  if (lyrics.status === 'error') {
    box.innerHTML = `<p class="empty">Could not load lyrics: ${esc(lyrics.error || 'unknown error')}</p>`
    return
  }
  const data = lyrics.data
  if (!data || !data.found || !Array.isArray(data.lines) || data.lines.length === 0) {
    const message = data && data.error ? data.error : 'No lyrics found for this track.'
    box.innerHTML = `<p class="empty">${esc(message)}</p>`
    return
  }
  if (data.synced) {
    box.innerHTML = `<div class="lyrics-lines">${data.lines
      .map(
        (line, index) =>
          `<button class="lyric-line" type="button" data-act="lyric-seek" data-line="${index}" data-time="${esc(line.time)}">${esc(line.text || ' ')}</button>`
      )
      .join('')}</div><p class="lyrics-credit">Lyrics from LRCLIB · click a line to seek</p>`
  } else {
    box.innerHTML = `<div class="lyrics-lines plain">${data.lines
      .map((line) =>
        line.text ? `<p class="lyric-line plain">${esc(line.text)}</p>` : '<p class="lyric-line plain">&nbsp;</p>'
      )
      .join('')}</div><p class="lyrics-credit">Lyrics from LRCLIB</p>`
  }
}

function lyricsFollowable() {
  return (
    detail &&
    lyrics.status === 'loaded' &&
    Boolean(lyrics.data?.found) &&
    Boolean(lyrics.data?.synced) &&
    Array.isArray(lyrics.data?.lines) &&
    lyrics.data.lines.length > 0
  )
}

function updateSyncVisibility() {
  const button = $('sync-lyrics')
  if (!button) return
  button.hidden = !(lyricsFollowable() && !lyricsFollow)
}

function markLyricsUnfollowed() {
  if (!lyricsFollow || !lyricsFollowable()) return
  lyricsFollow = false
  updateSyncVisibility()
}

function onLyricsScroll() {
  if (performance.now() < lyricsIgnoreScrollUntil) return
  markLyricsUnfollowed()
}

function scrollLyricsTo(line, smooth) {
  const box = $('lyrics')
  if (!box || !line) return
  const boxRect = box.getBoundingClientRect()
  const lineRect = line.getBoundingClientRect()
  const max = Math.max(0, box.scrollHeight - box.clientHeight)
  const target = Math.max(
    0,
    Math.min(max, box.scrollTop + (lineRect.top - boxRect.top) - (box.clientHeight - lineRect.height) / 2)
  )
  if (Math.abs(target - box.scrollTop) < 1) return
  lyricsIgnoreScrollUntil = performance.now() + (smooth ? 900 : 200)
  try {
    if (smooth && typeof box.scrollTo === 'function') box.scrollTo({ top: target, behavior: 'smooth' })
    else box.scrollTop = target
  } catch {
    box.scrollTop = target
  }
}

function updateLyricsActive(force = false) {
  if (!detail || !lyrics || lyrics.status !== 'loaded' || !lyrics.data?.found || !lyrics.data.synced) {
    return
  }
  const lines = lyrics.data.lines || []
  const position = Number(state.snapshot?.position) || 0
  let active = -1
  for (let i = 0; i < lines.length; i++) {
    const time = lines[i].time
    if (time === null || time === undefined) continue
    if (time <= position + 0.15) active = i
    else break
  }
  if (active === lyricsActiveIndex && !force) return
  const previous = document.querySelector('.lyric-line.active')
  if (previous) previous.classList.remove('active')
  lyricsActiveIndex = active
  if (active >= 0) {
    const line = document.querySelector(`.lyric-line[data-line="${active}"]`)
    if (line) {
      line.classList.add('active')
      if (lyricsFollow) scrollLyricsTo(line, !force)
    }
  }
}

/* ------------------------------------------------------------------ state and actions */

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
  updateCover()
}

function update() {
  if (state.connection !== 'connected' || !state.snapshot) {
    updateOffline()
    return
  }
  updateConnected()
}

function setActionError(message) {
  actionError = message
  if (state.connection !== 'connected' || !state.snapshot) updateOffline()
  else updateActionError()
}

function setDetail(next) {
  detail = Boolean(next)
  try {
    localStorage.setItem(DETAIL_KEY, detail ? '1' : '0')
  } catch {
    // storage can be unavailable in some frames; the toggle still works for this page
  }
  if (state.connection === 'connected' && state.snapshot) {
    const panel = $('panel')
    if (panel) panel.classList.toggle('detail', detail)
    const now = $('now')
    if (now) {
      now.setAttribute('aria-expanded', String(detail))
      now.title = detail ? 'Back to Up next' : 'Show song details and lyrics'
    }
    if (detail) {
      lyricsFollow = true
      updateSyncVisibility()
      ensureLyrics(state.snapshot)
      updateLyricsActive(true)
    }
  }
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
  if (act === 'toggle-detail') {
    setDetail(!detail)
    return
  }
  if (act === 'jump') {
    const value = Number(target.getAttribute('data-index'))
    const id = target.getAttribute('data-id') || undefined
    if (Number.isFinite(value)) void send(id ? { cmd: 'jump', value, id } : { cmd: 'jump', value })
    return
  }
  if (act === 'move-up' || act === 'move-down') {
    const value = Number(target.getAttribute('data-index'))
    const id = target.getAttribute('data-id') || undefined
    const to = act === 'move-up' ? value - 1 : value + 1
    if (Number.isFinite(value) && to >= 0) {
      void send(id ? { cmd: 'move', value, to, id } : { cmd: 'move', value, to })
    }
    return
  }
  if (act === 'remove') {
    const value = Number(target.getAttribute('data-index'))
    const id = target.getAttribute('data-id') || undefined
    if (Number.isFinite(value)) void send(id ? { cmd: 'remove', value, id } : { cmd: 'remove', value })
    return
  }
  if (act === 'sync-lyrics') {
    lyricsFollow = true
    updateSyncVisibility()
    const active = lyricsActiveIndex >= 0 ? document.querySelector(`.lyric-line[data-line="${lyricsActiveIndex}"]`) : null
    const line = active || document.querySelector('.lyric-line')
    if (line) scrollLyricsTo(line, true)
    return
  }
  if (act === 'lyric-seek') {
    lyricsFollow = true
    updateSyncVisibility()
    const value = Number(target.getAttribute('data-time'))
    if (Number.isFinite(value) && value >= 0) void send({ cmd: 'seek', value })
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
    const current = $('cur')
    const text = clock(Number(target.value))
    if (current) current.textContent = text
    lastCur = text
  } else if (target.id === 'volume') {
    volumeDragging = true
    const text = `${target.value}%`
    const label = $('vol-label')
    if (label) label.textContent = text
    lastVolume = text
  }
})

app.addEventListener('change', (event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  if (target.id === 'seek') {
    seeking = false
    seekPendingUntil = Date.now() + 700
    const value = Math.max(0, Math.round(Number(target.value) || 0))
    const current = $('cur')
    const text = clock(value)
    if (current) current.textContent = text
    lastCur = text
    void send({ cmd: 'seek', value })
  } else if (target.id === 'volume') {
    volumeDragging = false
    volumePendingUntil = Date.now() + 700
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
