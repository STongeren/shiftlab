import { describe, expect, it } from 'vitest'
import { SimClock, duration, localClock, localShort, utcIso } from '../src/engine/clock'

const T = Date.UTC(2026, 11, 8, 6, 5, 45, 915) // 07:05:45 Amsterdam (CET)

describe('clock formatters', () => {
  it('formats Amsterdam local time and UTC iso', () => {
    expect(localClock(T)).toBe('07:05:45')
    expect(localClock(T, false)).toBe('07:05')
    expect(localShort(T)).toBe('08-12 07:05')
    expect(utcIso(T)).toBe('2026-12-08 06:05:45')
  })
  it('formats durations with minutes, hours and days', () => {
    expect(duration(45_000)).toBe('45s')
    expect(duration(12 * 60_000 + 3_000)).toBe('12m 03s')
    expect(duration(65 * 60_000)).toBe('1h 05m')
    expect(duration(-(2 * 3_600_000 + 7 * 60_000))).toBe('-2h 07m')
    expect(duration(112 * 3_600_000 + 7 * 60_000)).toBe('4d 16h')
  })
})

describe('SimClock', () => {
  it('runs at a factor and can pause', () => {
    const c = new SimClock(T, 4)
    c.set(T + 1000)
    // the clock keeps running at 4x: a real millisecond between set and now is 4 simulated ones
    const drift = c.now() - (T + 1000)
    expect(drift).toBeGreaterThanOrEqual(0)
    expect(drift).toBeLessThan(4 * 250)
    c.pause()
    expect(c.paused).toBe(true)
    c.resume()
    expect(c.paused).toBe(false)
    c.setFactor(2)
    expect(c.factor).toBe(2)
  })
})
