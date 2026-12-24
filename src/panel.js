// Aeri Remote HTML panel: now playing, cover art, transport/seek/volume, toggles, Up next,
// lyrics and song search. The DOM is built once and updated in place so one-second position
// pushes never replace the cover image or reset scroll positions.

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
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  playNext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l9 7-9 7z"/><path d="M18 5v14"/></svg>',
  album: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>',
  playlist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/><path d="M18 15v5l4-2.5z"/></svg>',
  artist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg>'
}

const LYRICS_KEY = 'aeri.lyrics'
let state = { connection: 'connecting', error: null, snapshot: null }
let cover = { id: null, url: null, dataUrl: null }
let coverVersion = 0
let failedCoverKey = ''
let actionError = null
let lyricsOpen = (() => {
  try {
    return localStorage.getItem(LYRICS_KEY) === '1'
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
let lyricTickTimer = 0
let lyricClock = {
  valid: false,
  trackKey: '',
  position: 0,
  at: 0,
  playing: false,
  lastBase: 0,
  lastBaseAt: 0
}
let searchOpen = false
let searchQuery = ''
let search = { query: '', status: 'idle', songs: [], albums: [], artists: [], playlists: [], error: null }
let searchSeq = 0
let searchDebounce = 0
let searchNotice = ''
let searchNoticeTimer = 0
let searchStack = []
let searchView = { type: 'results' }
let searchResultsScroll = 0
let searchShowAllSongs = false
let searchCollapsed = { albums: false, songs: false, artists: false, playlists: false }
let pendingPlayId = null
let pendingPlayUntil = 0
let collectionJob = null
let collectionJobSeq = 0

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
  collectionJob = null
  lyricClock.valid = false
  stopLyricsTicker()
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
    <div class="panel${lyricsOpen ? ' lyrics-open' : ''}${searchOpen ? ' searching' : ''}" id="panel">
      <div class="head">
        <div class="head-left">
          <h1>Aeri</h1>
        </div>
        <span class="badge" id="badge"></span>
      </div>

      <div class="now" id="now">
        <span class="cover" id="cover"></span>
        <span class="meta">
          <span class="title" id="title"></span>
          <span class="artist" id="artist"></span>
          <span class="album" id="album"></span>
        </span>
      </div>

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
        <button class="btn toggle" type="button" data-act="toggle-lyrics" id="act-lyrics" aria-pressed="false" title="Show lyrics">Lyrics</button>
      </div>

      <div id="action-error"></div>

      <div class="search-bar" id="search-bar">
        <input class="search-input" id="search-input" type="search" placeholder="Search songs, albums, artists" autocomplete="off" spellcheck="false" aria-label="Search songs, albums, artists">
        <button class="search-clear" id="search-clear" type="button" data-act="search-clear" aria-label="Clear search" title="Clear search" hidden>${ICON.remove}</button>
      </div>

      <div class="search-section" id="search-section">
        <p class="search-note" id="search-note" hidden></p>
        <div class="search-results" id="search-results"></div>
        <div class="search-detail" id="search-detail" hidden></div>
        <div class="search-browse" id="search-browse" hidden></div>
      </div>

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
  renderSearchView()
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
  if (items.length === 0) return '<p class="empty">Nothing queued after this track.</p>'
  return items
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
    more.textContent =
      items.length >= 50 ? 'Showing the first 50 queued songs (Aeri remote limit)' : ''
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
  updateLyricClock(snapshot)
  const panel = $('panel')
  if (panel) {
    panel.classList.toggle('lyrics-open', lyricsOpen)
    panel.classList.toggle('searching', searchOpen)
  }
  checkPendingPlay(snapshot)
  pumpCollectionJob(snapshot)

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
  updateToggleButton('act-lyrics', lyricsOpen, 'Lyrics', lyricsOpen ? 'Hide lyrics' : 'Show lyrics')

  updateActionError()
  updateQueue(snapshot)
  if (lyricsOpen) ensureLyrics(snapshot)
  updateLyricsTicker()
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
  if (!lyricsOpen) return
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
  const provider = data.provider || 'LRCLIB'
  const lineMarkup = (line, index) => {
    const words = Array.isArray(line.words) && line.words.length > 0 ? line.words : null
    const content = words
      ? `<span class="lyric-words">${words
          .map(
            (word) =>
              `<span class="lyric-word" data-start="${esc(word.start)}" data-end="${esc(word.end)}">${esc(word.text)}</span>`
          )
          .join('')}</span>`
      : `<span class="lyric-text">${esc(line.text || ' ')}</span>`
    const romanization = line.romanization
      ? `<span class="lyric-romanization">${esc(line.romanization)}</span>`
      : ''
    const translation = line.translation
      ? `<span class="lyric-translation">${esc(line.translation)}</span>`
      : ''
    return `<button class="lyric-line" type="button" data-act="lyric-seek" data-line="${index}" data-time="${esc(line.time)}">${content}${romanization}${translation}</button>`
  }
  if (data.synced) {
    box.innerHTML = `<div class="lyrics-lines">${data.lines
      .map(lineMarkup)
      .join('')}</div><p class="lyrics-credit">Lyrics from ${esc(provider)}${data.wordSynced ? ' · word-synced' : ''} · click a line to seek</p>`
  } else {
    box.innerHTML = `<div class="lyrics-lines plain">${data.lines
      .map((line) =>
        line.text ? `<p class="lyric-line plain">${esc(line.text)}</p>` : '<p class="lyric-line plain">&nbsp;</p>'
      )
      .join('')}</div><p class="lyrics-credit">Lyrics from ${esc(provider)}</p>`
  }
}

function lyricsFollowable() {
  return (
    lyricsOpen &&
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

function updateLyricClock(snapshot) {
  const now = performance.now()
  const key = trackKey(snapshot)
  const base = Math.max(0, Number(snapshot.position) || 0)
  const playing = Boolean(snapshot.playing)
  const duration = Number(snapshot.duration) || 0
  const clamp = (value) => {
    const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
    return Math.max(0, Math.min(max, value))
  }
  if (!lyricClock.valid || lyricClock.trackKey !== key) {
    lyricClock = {
      valid: true,
      trackKey: key,
      position: clamp(base),
      at: now,
      playing,
      lastBase: base,
      lastBaseAt: now
    }
    return
  }
  const elapsed = lyricClock.playing ? Math.max(0, (now - lyricClock.at) / 1000) : 0
  const estimate = clamp(lyricClock.position + Math.min(3, elapsed))
  const baseChanged = lyricClock.lastBase !== base
  const baseJumpedQuickly = baseChanged && now - lyricClock.lastBaseAt < 650
  if (baseChanged) {
    lyricClock.lastBase = base
    lyricClock.lastBaseAt = now
  }
  if (Date.now() < seekPendingUntil) {
    lyricClock.playing = playing
    return
  }
  if (baseJumpedQuickly || Math.abs(base - estimate) > 1.35) {
    lyricClock.position = clamp(base)
    lyricClock.at = now
    lyricClock.playing = playing
    return
  }
  if (playing) {
    if (!lyricClock.playing) {
      lyricClock.position = estimate
      lyricClock.at = now
    }
    lyricClock.playing = true
  } else {
    lyricClock.position = estimate
    lyricClock.at = now
    lyricClock.playing = false
  }
}

function currentLyricPosition() {
  const snapshot = state.snapshot
  if (!snapshot) return 0
  if (!lyricClock.valid || lyricClock.trackKey !== trackKey(snapshot)) updateLyricClock(snapshot)
  const now = performance.now()
  const elapsed = lyricClock.playing ? Math.min(3, Math.max(0, (now - lyricClock.at) / 1000)) : 0
  const duration = Number(snapshot.duration) || 0
  const position = lyricClock.position + elapsed
  const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
  return Math.max(0, Math.min(max, position))
}

function setLyricPosition(position) {
  const snapshot = state.snapshot
  if (!snapshot) return
  const duration = Number(snapshot.duration) || 0
  const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
  const value = Math.max(0, Math.min(max, Number(position) || 0))
  lyricClock = {
    valid: true,
    trackKey: trackKey(snapshot),
    position: value,
    at: performance.now(),
    playing: Boolean(snapshot.playing),
    lastBase: lyricClock.valid ? lyricClock.lastBase : Number(snapshot.position) || 0,
    lastBaseAt: performance.now()
  }
}

function stopLyricsTicker() {
  if (lyricTickTimer) {
    clearInterval(lyricTickTimer)
    lyricTickTimer = 0
  }
}

function updateLyricsTicker() {
  const shouldTick =
    lyricsOpen &&
    state.connection === 'connected' &&
    Boolean(state.snapshot) &&
    Boolean(state.snapshot.playing)
  if (shouldTick && !lyricTickTimer) {
    lyricTickTimer = setInterval(() => {
      updateLyricsActive()
    }, 60)
  } else if (!shouldTick && lyricTickTimer) {
    stopLyricsTicker()
  }
}

function updateLyricsActive(force = false) {
  if (!lyricsOpen || !lyrics || lyrics.status !== 'loaded' || !lyrics.data?.found || !lyrics.data.synced) {
    return
  }
  const lines = lyrics.data.lines || []
  const position = currentLyricPosition()
  let active = -1
  for (let i = 0; i < lines.length; i++) {
    const time = lines[i].time
    if (time === null || time === undefined) continue
    if (time <= position + 0.05) active = i
    else break
  }
  if (active === lyricsActiveIndex && !force) {
    if (active >= 0) {
      const currentLine = document.querySelector(`.lyric-line[data-line="${active}"]`)
      if (currentLine) updateLyricsWordProgress(currentLine, position)
    }
    return
  }
  const previous = document.querySelector('.lyric-line.active')
  if (previous) {
    previous.classList.remove('active')
    resetLyricsWordProgress(previous)
  }
  lyricsActiveIndex = active
  if (active >= 0) {
    const line = document.querySelector(`.lyric-line[data-line="${active}"]`)
    if (line) {
      line.classList.add('active')
      updateLyricsWordProgress(line, position)
      if (lyricsFollow) scrollLyricsTo(line, !force)
    }
  }
}

function resetLyricsWordProgress(line) {
  for (const word of line.querySelectorAll('.lyric-word')) {
    word.style.setProperty('--p', '0')
    word.dataset.p = '0'
    word.classList.remove('current')
  }
}

function updateLyricsWordProgress(line, position) {
  const words = line.querySelectorAll('.lyric-word')
  if (words.length === 0) return
  for (const word of words) {
    const start = Number(word.dataset.start)
    const end = Number(word.dataset.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const progress = Math.max(0, Math.min(1, (position - start) / Math.max(0.05, end - start)))
    const rounded = Math.round(progress * 1000) / 1000
    if (word.dataset.p !== String(rounded)) {
      word.dataset.p = String(rounded)
      word.style.setProperty('--p', String(rounded))
    }
    const current = position >= start && position < end
    if (current !== word.classList.contains('current')) word.classList.toggle('current', current)
  }
}

/* ------------------------------------------------------------------ search */

function searchTrackMeta(item) {
  const duration = item.duration !== null && item.duration !== undefined ? clock(item.duration) : ''
  return [item.artist || 'Unknown artist', item.album || '', duration].filter(Boolean).join(' · ')
}

function searchTrackRowMarkup(item, subtitle) {
  const title = item.title || 'Untitled'
  const sub = subtitle === undefined ? searchTrackMeta(item) : subtitle
  return `
    <div class="track-row search-row">
      <button class="search-play" type="button" data-act="search-play" data-id="${esc(item.id)}" aria-label="Play ${esc(title)} now" title="Play now">
        <span class="track-icon">${ICON.smallPlay}</span>
      </button>
      <button class="search-title" type="button" data-act="search-details" data-id="${esc(item.id)}" title="Show song details">
        <span class="track-text">
          <span class="track-title">${esc(title)}</span>
          ${sub ? `<span class="track-sub">${esc(sub)}</span>` : ''}
        </span>
      </button>
      <span class="track-tools">
        <button class="tool" type="button" data-act="search-play-next" data-id="${esc(item.id)}" data-title="${esc(title)}" aria-label="Play ${esc(title)} next" title="Play next">${ICON.playNext}</button>
        <button class="tool" type="button" data-act="search-enqueue" data-id="${esc(item.id)}" data-title="${esc(title)}" aria-label="Add ${esc(title)} to queue" title="Add to queue">${ICON.plus}</button>
      </span>
    </div>`
}

function searchCardRowMarkup(kind, card) {
  const title = card.title || 'Untitled'
  const subtitle = card.subtitle || ''
  return `
    <div class="track-row search-row">
      <button class="search-title browse-title" type="button" data-act="browse-${kind}" data-id="${esc(card.id)}" title="Open ${esc(title)}">
        <span class="track-icon">${kind === 'album' ? ICON.album : kind === 'playlist' ? ICON.playlist : ICON.artist}</span>
        <span class="track-text">
          <span class="track-title">${esc(title)}</span>
          ${subtitle ? `<span class="track-sub">${esc(subtitle)}</span>` : ''}
        </span>
      </button>
    </div>`
}

function searchGroup(key, title, body, action = '', collapsible = true) {
  const collapsed = collapsible && Boolean(searchCollapsed[key])
  const heading = collapsible
    ? `<button class="search-group-toggle" type="button" data-act="search-toggle-group" data-group="${esc(key)}" aria-expanded="${collapsed ? 'false' : 'true'}"><span class="search-group-chevron">${ICON.down}</span><span class="search-group-title">${esc(title)}</span></button>`
    : `<div class="search-group-title">${esc(title)}</div>`
  return `<div class="search-group${collapsed ? ' collapsed' : ''}"><div class="search-group-head">${heading}${action}</div>${collapsed ? '' : `<div class="search-group-body">${body}</div>`}</div>`
}

function searchResultsMarkup(search) {
  const songs = Array.isArray(search.songs) ? search.songs : []
  const albums = Array.isArray(search.albums) ? search.albums : []
  const artists = Array.isArray(search.artists) ? search.artists : []
  const playlists = Array.isArray(search.playlists) ? search.playlists : []
  const shownSongs = searchShowAllSongs ? songs : songs.slice(0, 5)
  const groups = []
  if (albums.length > 0) {
    groups.push(
      searchGroup(
        'albums',
        'Albums',
        albums
          .slice(0, 5)
          .map((card) => searchCardRowMarkup('album', card))
          .join('')
      )
    )
  }
  if (songs.length > 0) {
    const toggle =
      songs.length > 5
        ? `<button class="btn search-more" type="button" data-act="search-songs-toggle">${searchShowAllSongs ? 'Show less' : 'Show all'}</button>`
        : ''
    groups.push(
      searchGroup(
        'songs',
        'Songs',
        shownSongs.map((item) => searchTrackRowMarkup(item)).join(''),
        toggle
      )
    )
  }
  if (artists.length > 0) {
    groups.push(
      searchGroup(
        'artists',
        'Artists',
        artists
          .slice(0, 5)
          .map((card) => searchCardRowMarkup('artist', card))
          .join('')
      )
    )
  }
  if (playlists.length > 0) {
    groups.push(
      searchGroup(
        'playlists',
        'Playlists',
        playlists
          .slice(0, 5)
          .map((card) => searchCardRowMarkup('playlist', card))
          .join('')
      )
    )
  }
  if (groups.length === 0) return '<p class="empty">No results found.</p>'
  return groups.join('')
}

function renderSearchResults(resetScroll = true) {
  const box = $('search-results')
  if (!box) return
  let html
  if (search.status === 'loading') {
    html = '<p class="empty">Searching…</p>'
  } else if (search.status === 'error') {
    html = `<p class="empty">${esc(search.error || 'Search failed.')}</p>`
  } else if (search.status === 'loaded') {
    html = searchResultsMarkup(search)
  } else {
    html = ''
  }
  box.innerHTML = html
  if (resetScroll) box.scrollTop = 0
}

function inlineBrowseLink(kind, id, text) {
  return `<button class="inline-link" type="button" data-act="browse-${kind}" data-id="${esc(id)}">${esc(text)}</button>`
}

function searchDetailMarkup(item) {
  const title = item.title || 'Untitled'
  const artist = item.artist || 'Unknown artist'
  const artistHtml = item.artistId ? inlineBrowseLink('artist', item.artistId, artist) : esc(artist)
  const metaParts = []
  if (item.album) {
    metaParts.push(item.albumId ? inlineBrowseLink('album', item.albumId, item.album) : esc(item.album))
  }
  if (item.duration !== null && item.duration !== undefined) metaParts.push(esc(clock(item.duration)))
  return `
    <div class="search-detail-head">
      <button class="btn search-back" type="button" data-act="search-back">${ICON.back}<span>Back</span></button>
    </div>
    <div class="search-card">
      <div class="search-card-title">${esc(title)}</div>
      <div class="search-card-artist">${artistHtml}</div>
      ${metaParts.length ? `<div class="search-card-meta">${metaParts.join(' · ')}</div>` : ''}
    </div>
    <div class="search-actions">
      <button class="btn primary" type="button" data-act="search-play" data-id="${esc(item.id)}" title="Play ${esc(title)} now">${ICON.smallPlay}<span>Play now</span></button>
      <button class="btn" type="button" data-act="search-play-next" data-id="${esc(item.id)}" data-title="${esc(title)}">${ICON.playNext}<span>Play next</span></button>
      <button class="btn" type="button" data-act="search-enqueue" data-id="${esc(item.id)}" data-title="${esc(title)}">${ICON.plus}<span>Add to queue</span></button>
    </div>`
}

function searchBrowseMarkup(view) {
  const head = `<div class="search-detail-head"><button class="btn search-back" type="button" data-act="search-back">${ICON.back}<span>Back</span></button></div>`
  if (view.status === 'loading') {
    return `${head}<p class="empty">Loading…</p>`
  }
  if (view.status === 'error' || !view.data || view.data.error) {
    return `${head}<p class="empty">${esc(view.error || view.data?.error || 'Could not load this page.')}</p>`
  }
  const data = view.data
  if (data.kind === 'discography') {
    const items = Array.isArray(data.albumSections?.[0]?.items) ? data.albumSections[0].items : []
    const list = items.length
      ? items.map((card) => searchCardRowMarkup('album', card)).join('')
      : '<p class="empty">No albums found.</p>'
    return `${head}${searchGroup(
      `browse-${data.id}-discography`,
      view.label || 'Albums',
      list
    )}`
  }
  const title =
    data.title || (data.kind === 'artist' ? 'Artist' : data.kind === 'playlist' ? 'Playlist' : 'Album')
  const artistHtml =
    data.kind === 'album' && data.artist
      ? data.artistId
        ? inlineBrowseLink('artist', data.artistId, data.artist)
        : esc(data.artist)
      : ''
  const subtitle =
    data.subtitle && !(data.kind === 'artist' && data.subtitle === 'Artist') ? data.subtitle : ''
  const tracks = Array.isArray(data.tracks) ? data.tracks : []
  const trackSubtitle = (item) => {
    if (data.kind === 'album') {
      return item.duration !== null && item.duration !== undefined ? clock(item.duration) : ''
    }
    if (data.kind === 'playlist') {
      return [
        item.artist || '',
        item.duration !== null && item.duration !== undefined ? clock(item.duration) : ''
      ]
        .filter(Boolean)
        .join(' · ')
    }
    return [
      item.album || '',
      item.duration !== null && item.duration !== undefined ? clock(item.duration) : ''
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const list = tracks.length
    ? tracks.map((item) => searchTrackRowMarkup(item, trackSubtitle(item))).join('')
    : '<p class="empty">No songs found.</p>'
  const allSongsAction =
    data.kind === 'artist' && data.allSongs && data.allSongs.id
      ? `<button class="btn search-more" type="button" data-act="browse-songs" data-id="${esc(data.allSongs.id)}" data-params="${esc(data.allSongs.params || '')}">Show all</button>`
      : ''
  const albumSections = Array.isArray(data.albumSections) ? data.albumSections : []
  const extraSections = albumSections
    .map((section, index) => {
      const more =
        section.more && section.more.id
          ? `<button class="btn search-more" type="button" data-act="browse-discography" data-id="${esc(section.more.id)}" data-params="${esc(section.more.params || '')}" data-label="${esc(section.title || 'Albums')}">Show all</button>`
          : ''
      return searchGroup(
        `browse-${data.id}-${index}`,
        section.title || 'Albums',
        (Array.isArray(section.items) ? section.items : [])
          .map((card) => searchCardRowMarkup('album', card))
          .join(''),
        more
      )
    })
    .join('')
  const collectionActions =
    (data.kind === 'album' || data.kind === 'playlist') && tracks.length > 0
      ? `<div class="search-actions">
          <button class="btn primary" type="button" data-act="browse-play-all">${ICON.smallPlay}<span>Play</span></button>
          <button class="btn" type="button" data-act="browse-shuffle-all"><span>Shuffle</span></button>
        </div>`
      : ''
  return `${head}
    <div class="search-card">
      <div class="search-card-title">${esc(title)}</div>
      ${artistHtml ? `<div class="search-card-artist">${artistHtml}</div>` : ''}
      ${subtitle ? `<div class="search-card-meta">${esc(subtitle)}</div>` : ''}
    </div>
    ${collectionActions}
    ${searchGroup(
      `browse-${data.kind}-${data.id}-songs`,
      data.kind === 'artist' ? 'Top songs' : 'Songs',
      list,
      allSongsAction
    )}
    ${extraSections}`
}

function resetSearchNavigation() {
  searchStack = []
  searchView = { type: 'results' }
  searchResultsScroll = 0
  searchShowAllSongs = false
}

function findSearchTrack(id) {
  const lists = []
  if (search && Array.isArray(search.songs)) lists.push(search.songs)
  for (const view of [searchView, ...searchStack]) {
    if (view && view.type === 'browse' && view.data && Array.isArray(view.data.tracks)) {
      lists.push(view.data.tracks)
    }
  }
  for (const list of lists) {
    const found = list.find((item) => item && item.id === id)
    if (found) return found
  }
  return null
}

function pushSearchView(next) {
  if (searchView.type !== 'results') searchStack.push(searchView)
  searchView = next
  renderSearchView()
}

function popSearchView() {
  searchView = searchStack.pop() || { type: 'results' }
  renderSearchView()
}

function renderSearchView() {
  const input = $('search-input')
  if (input && input.value !== searchQuery) input.value = searchQuery
  const clearButton = $('search-clear')
  if (clearButton) clearButton.hidden = searchQuery.length === 0
  const view = searchView
  const inResults = view.type === 'results'
  const section = $('search-section')
  if (section) section.classList.toggle('detail', !inResults)
  const resultsBox = $('search-results')
  if (resultsBox) resultsBox.hidden = !inResults
  const detail = $('search-detail')
  if (detail) {
    detail.hidden = view.type !== 'detail'
    detail.innerHTML = view.type === 'detail' ? searchDetailMarkup(view.track) : ''
  }
  const browseBox = $('search-browse')
  if (browseBox) {
    browseBox.hidden = view.type !== 'browse'
    browseBox.innerHTML = view.type === 'browse' ? searchBrowseMarkup(view) : ''
  }
  const note = $('search-note')
  if (note) {
    setText(note, searchNotice)
    note.hidden = !searchNotice
  }
  renderSearchResults(false)
  if (resultsBox && inResults) resultsBox.scrollTop = searchResultsScroll
}

function openSearchBrowse(kind, id, params = null, label = '') {
  if (!id) return
  const view = { type: 'browse', kind, id, params, label, status: 'loading', data: null, error: null }
  pushSearchView(view)
  const input = { kind, id }
  if (params) input.params = params
  void request('aeri.browse', input).then(
    (result) => {
      if (searchView !== view) return
      const error = result && typeof result.error === 'string' && result.error ? result.error : null
      view.status = error ? 'error' : 'loaded'
      view.data = result && typeof result === 'object' ? result : null
      view.error = error
      renderSearchView()
    },
    (error) => {
      if (searchView !== view) return
      view.status = 'error'
      view.error = errorText(error)
      renderSearchView()
    }
  )
}

function showSearchNotice(message, sticky = false) {
  searchNotice = message
  clearTimeout(searchNoticeTimer)
  searchNoticeTimer = 0
  const note = $('search-note')
  if (note) {
    setText(note, message)
    note.hidden = !message
  }
  if (message && !sticky) {
    searchNoticeTimer = setTimeout(() => {
      searchNotice = ''
      searchNoticeTimer = 0
      const current = $('search-note')
      if (current) {
        current.hidden = true
        current.textContent = ''
      }
    }, 2600)
  }
}

function clearSearch() {
  cancelSearchDebounce()
  searchSeq++
  resetSearchNavigation()
  searchQuery = ''
  searchNotice = ''
  if (searchNoticeTimer) {
    clearTimeout(searchNoticeTimer)
    searchNoticeTimer = 0
  }
  search = { query: '', status: 'idle', songs: [], albums: [], artists: [], playlists: [], error: null }
  searchOpen = false
  const panel = $('panel')
  if (panel) panel.classList.remove('searching')
  const input = $('search-input')
  if (input) {
    input.value = ''
    input.focus()
  }
  renderSearchView()
}

function setSearchOpen(next) {
  searchOpen = Boolean(next)
  const panel = $('panel')
  if (panel) panel.classList.toggle('searching', searchOpen)
  if (searchOpen) {
    renderSearchView()
  } else {
    resetSearchNavigation()
  }
}

function cancelSearchDebounce() {
  if (searchDebounce) {
    clearTimeout(searchDebounce)
    searchDebounce = 0
  }
}

function scheduleSearch() {
  cancelSearchDebounce()
  const query = searchQuery.trim()
  if (!query) {
    clearSearch()
    return
  }
  if (search.query !== query) {
    search = { query, status: 'loading', songs: [], albums: [], artists: [], playlists: [], error: null }
    renderSearchView()
  }
  searchDebounce = setTimeout(() => {
    searchDebounce = 0
    void runSearch(query)
  }, 350)
}

async function runSearch(query) {
  cancelSearchDebounce()
  const clean = String(query || '').trim()
  if (!clean) return
  const seq = ++searchSeq
  resetSearchNavigation()
  search = { query: clean, status: 'loading', songs: [], albums: [], artists: [], playlists: [], error: null }
  renderSearchView()
  try {
    const result = await request('aeri.search', { query: clean })
    if (seq !== searchSeq) return
    const songs = Array.isArray(result?.songs) ? result.songs : []
    const albums = Array.isArray(result?.albums) ? result.albums : []
    const artists = Array.isArray(result?.artists) ? result.artists : []
    const playlists = Array.isArray(result?.playlists) ? result.playlists : []
    const error = typeof result?.error === 'string' && result.error ? result.error : null
    search = { query: clean, status: error ? 'error' : 'loaded', songs, albums, artists, playlists, error }
  } catch (error) {
    if (seq !== searchSeq) return
    search = { query: clean, status: 'error', songs: [], albums: [], artists: [], playlists: [], error: errorText(error) }
  }
  renderSearchView()
}

function checkPendingPlay(snapshot) {
  if (!pendingPlayId) return
  if (Date.now() > pendingPlayUntil) {
    pendingPlayId = null
    return
  }
  if (snapshot.id && snapshot.id === pendingPlayId) {
    pendingPlayId = null
    return
  }
  const items = Array.isArray(snapshot.up_next) ? snapshot.up_next : []
  const entry = items.find((item) => item && item.id === pendingPlayId)
  if (!entry) return
  const id = pendingPlayId
  pendingPlayId = null
  const value = Number(entry.index)
  if (Number.isFinite(value)) void send(id ? { cmd: 'jump', value, id } : { cmd: 'jump', value })
}

function startCollectionJob(mode, title, tracks) {
  const ids = []
  const seen = new Set()
  for (const track of Array.isArray(tracks) ? tracks : []) {
    const id = track && typeof track.id === 'string' ? track.id : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  if (ids.length === 0) return
  if (mode === 'shuffle') {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const temp = ids[i]
      ids[i] = ids[j]
      ids[j] = temp
    }
  }
  const label = title || (mode === 'shuffle' ? 'Playlist' : 'Album')
  const job = {
    token: ++collectionJobSeq,
    mode,
    title: label,
    ids,
    phase: 'first',
    nextRestIndex: ids.length - 1,
    waitingId: ids[0],
    jumpSent: false,
    waitingUntil: Date.now() + 12000
  }
  collectionJob = job
  showSearchNotice(`${mode === 'shuffle' ? 'Shuffling' : 'Playing'} “${label}”…`, true)
  void send({ cmd: 'enqueue', value: ids[0], next: true })
}

function advanceCollectionJob(job) {
  if (!collectionJob || collectionJob.token !== job.token) return
  if (job.nextRestIndex < 1) {
    collectionJob = null
    showSearchNotice(`${job.mode === 'shuffle' ? 'Shuffling' : 'Playing'} “${job.title}”`)
    return
  }
  const id = job.ids[job.nextRestIndex]
  job.nextRestIndex -= 1
  job.waitingId = id
  job.waitingUntil = Date.now() + 12000
  const sent = 1 + (job.ids.length - 1 - job.nextRestIndex)
  showSearchNotice(
    `${job.mode === 'shuffle' ? 'Shuffling' : 'Playing'} “${job.title}” · ${sent}/${job.ids.length}`,
    true
  )
  void send({ cmd: 'enqueue', value: id, next: true })
}

function pumpCollectionJob(snapshot) {
  const job = collectionJob
  if (!job) return
  if (Date.now() > job.waitingUntil) {
    collectionJob = null
    showSearchNotice(`Could not queue all songs from “${job.title}”`)
    return
  }
  const items = Array.isArray(snapshot.up_next) ? snapshot.up_next : []
  const first = items[0]
  if (job.phase === 'first') {
    if (snapshot.id && snapshot.id === job.waitingId) {
      job.phase = 'rest'
      advanceCollectionJob(job)
      return
    }
    if (!job.jumpSent && first && first.id === job.waitingId) {
      const value = Number(first.index)
      if (Number.isFinite(value)) {
        job.jumpSent = true
        job.waitingUntil = Date.now() + 12000
        void send({ cmd: 'jump', value, id: job.waitingId })
      }
    }
    return
  }
  const waiting = job.waitingId
  if ((first && first.id === waiting) || (snapshot.id && snapshot.id === waiting)) {
    advanceCollectionJob(job)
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

function setLyricsOpen(next) {
  lyricsOpen = Boolean(next)
  try {
    localStorage.setItem(LYRICS_KEY, lyricsOpen ? '1' : '0')
  } catch {
    // storage can be unavailable in some frames; the toggle still works for this page
  }
  if (state.connection === 'connected' && state.snapshot) {
    const panel = $('panel')
    if (panel) panel.classList.toggle('lyrics-open', lyricsOpen)
    updateToggleButton('act-lyrics', lyricsOpen, 'Lyrics', lyricsOpen ? 'Hide lyrics' : 'Show lyrics')
    if (lyricsOpen) {
      lyricsFollow = true
      updateSyncVisibility()
      ensureLyrics(state.snapshot)
      updateLyricClock(state.snapshot)
      updateLyricsActive(true)
    }
  }
  updateLyricsTicker()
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
  if (act === 'toggle-lyrics') {
    setLyricsOpen(!lyricsOpen)
    return
  }
  if (act === 'search-clear') {
    clearSearch()
    return
  }
  if (act === 'browse-play-all' || act === 'browse-shuffle-all') {
    if (
      searchView.type === 'browse' &&
      searchView.data &&
      (searchView.data.kind === 'album' || searchView.data.kind === 'playlist')
    ) {
      startCollectionJob(
        act === 'browse-shuffle-all' ? 'shuffle' : 'play',
        searchView.data.title,
        searchView.data.tracks
      )
    }
    return
  }
  if (act === 'browse-songs') {
    const id = target.getAttribute('data-id') || ''
    const params = target.getAttribute('data-params') || null
    if (id) openSearchBrowse('songs', id, params)
    return
  }
  if (act === 'browse-discography') {
    const id = target.getAttribute('data-id') || ''
    const params = target.getAttribute('data-params') || null
    const label = target.getAttribute('data-label') || 'Albums'
    if (id) openSearchBrowse('discography', id, params, label)
    return
  }
  if (act === 'search-songs-toggle') {
    const box = $('search-results')
    if (box) searchResultsScroll = box.scrollTop
    searchShowAllSongs = !searchShowAllSongs
    renderSearchView()
    return
  }
  if (act === 'search-toggle-group') {
    const group = target.getAttribute('data-group') || ''
    if (group) {
      const box = $('search-results')
      if (box) searchResultsScroll = box.scrollTop
      searchCollapsed[group] = !searchCollapsed[group]
      renderSearchView()
    }
    return
  }
  if (act === 'browse-album' || act === 'browse-artist' || act === 'browse-playlist') {
    const id = target.getAttribute('data-id') || ''
    const kind = act === 'browse-artist' ? 'artist' : act === 'browse-playlist' ? 'playlist' : 'album'
    if (id) openSearchBrowse(kind, id)
    return
  }
  if (act === 'search-details') {
    const id = target.getAttribute('data-id') || ''
    const item = findSearchTrack(id)
    if (!item) return
    if (searchView.type === 'results') {
      const resultsBox = $('search-results')
      searchResultsScroll = resultsBox ? resultsBox.scrollTop : 0
    }
    pushSearchView({ type: 'detail', track: item })
    return
  }
  if (act === 'search-back') {
    popSearchView()
    return
  }
  if (act === 'search-play') {
    const id = target.getAttribute('data-id') || ''
    if (!id) return
    const track = findSearchTrack(id)
    const title = track?.title || 'Song'
    pendingPlayId = id
    pendingPlayUntil = Date.now() + 15000
    void send({ cmd: 'enqueue', value: id, next: true })
    showSearchNotice(`Playing “${title}” now`)
    return
  }
  if (act === 'search-play-next') {
    const id = target.getAttribute('data-id') || ''
    if (!id) return
    const title = target.getAttribute('data-title') || 'Song'
    void send({ cmd: 'enqueue', value: id, next: true })
    showSearchNotice(`“${title}” will play next`)
    return
  }
  if (act === 'search-enqueue') {
    const id = target.getAttribute('data-id') || ''
    if (!id) return
    const title = target.getAttribute('data-title') || 'Song'
    void send({ cmd: 'enqueue', value: id, next: false })
    showSearchNotice(`Added “${title}” to queue`)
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
    if (Number.isFinite(value) && value >= 0) {
      seekPendingUntil = Date.now() + 1200
      setLyricPosition(value)
      updateLyricsActive(true)
      void send({ cmd: 'seek', value })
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
  } else if (target.id === 'search-input') {
    searchQuery = target.value
    if (!searchQuery.trim()) {
      clearSearch()
      return
    }
    resetSearchNavigation()
    setSearchOpen(true)
    scheduleSearch()
  }
})

app.addEventListener('keydown', (event) => {
  const target = event.target
  if (event.key === 'Escape') {
    if (searchView.type !== 'results') {
      event.preventDefault()
      popSearchView()
      return
    }
    if (searchOpen && searchQuery.trim()) {
      event.preventDefault()
      clearSearch()
      return
    }
  }
  if (event.key === 'Enter' && target instanceof Element && target.id === 'search-input') {
    event.preventDefault()
    const query = searchQuery.trim()
    if (query) void runSearch(query)
  }
})

app.addEventListener('change', (event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  if (target.id === 'seek') {
    seeking = false
    seekPendingUntil = Date.now() + 1200
    const value = Math.max(0, Math.round(Number(target.value) || 0))
    setLyricPosition(value)
    updateLyricsActive(true)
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
