# Aeri Remote

Control [Aeri](https://aerimusic.app/) (formerly **ytm-rs**) from Orca's right sidebar, status bar
and keyboard shortcuts, using Aeri's built-in local remote-control WebSocket.

## Requirements

- Orca `>=1.4.300`
- Aeri / ytm-rs `0.5.0` or newer (the build with remote control)
- In Aeri: **Settings → Connections → Stream Deck** turned on. Aeri must be running, and its
  remote control listens on `ws://127.0.0.1:26540`.

The plugin worker runs on Orca's desktop host (Windows in this setup), so it reaches the Aeri
running on the same computer even when your Orca workspaces live in WSL.

## What it adds

- **Aeri sidebar panel (HTML panel):** album cover art, now playing (title, artist, album),
  play/pause, previous/next, seek slider, volume slider, shuffle/repeat, like/dislike, and the
  Up next queue (click a row to jump to it, reorder with up/down, or remove it). Up next lists
  every queued song Aeri's remote snapshot carries (up to 50).
- **Lyrics:** click the **Lyrics** button beside Dislike to replace Up next with the current track's
  lyrics; click it again to return to Up next. Lyrics are fetched lazily only when this view is
  open, from Aeri's Better Lyrics stream (Better Lyrics / BiniLyrics / QQ Music / KuGou word- and
  syllable-timed lyrics, with translations/romanizations when the source supplies them), falling
  back to [LRCLIB](https://lrclib.net). The active line is timed with a smoothly interpolated clock
  between Aeri's one-second position snapshots; word-synced lyrics fill word-by-word (and
  letter-by-letter), lines highlight and scroll with playback, and clicking a line seeks there.
  Plain lyrics are shown when no synced version exists. The now-playing card and controls stay
  visible while lyrics scroll. If you manually scroll away from the active line, auto-follow pauses
  and a **Sync lyrics** button appears to jump back to the current line and resume following.
- **Song search:** the search bar is always available under the controls; type to search YouTube
  Music for songs, albums and artists, and use the clear **×** to return to Up next / lyrics.
  Results are grouped into **Albums**, **Songs**, **Artists** and **Playlists** sections (click a
  section heading to fold/unfold it; with Show all for songs; Top songs and album track lists fold
  too). The play button on the left plays a song now without closing the search results; the
  row tools offer **Play next** and **Add to queue**. Click a song's title to open its details
  sub-tab, where the artist and album names are clickable; artist pages show their albums and
  singles/EPs with **Show all** buttons and a **Show all** button for all songs, album and
  playlist pages have **Play** and **Shuffle** buttons for the whole list and show their tracks.
  Press Esc to step back. Search uses YouTube Music's public catalog, so it does not need your Aeri
  account; playback and queueing still go through Aeri.
- **Status bar item:** `♪ Song` / `‖ Song`, click to play or pause; shows `aeri off` with a setup
  tooltip when Aeri is not reachable.
- **Commands and shortcuts** (all remappable in Orca Settings → Shortcuts / `~/.orca/keybindings.json`):
  - `Aeri: Play / Pause` — default `Mod+Alt+Shift+P`
  - `Aeri: Next track` — default `Mod+Alt+Shift+N`
  - `Aeri: Previous track`
  - `Aeri: Like / Unlike`
  - `Aeri: Dislike / Undo dislike`
  - `Aeri: Toggle shuffle`
  - `Aeri: Cycle repeat`
  - `Aeri: Volume up` / `Aeri: Volume down`

Aeri's remote protocol controls the current queue and playback. To browse/search your YouTube
Music library or change playlists, use Aeri itself; the Orca panel mirrors and controls what is
playing.

## Cover art

The HTML panel can show dynamic images (Orca's components `Image` accepts only static plugin
files). The worker:

- accepts only `cover_url` values on YouTube/Google image hosts (`*.googleusercontent.com`,
  `*.ggpht.com`, `*.ytimg.com`)
- fetches the image with an 8-second timeout, requires an `image/*` content type, caps it at
  160 KiB, and converts it to a `data:` URL for the panel
- caches the last 24 covers and posts `aeri.cover` when the track's art changes
- the panel falls back to a ♪ tile when there is no cover or the image fails to load

The panel frame itself makes no network requests.

The search box sends your query from the worker to YouTube Music's public InnerTube endpoint
(`music.youtube.com/youtubei/v1/search`) to fetch public song results. Nothing is sent until you
search, and the search does not use your YouTube/Aeri account.

## Lyrics and privacy

Opening the lyrics view asks the plugin worker for lyrics. The worker sends only the current
track's video id, title, artist, album and duration to Aeri's public Better Lyrics lyrics proxy
(`https://lyrics.aerimusic.app/v2/lyrics`) and, if that has no lyrics, to
`https://lrclib.net/api/search`; nothing is sent while the panel stays in Up next. Lyrics are
cached in memory for the last 16 tracks.

The panel is an HTML panel with `whenHidden: "keep"` and updates its DOM in place instead of
re-rendering the whole panel on each one-second position snapshot, so the cover image and scroll
position stay stable.

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .    # loads this folder into Orca; needs --approve on the first load
```

The tests use a fake WebSocket and fetch, so they never touch your running Aeri. `orca plugin check`
skips the socket connection.
