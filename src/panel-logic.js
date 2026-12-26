// Pure panel logic kept separate from the DOM so it can be tested directly.

export function trackKey(snapshot) {
  if (snapshot.id) return `id:${snapshot.id}`
  return `meta:${snapshot.title || ''}|${snapshot.artist || ''}|${snapshot.album || ''}|${snapshot.duration || 0}`
}

export function createLyricClock() {
  return {
    valid: false,
    trackKey: '',
    position: 0,
    at: 0,
    playing: false,
    lastBase: 0,
    lastBaseAt: 0
  }
}

export function updateLyricClock(clock, snapshot, now, seekPending) {
  const key = trackKey(snapshot)
  const base = Math.max(0, Number(snapshot.position) || 0)
  const playing = Boolean(snapshot.playing)
  const duration = Number(snapshot.duration) || 0
  const clamp = (value) => {
    const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
    return Math.max(0, Math.min(max, value))
  }
  if (!clock.valid || clock.trackKey !== key) {
    return {
      valid: true,
      trackKey: key,
      position: clamp(base),
      at: now,
      playing,
      lastBase: base,
      lastBaseAt: now
    }
  }
  const elapsed = clock.playing ? Math.max(0, (now - clock.at) / 1000) : 0
  const estimate = clamp(clock.position + Math.min(3, elapsed))
  const baseChanged = clock.lastBase !== base
  const next = {
    ...clock,
    lastBase: baseChanged ? base : clock.lastBase,
    lastBaseAt: baseChanged ? now : clock.lastBaseAt
  }
  if (seekPending) {
    next.playing = playing
    return next
  }
  if (baseChanged || Math.abs(base - estimate) > 1.35) {
    next.position = clamp(base)
    next.at = now
    next.playing = playing
    return next
  }
  if (playing) {
    if (!clock.playing) {
      next.position = estimate
      next.at = now
    }
  } else {
    next.position = estimate
    next.at = now
  }
  next.playing = playing
  return next
}

export function currentLyricPosition(clock, snapshot, now) {
  const elapsed = clock.playing ? Math.min(3, Math.max(0, (now - clock.at) / 1000)) : 0
  const duration = Number(snapshot.duration) || 0
  const position = clock.position + elapsed
  const max = duration > 0 ? duration : Number.POSITIVE_INFINITY
  return Math.max(0, Math.min(max, position))
}

export function createSearchRunner() {
  let seq = 0
  return {
    invalidate() {
      seq += 1
    },
    async run(query, request, apply) {
      const token = ++seq
      let result = null
      let error = null
      try {
        result = await request(query)
      } catch (caught) {
        error = caught
      }
      if (token !== seq) return false
      apply(error ? null : result, error)
      return true
    }
  }
}
