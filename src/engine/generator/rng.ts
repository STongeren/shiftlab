// Seeded pseudo-random numbers. Same seed, same stream, on every machine.
// mulberry32 for the stream, fnv1a to turn labels into sub-seeds, so every
// source can fork its own stream and stay reproducible even when other
// sources change their volume.

export function fnv1a(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const HEX2 = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

let DIGIT_BUF: number[] = new Array(32)

export function seedFrom(value: string | number): number {
  return typeof value === 'number' ? value >>> 0 : fnv1a(value)
}

export class Rng {
  private state: number

  constructor(seed: string | number) {
    this.state = seedFrom(seed) || 0x9e3779b9
  }

  /** Uniform in [0, 1). */
  next(): number {
    let t = (this.state += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Integer in [min, max], both inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1))
  }

  float(min: number, max: number): number {
    return min + this.next() * (max - min)
  }

  chance(p: number): boolean {
    return this.next() < p
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]
  }

  /** Pick by weight. Entries are [item, weight]. */
  weighted<T>(entries: readonly (readonly [T, number])[]): T {
    let total = 0
    for (const [, w] of entries) total += w
    let r = this.next() * total
    for (const [item, w] of entries) {
      r -= w
      if (r < 0) return item
    }
    return entries[entries.length - 1][0]
  }

  /** Up to n distinct items, in random order. */
  sample<T>(items: readonly T[], n: number): T[] {
    return this.shuffle([...items]).slice(0, Math.max(0, n))
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      ;[items[i], items[j]] = [items[j], items[i]]
    }
    return items
  }

  /** Normal distribution via Box-Muller. */
  normal(mean = 0, sd = 1): number {
    const u = 1 - this.next()
    const v = this.next()
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }

  /** Poisson count for an expected value. Knuth for small lambda, normal approximation above 50. */
  poisson(lambda: number): number {
    if (lambda <= 0) return 0
    if (lambda > 50) return Math.max(0, Math.round(this.normal(lambda, Math.sqrt(lambda))))
    const limit = Math.exp(-lambda)
    let k = 0
    let p = 1
    do {
      k++
      p *= this.next()
    } while (p > limit)
    return k - 1
  }

  /** Hex string of the given length. */
  hex(length: number): string {
    // Same draws as int(0, 0xffff) per four characters, without toString and padStart.
    let s = ''
    for (let n = 0; n < length; n += 4) {
      const v = Math.floor(this.next() * 0x10000)
      s += HEX2[v >>> 8] + HEX2[v & 0xff]
    }
    return s.length === length ? s : s.slice(0, length)
  }

  digits(length: number): string {
    // Same draws as int(0, 9) per digit, built in one go: the world asks for 1.5 million.
    const codes = DIGIT_BUF.length >= length ? DIGIT_BUF : (DIGIT_BUF = new Array(length))
    for (let i = 0; i < length; i++) codes[i] = 48 + Math.floor(this.next() * 10)
    codes.length = length
    return String.fromCharCode(...codes)
  }

  /** RFC 4122 shaped id, deterministic. */
  uuid(): string {
    const h = this.hex(32)
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
  }

  /** Independent stream derived from this one and a label. */
  fork(label: string): Rng {
    return new Rng(fnv1a(`${this.state}:${label}`))
  }
}
