import type { AeriSnapshot } from './protocol'

export type LyricClock = {
  valid: boolean
  trackKey: string
  position: number
  at: number
  playing: boolean
  lastBase: number
  lastBaseAt: number
}

export type SearchRunner = {
  invalidate(): void
  run<T>(
    query: string,
    request: (query: string) => Promise<T>,
    apply: (result: T | null, error: unknown) => void
  ): Promise<boolean>
}

export function trackKey(snapshot: AeriSnapshot): string
export function createLyricClock(): LyricClock
export function updateLyricClock(
  clock: LyricClock,
  snapshot: AeriSnapshot,
  now: number,
  seekPending: boolean
): LyricClock
export function currentLyricPosition(
  clock: LyricClock,
  snapshot: AeriSnapshot,
  now: number
): number
export function createSearchRunner(): SearchRunner
