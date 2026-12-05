// Aggregation functions for summarize. Each spec owns its state per group.
import type { Expr, Pos } from './ast'
import { semantic } from './errors'
import {
  type KRow,
  type KType,
  type KValue,
  compare,
  equals,
  groupKey,
  isNull,
  isNumeric,
  toBool,
  toNumber,
} from './values'

/** One aggregation call as it appears in summarize. */
export interface AggCall {
  name: string | null
  func: string
  args: Expr[]
  pos: Pos
}

export interface AggState {
  step(values: KValue[], row: KRow): void
  result(): KValue | KValue[]
}

export interface AggSpec {
  minArgs: number
  maxArgs: number
  /** Result type for the argument types. */
  type: (types: KType[]) => KType
  /** Default output name(s). `arg` is the text of the first argument when it is a plain column, else ''. */
  name: (arg: string, args: Expr[]) => string
  /** Position of boolean predicate arguments, checked at compile time. */
  predicate?: number
  create: (types: KType[], consts: KValue[]) => AggState
  /** For percentiles(X, p1, p2): several output columns. */
  multi?: (args: Expr[]) => number
}

export const MAX_SET = 1_048_576

function num(v: KValue): number | null {
  return toNumber(v)
}

class Count implements AggState {
  n = 0
  step(): void {
    this.n++
  }
  result(): KValue {
    return this.n
  }
}
class CountIf implements AggState {
  n = 0
  step(v: KValue[]): void {
    if (toBool(v[0]) === true) this.n++
  }
  result(): KValue {
    return this.n
  }
}
class DCount implements AggState {
  seen = new Set<string>()
  private readonly predicateAt: number | null
  constructor(predicateAt: number | null) {
    this.predicateAt = predicateAt
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    if (isNull(v[0]) || v[0] === '') return
    this.seen.add(groupKey([v[0]]))
  }
  result(): KValue {
    return this.seen.size
  }
}
class Sum implements AggState {
  s = 0
  any = false
  private readonly predicateAt: number | null
  constructor(predicateAt: number | null) {
    this.predicateAt = predicateAt
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    const n = num(v[0])
    if (n === null) return
    this.s += n
    this.any = true
  }
  result(): KValue {
    return this.any ? this.s : null
  }
}
class Avg implements AggState {
  s = 0
  n = 0
  private readonly predicateAt: number | null
  constructor(predicateAt: number | null) {
    this.predicateAt = predicateAt
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    const x = num(v[0])
    if (x === null) return
    this.s += x
    this.n++
  }
  result(): KValue {
    return this.n ? this.s / this.n : null
  }
}
class MinMax implements AggState {
  best: KValue = null
  private readonly sign: 1 | -1
  private readonly predicateAt: number | null
  constructor(sign: 1 | -1, predicateAt: number | null) {
    this.sign = sign
    this.predicateAt = predicateAt
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    const x = v[0]
    if (isNull(x)) return
    if (this.best === null) {
      this.best = x
      return
    }
    const c = compare(x, this.best)
    if (c !== null && c * this.sign > 0) this.best = x
  }
  result(): KValue {
    return this.best
  }
}
class ArgMinMax implements AggState {
  best: KValue = null
  row: KRow | null = null
  values: KValue[] | null = null
  private readonly sign: 1 | -1
  constructor(sign: 1 | -1) {
    this.sign = sign
  }
  step(v: KValue[], row: KRow): void {
    const x = v[0]
    if (isNull(x)) return
    if (this.row === null) {
      this.best = x
      this.row = row
      this.values = v.slice()
      return
    }
    const c = compare(x, this.best)
    // On a tie the later row wins: Kusto leaves the choice open, and the row
    // written last is what the incident queue shows for the same timestamp.
    if (c !== null && c * this.sign >= 0) {
      this.best = x
      this.row = row
      this.values = v.slice()
    }
  }
  result(): KValue[] {
    return this.values ?? []
  }
}
class MakeSet implements AggState {
  keys = new Set<string>()
  out: KValue[] = []
  private readonly max: number
  private readonly predicateAt: number | null
  constructor(max: number, predicateAt: number | null) {
    this.max = max
    this.predicateAt = predicateAt
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    const x = v[0]
    if (isNull(x)) return
    if (this.out.length >= this.max) return
    const k = groupKey([x])
    if (this.keys.has(k)) return
    this.keys.add(k)
    this.out.push(x)
  }
  result(): KValue {
    return this.out
  }
}
class MakeList implements AggState {
  out: KValue[] = []
  private readonly max: number
  private readonly predicateAt: number | null
  private readonly withNulls: boolean
  constructor(max: number, predicateAt: number | null, withNulls: boolean) {
    this.max = max
    this.predicateAt = predicateAt
    this.withNulls = withNulls
  }
  step(v: KValue[]): void {
    if (this.predicateAt !== null && toBool(v[this.predicateAt]) !== true) return
    const x = v[0]
    if (isNull(x) && !this.withNulls) return
    if (this.out.length < this.max) this.out.push(x)
  }
  result(): KValue {
    return this.out
  }
}
class MakeBag implements AggState {
  out: Record<string, KValue> = {}
  step(v: KValue[]): void {
    const x = v[0]
    if (x && typeof x === 'object' && !Array.isArray(x))
      for (const [k, val] of Object.entries(x)) if (!(k in this.out)) this.out[k] = val
  }
  result(): KValue {
    return this.out
  }
}
class TakeAny implements AggState {
  values: KValue[] | null = null
  step(v: KValue[]): void {
    if (this.values === null && v.some((x) => !isNull(x))) this.values = v.slice()
  }
  result(): KValue[] {
    return this.values ?? []
  }
}
class Percentiles implements AggState {
  xs: number[] = []
  private readonly ps: number[]
  constructor(ps: number[]) {
    this.ps = ps
  }
  step(v: KValue[]): void {
    const x = num(v[0])
    if (x !== null) this.xs.push(x)
  }
  result(): KValue[] {
    const sorted = this.xs.sort((a, b) => a - b)
    return this.ps.map((p) => {
      if (sorted.length === 0) return null
      // Nearest-rank, as Kusto's percentile() does for small inputs.
      const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
      return sorted[Math.min(rank, sorted.length) - 1]
    })
  }
}
class Variance implements AggState {
  xs: number[] = []
  private readonly stdev: boolean
  constructor(stdev: boolean) {
    this.stdev = stdev
  }
  step(v: KValue[]): void {
    const x = num(v[0])
    if (x !== null) this.xs.push(x)
  }
  result(): KValue {
    const n = this.xs.length
    if (n < 2) return n === 1 ? 0 : null
    const mean = this.xs.reduce((a, b) => a + b, 0) / n
    const v = this.xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)
    return this.stdev ? Math.sqrt(v) : v
  }
}

