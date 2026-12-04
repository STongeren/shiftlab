// Runtime values and the static types of the KQL subset. Values are plain
// JavaScript: null, boolean, number (long, real, datetime ms, timespan ms),
// string, object or array (dynamic). The static type tells which is which.
export type KType =
  'string' | 'long' | 'real' | 'bool' | 'datetime' | 'timespan' | 'dynamic' | 'null'
export type KValue = null | boolean | number | string | KDynamic
export type KDynamic = { [key: string]: KValue } | KValue[]

export interface Column {
  name: string
  type: KType
}

export type KRow = Record<string, KValue>

export interface Relation {
  columns: Column[]
  rows: KRow[]
  /** True after sort, top or serialize: row order carries meaning and prev()/row_number() may be used. */
  serialized: boolean
  /** Table the rows came from, when they still are that table's rows (for union withsource). */
  source?: string
}

export const TYPE_ALIASES: Record<string, KType> = {
  string: 'string',
  long: 'long',
  int: 'long',
  int64: 'long',
  int32: 'long',
  real: 'real',
  double: 'real',
  decimal: 'real',
  bool: 'bool',
  boolean: 'bool',
  datetime: 'datetime',
  date: 'datetime',
  timespan: 'timespan',
  time: 'timespan',
  dynamic: 'dynamic',
  guid: 'string',
}

export function isNumeric(t: KType): boolean {
  return t === 'long' || t === 'real'
}

export function isNull(v: KValue): boolean {
  return v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))
}

/** KQL isempty: null or empty string. */
export function isEmpty(v: KValue): boolean {
  return isNull(v) || v === ''
}

export function truthy(v: KValue): boolean {
  return v === true
}

/** String form, as tostring() gives it. Datetimes and timespans need their type. */
export function toStringValue(v: KValue, type: KType = 'dynamic'): string {
  if (isNull(v)) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') {
    if (type === 'datetime') return formatDatetime(v)
    if (type === 'timespan') return formatTimespan(v)
    return String(v)
  }
  return JSON.stringify(v)
}

/** ISO 8601 with seven fractional digits, the way Kusto prints a datetime. */
export function formatDatetime(ms: number): string {
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const iso = d.toISOString() // 2026-12-08T10:00:00.123Z
  return `${iso.slice(0, 23)}0000Z`
}

/** d.hh:mm:ss.fffffff like Kusto. */
export function formatTimespan(ms: number): string {
  if (!Number.isFinite(ms)) return ''
  const neg = ms < 0
  let rest = Math.abs(ms)
  const days = Math.floor(rest / 86_400_000)
  rest -= days * 86_400_000
  const h = Math.floor(rest / 3_600_000)
  rest -= h * 3_600_000
  const m = Math.floor(rest / 60_000)
  rest -= m * 60_000
  const s = Math.floor(rest / 1000)
  const frac = Math.round((rest - s * 1000) * 10000)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  let out = `${pad(h)}:${pad(m)}:${pad(s)}`
  if (days) out = `${days}.${out}`
  if (frac) out += `.${pad(frac, 7)}`
  return (neg ? '-' : '') + out
}

export function toNumber(v: KValue): number | null {
  if (isNull(v)) return null
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string') {
    const s = v.trim()
    if (s === '') return null
    const n = Number(s)
    return Number.isNaN(n) ? null : n
  }
  return null
}

export function toBool(v: KValue): boolean | null {
  if (isNull(v)) return null
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (s === 'true' || s === '1') return true
    if (s === 'false' || s === '0') return false
    return null
  }
  return null
}

/** parse_json / todynamic. Strings that are not JSON stay strings. */
export function toDynamic(v: KValue): KValue {
  if (isNull(v)) return null
  if (typeof v !== 'string') return v
  const s = v.trim()
  if (s === '') return null
  const c = s[0]
  if (
    c === '{' ||
    c === '[' ||
    c === '"' ||
    c === '-' ||
    (c >= '0' && c <= '9') ||
    s === 'true' ||
    s === 'false' ||
    s === 'null'
  ) {
    try {
      return JSON.parse(s) as KValue
    } catch {
      return v
    }
  }
  return v
}

