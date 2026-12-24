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
- **Expanded now-playing view:** click the current song (cover/title) to open the expanded view:
  large cover with title/artist/album next to it on wider panels (or centered below on narrow
  panels), and lyrics in place of Up next. The now-playing card and
  playback controls stay fixed while the Up next queue or lyrics scroll independently. Click the
  song or Back (or press the header back button) to return to Up next. The choice is remembered in
  the panel's localStorage, so a remounted panel returns to the same view.
- **Song search:** the search bar is always available under the controls; type to search YouTube
  Music for songs, albums and artists, and use the clear **×** to return to Up next / lyrics.
  Results are grouped into **Albums**, **Songs** and **Artists** sections (click a section heading
  to fold/unfold it; with Show all for songs; Top songs and album track lists fold too). The play
  button on the left plays a song now; the
  row tools offer **Play next** and **Add to queue**. Click a song's title to open its details
  sub-tab, where the artist and album names are clickable; artist pages show their albums and
  singles/EPs with **Show all** buttons and a **Show all** button for all songs, and album pages
  list their tracks. Press Esc to step back. Search uses YouTube Music's public catalog, so it
  does not need your Aeri account; playback and queueing still go through Aeri.
- **Lyrics:** fetched lazily only when the expanded view is open, from [LRCLIB](https://lrclib.net)
  (synced LRC lines highlight and scroll with playback; click a line to seek; plain lyrics shown
  when no synced version exists). The cover and controls stay visible while lyrics scroll. If you
  manually scroll away from the active line, auto-follow pauses and a **Sync lyrics** button
  appears to jump back to the current line and resume following.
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

Opening the expanded view asks the plugin worker for lyrics. The worker sends only the current
track's title, artist, album and duration to `https://lrclib.net/api/search`; nothing is sent while
the panel stays in its normal Up next view. Lyrics are cached in memory for the last 16 tracks.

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
