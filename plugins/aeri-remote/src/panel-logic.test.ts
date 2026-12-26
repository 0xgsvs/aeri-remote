// Pure panel logic tests: lyric clock anchoring and search request invalidation.
import { assert, test } from 'orca/testing'
import type { AeriSnapshot } from './protocol'
import {
  createLyricClock,
  createSearchRunner,
  currentLyricPosition,
  updateLyricClock
} from './panel-logic'

function makeSnapshot(overrides: Partial<AeriSnapshot>): AeriSnapshot {
  return {
    id: 'track1',
    index: 1,
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    cover_url: null,
    playing: false,
    liked: false,
    disliked: false,
    repeat: 'off',
    shuffle: false,
    volume: 0.7,
    position: 0,
    duration: 200,
    up_next: [],
    ...overrides
  }
}

test('lyric clock re-anchors to each reported position during playback', () => {
  let clock = createLyricClock()
  let snapshot = makeSnapshot({ position: 0, playing: true })
  clock = updateLyricClock(clock, snapshot, 1000, false)
  for (let second = 1; second <= 6; second++) {
    snapshot = makeSnapshot({ position: second, playing: true })
    const now = 1000 + second * 1000
    clock = updateLyricClock(clock, snapshot, now, false)
    assert.equal(currentLyricPosition(clock, snapshot, now), second)
    assert.equal(currentLyricPosition(clock, snapshot, now + 500), second + 0.5)
  }
  assert.equal(currentLyricPosition(clock, snapshot, 17000), 9, 'extrapolation is capped at 3s')
})

test('lyric clock holds while paused and keeps the seek guard', () => {
  let clock = createLyricClock()
  const paused = makeSnapshot({ position: 5, playing: false })
  clock = updateLyricClock(clock, paused, 1000, false)
  assert.equal(currentLyricPosition(clock, paused, 5000), 5)

  const seekTarget = makeSnapshot({ position: 6, playing: true })
  const guarded = updateLyricClock(clock, seekTarget, 6000, true)
  assert.equal(guarded.playing, true)
  assert.equal(guarded.position, 5)
  assert.equal(guarded.lastBase, 6)
})

test('search runner ignores stale in-flight results after the query changes', async () => {
  const runner = createSearchRunner()
  const applied: { result: unknown; error: unknown }[] = []
  let resolveOld: (value: unknown) => void = () => {}
  const oldRun = runner.run(
    'old',
    () => new Promise((resolve) => (resolveOld = resolve)),
    (result, error) => applied.push({ result, error })
  )
  runner.invalidate()
  resolveOld({ query: 'old' })
  assert.equal(await oldRun, false)
  assert.equal(applied.length, 0, 'stale response was not applied')

  const current = await runner.run(
    'new',
    async (query) => ({ query }),
    (result, error) => applied.push({ result, error })
  )
  assert.equal(current, true)
  assert.deepEqual(applied, [{ result: { query: 'new' }, error: null }])

  applied.length = 0
  const failedApplied: { result: unknown; error: unknown }[] = []
  const failed = await runner.run<unknown>(
    'broken',
    async () => {
      throw new Error('offline')
    },
    (result, error) => failedApplied.push({ result, error })
  )
  assert.equal(failed, true)
  assert.equal(failedApplied.length, 1)
  assert.equal(failedApplied[0].result, null)
  assert.equal((failedApplied[0].error as Error).message, 'offline')
})