const first = (t: KType[]): KType => t[0] ?? 'null'
const sumType = (t: KType[]): KType =>
  t[0] === 'timespan'
    ? 'timespan'
    : t[0] === 'real'
      ? 'real'
      : t[0] === 'dynamic'
        ? 'dynamic'
        : 'long'
const avgType = (t: KType[]): KType => (t[0] === 'timespan' ? 'timespan' : 'real')
const prefixed = (p: string) => (arg: string) => `${p}_${arg}`

export const AGGREGATES: Record<string, AggSpec> = {
  count: {
    minArgs: 0,
    maxArgs: 0,
    type: () => 'long',
    name: () => 'count_',
    create: () => new Count(),
  },
  countif: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    name: () => 'countif_',
    predicate: 0,
    create: () => new CountIf(),
  },
  dcount: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'long',
    name: prefixed('dcount'),
    create: () => new DCount(null),
  },
  dcountif: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'long',
    name: prefixed('dcountif'),
    predicate: 1,
    create: () => new DCount(1),
  },
  count_distinct: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    name: prefixed('count_distinct'),
    create: () => new DCount(null),
  },
  count_distinctif: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'long',
    name: prefixed('count_distinctif'),
    predicate: 1,
    create: () => new DCount(1),
  },
  sum: {
    minArgs: 1,
    maxArgs: 1,
    type: sumType,
    name: prefixed('sum'),
    create: () => new Sum(null),
  },
  sumif: {
    minArgs: 2,
    maxArgs: 2,
    type: sumType,
    name: prefixed('sumif'),
    predicate: 1,
    create: () => new Sum(1),
  },
  avg: {
    minArgs: 1,
    maxArgs: 1,
    type: avgType,
    name: prefixed('avg'),
    create: () => new Avg(null),
  },
  avgif: {
    minArgs: 2,
    maxArgs: 2,
    type: avgType,
    name: prefixed('avgif'),
    predicate: 1,
    create: () => new Avg(1),
  },
  min: {
    minArgs: 1,
    maxArgs: 1,
    type: first,
    name: prefixed('min'),
    create: () => new MinMax(-1, null),
  },
  minif: {
    minArgs: 2,
    maxArgs: 2,
    type: first,
    name: prefixed('minif'),
    predicate: 1,
    create: () => new MinMax(-1, 1),
  },
  max: {
    minArgs: 1,
    maxArgs: 1,
    type: first,
    name: prefixed('max'),
    create: () => new MinMax(1, null),
  },
  maxif: {
    minArgs: 2,
    maxArgs: 2,
    type: first,
    name: prefixed('maxif'),
    predicate: 1,
    create: () => new MinMax(1, 1),
  },
  arg_max: {
    minArgs: 2,
    maxArgs: 256,
    type: first,
    name: (arg) => arg,
    create: () => new ArgMinMax(1),
  },
  arg_min: {
    minArgs: 2,
    maxArgs: 256,
    type: first,
    name: (arg) => arg,
    create: () => new ArgMinMax(-1),
  },
  make_set: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'dynamic',
    name: prefixed('set'),
    create: (_t, c) => new MakeSet(num(c[1] ?? null) ?? MAX_SET, null),
  },
  make_set_if: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'dynamic',
    name: prefixed('set'),
    predicate: 1,
    create: (_t, c) => new MakeSet(num(c[2] ?? null) ?? MAX_SET, 1),
  },
  make_list: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'dynamic',
    name: prefixed('list'),
    create: (_t, c) => new MakeList(num(c[1] ?? null) ?? MAX_SET, null, false),
  },
  make_list_if: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'dynamic',
    name: prefixed('list'),
    predicate: 1,
    create: (_t, c) => new MakeList(num(c[2] ?? null) ?? MAX_SET, 1, false),
  },
  make_list_with_nulls: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'dynamic',
    name: prefixed('list'),
    create: () => new MakeList(MAX_SET, null, true),
  },
  make_bag: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'dynamic',
    name: prefixed('bag'),
    create: () => new MakeBag(),
  },
  any: {
    minArgs: 1,
    maxArgs: 256,
    type: first,
    name: prefixed('any'),
    create: () => new TakeAny(),
  },
  take_any: {
    minArgs: 1,
    maxArgs: 256,
    type: first,
    name: prefixed('any'),
    create: () => new TakeAny(),
  },
  percentile: {
    minArgs: 2,
    maxArgs: 2,
    type: first,
    name: (arg, args) => `percentile_${arg}_${literalText(args[1])}`,
    create: (_t, c) => new Percentiles([num(c[1] ?? null) ?? 50]),
  },
  percentiles: {
    minArgs: 2,
    maxArgs: 64,
    type: first,
    name: (arg, args) => `percentile_${arg}_${literalText(args[1])}`,
    multi: (args) => args.length - 1,
    create: (_t, c) => new Percentiles(c.slice(1).map((x) => num(x) ?? 50)),
  },
  stdev: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    name: prefixed('stdev'),
    create: () => new Variance(true),
  },
  variance: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    name: prefixed('variance'),
    create: () => new Variance(false),
  },
}

export function literalText(e: Expr | undefined): string {
  if (!e) return ''
  if (e.kind === 'literal') return String(e.value)
  if (e.kind === 'column') return e.name
  return ''
}

export function checkAggregate(agg: AggCall): AggSpec {
  const spec = AGGREGATES[agg.func]
  if (!spec)
    throw semantic(
      `'summarize' operator: Failed to resolve scalar expression named '${agg.func}'. Unknown aggregation function: '${agg.func}'`,
      agg.pos.line,
      agg.pos.column,
      'SEM0100',
    )
  const n = agg.args.length
  if (n < spec.minArgs || n > spec.maxArgs) {
    const want =
      spec.minArgs === spec.maxArgs ? `${spec.minArgs}` : `${spec.minArgs} to ${spec.maxArgs}`
    throw semantic(
      `${agg.func}(): expected ${want} argument(s), got ${n}`,
      agg.pos.line,
      agg.pos.column,
    )
  }
  return spec
}

export { equals, isNumeric }
