// Simulation clock. Sim time runs `factor` times faster than the wall clock
// and can be paused by the trainer. Everything that needs "now" reads it here.
export interface ClockState {
  /** Sim time, UTC ms. */
  now: number
  factor: number
  paused: boolean
}

export class SimClock {
  private simAtAnchor: number
  private wallAtAnchor: number
  private _factor: number
  private _paused = false
  private listeners = new Set<(state: ClockState) => void>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(startMs: number, factor = 1) {
    this.simAtAnchor = startMs
    this.wallAtAnchor = Date.now()
    this._factor = factor
  }

  now(): number {
    if (this._paused) return this.simAtAnchor
    return this.simAtAnchor + (Date.now() - this.wallAtAnchor) * this._factor
  }

  get factor(): number {
    return this._factor
  }

  get paused(): boolean {
    return this._paused
  }

  private anchor(): void {
    this.simAtAnchor = this.now()
    this.wallAtAnchor = Date.now()
  }

  setFactor(factor: number): void {
    this.anchor()
    this._factor = Math.max(0, factor)
    this.emit()
  }

  pause(): void {
    if (this._paused) return
    this.anchor()
    this._paused = true
    this.emit()
  }

  resume(): void {
    if (!this._paused) return
    this.wallAtAnchor = Date.now()
    this._paused = false
    this.emit()
  }

  /** Jump the clock, for the trainer and for tests. */
  set(ms: number): void {
    this.simAtAnchor = ms
    this.wallAtAnchor = Date.now()
    this.emit()
  }

  state(): ClockState {
    return { now: this.now(), factor: this._factor, paused: this._paused }
  }

  subscribe(fn: (state: ClockState) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    const s = this.state()
    for (const fn of this.listeners) fn(s)
  }

  /** Emit the state on an interval (wall ms), for UI binding. */
  start(intervalMs = 250): void {
    this.stop()
    this.timer = setInterval(() => this.emit(), intervalMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

export const TIMEZONE = 'Europe/Amsterdam'

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = fmtCache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('nl-NL', { timeZone: TIMEZONE, hourCycle: 'h23', ...opts })
    fmtCache.set(key, f)
  }
  return f
}

/** 09:41:07 in Amsterdam time. */
export function localClock(ms: number, seconds = true): string {
  return fmt(seconds ? 'clock-s' : 'clock', {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  }).format(ms)
}

/** dinsdag 8 december 2026 */
export function localDate(ms: number): string {
  return fmt('date', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(ms)
}

/** 08-12 09:41 in Amsterdam time, for lists. */
export function localShort(ms: number): string {
  return fmt('short', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(ms)
    .replace(',', '')
}

/** 2026-12-08 09:41:07 in Amsterdam time. */
export function localIso(ms: number): string {
  const p = fmt('iso', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(ms)
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')}`
}

/** 2026-12-08 08:41:07 UTC, the way the log grid shows it. */
export function utcIso(ms: number, millis = false): string {
  const d = new Date(ms)
  const s = d.toISOString()
  return millis ? s.replace('T', ' ').replace('Z', '') : s.slice(0, 19).replace('T', ' ')
}

/** 1h 05m, 12m 03s, 45s. Negative values get a leading minus. */
export function duration(ms: number): string {
  const neg = ms < 0
  let s = Math.floor(Math.abs(ms) / 1000)
  const h = Math.floor(s / 3600)
  s -= h * 3600
  const m = Math.floor(s / 60)
  s -= m * 60
  const pad = (n: number) => String(n).padStart(2, '0')
  const out =
    h >= 48
      ? `${Math.floor(h / 24)}d ${pad(h % 24)}h`
      : h > 0
        ? `${h}h ${pad(m)}m`
        : m > 0
          ? `${m}m ${pad(s)}s`
          : `${s}s`
  return neg ? `-${out}` : out
}

/** UTC ms for a wall-clock moment in Amsterdam (month 1 to 12). */
export function fromLocal(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const offset = (ms: number) => {
    const p = new Intl.DateTimeFormat('en-GB', {
      timeZone: TIMEZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(ms)
    const n = (t: string) => Number(p.find((x) => x.type === t)!.value)
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) - ms
  }
  // two passes: the offset at the guess may differ from the offset at the answer around a DST change
  const first = guess - offset(guess)
  return guess - offset(first)
}

/** Calendar fields of a UTC instant in Amsterdam. */
export function localFields(ms: number): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
} {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
  }).formatToParts(ms)
  const n = (t: string) => Number(p.find((x) => x.type === t)!.value)
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    p.find((x) => x.type === 'weekday')!.value,
  )
  return {
    year: n('year'),
    month: n('month'),
    day: n('day'),
    hour: n('hour'),
    minute: n('minute'),
    weekday: wd,
  }
}