/** Ordinal comparison for sort and relational operators. Returns null when either side is null. */
export function compare(a: KValue, b: KValue): number | null {
  if (isNull(a) || isNull(b)) return null
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1
  if (typeof a === 'number' && typeof b === 'string') return compare(a, toNumber(b))
  if (typeof a === 'string' && typeof b === 'number') return compare(toNumber(a), b)
  if (typeof a === 'object' || typeof b === 'object') {
    const sa = JSON.stringify(a)
    const sb = JSON.stringify(b)
    return sa < sb ? -1 : sa > sb ? 1 : 0
  }
  return null
}

export function equals(a: KValue, b: KValue): boolean | null {
  if (isNull(a) || isNull(b)) return null
  if (typeof a === 'object' || typeof b === 'object') {
    if (typeof a === 'object' && typeof b === 'object')
      return JSON.stringify(a) === JSON.stringify(b)
    // dynamic scalar inside vs scalar outside
    return equals(typeof a === 'object' ? null : a, typeof b === 'object' ? null : b)
  }
  if (typeof a === typeof b) return a === b
  if (typeof a === 'number' || typeof b === 'number') {
    const na = toNumber(a)
    const nb = toNumber(b)
    return na !== null && nb !== null && na === nb
  }
  return String(a) === String(b)
}

/** Terms as Kusto's has operator sees them: runs of letters and digits. */
export function terms(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0)
}

export function hasTerm(text: string, search: string, caseSensitive = false): boolean {
  if (search === '') return false
  const textTerms = caseSensitive ? text.split(/[^A-Za-z0-9]+/).filter(Boolean) : terms(text)
  const searchTerms = caseSensitive ? search.split(/[^A-Za-z0-9]+/).filter(Boolean) : terms(search)
  if (searchTerms.length === 0) return false
  outer: for (let i = 0; i + searchTerms.length <= textTerms.length; i++) {
    for (let k = 0; k < searchTerms.length; k++)
      if (textTerms[i + k] !== searchTerms[k]) continue outer
    return true
  }
  return false
}

export function hasPrefixTerm(text: string, search: string, caseSensitive = false): boolean {
  if (search === '') return false
  const t = caseSensitive ? text.split(/[^A-Za-z0-9]+/).filter(Boolean) : terms(text)
  const s = caseSensitive ? search : search.toLowerCase()
  return t.some((x) => x.startsWith(s))
}

export function hasSuffixTerm(text: string, search: string, caseSensitive = false): boolean {
  if (search === '') return false
  const t = caseSensitive ? text.split(/[^A-Za-z0-9]+/).filter(Boolean) : terms(text)
  const s = caseSensitive ? search : search.toLowerCase()
  return t.some((x) => x.endsWith(s))
}

/** A string key for grouping and distinct. */
export function groupKey(values: KValue[]): string {
  if (values.length === 1) {
    const v = values[0]
    if (typeof v === 'string') return `s${v}|`
    if (typeof v === 'number') return `d${v}|`
  }
  if (values.length === 2) {
    const a = values[0]
    const b = values[1]
    if (
      (typeof a === 'string' || typeof a === 'number') &&
      (typeof b === 'string' || typeof b === 'number')
    )
      return `${typeof a === 'string' ? 's' : 'd'}${a}|${typeof b === 'string' ? 's' : 'd'}${b}|`
  }
  let out = ''
  for (const v of values) {
    if (v === null || v === undefined) out += '\u0000n|'
    else if (typeof v === 'string') out += `s${v}|`
    else if (typeof v === 'number') out += `d${v}|`
    else if (typeof v === 'boolean') out += `b${v ? 1 : 0}|`
    else out += `j${JSON.stringify(v)}|`
  }
  return out
}

export function dynamicGet(v: KValue, key: string | number): KValue {
  if (v === null || v === undefined || typeof v !== 'object') return null
  if (Array.isArray(v)) {
    if (typeof key === 'number') {
      const idx = key < 0 ? v.length + key : key
      return idx >= 0 && idx < v.length ? (v[idx] ?? null) : null
    }
    return null
  }
  const r = (v as Record<string, KValue>)[key as string]
  return r === undefined ? null : r
}

export function typeName(t: KType): string {
  return t === 'long' ? 'long' : t === 'real' ? 'real' : t
}
