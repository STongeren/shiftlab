// Scalar functions. Each entry gives the result type for the argument types
// and the implementation on runtime values. Semantics follow Kusto.
import { parseDatetime, parseTimespan } from './parser'
import {
  type KDynamic,
  type KType,
  type KValue,
  dynamicGet,
  formatDatetime,
  formatTimespan,
  isEmpty,
  isNull,
  isNumeric,
  toBool,
  toDynamic,
  toNumber,
  toStringValue,
} from './values'

export interface FnContext {
  /** Simulation time, UTC ms. */
  now: number
}

export interface FnSpec {
  minArgs: number
  maxArgs: number
  type: (args: KType[]) => KType
  impl: (args: KValue[], types: KType[], ctx: FnContext) => KValue
  /** Arguments evaluated lazily (for iff, case, coalesce). */
  lazy?: boolean
}

const DAY = 86_400_000
const HOUR = 3_600_000
const MINUTE = 60_000

function str(v: KValue, t: KType = 'dynamic'): string | null {
  return isNull(v) ? null : toStringValue(v, t)
}

function num(v: KValue): number | null {
  return toNumber(v)
}

/**
 * KQL runs RE2, which takes flags inline at the start: (?i)factuur. JavaScript
 * does not, so a leading flag group becomes a RegExp flag.
 */
export function re2(pattern: string, flags = ''): RegExp {
  const m = /^\(\?([imsU]+)\)/.exec(pattern)
  if (!m) return new RegExp(pattern, flags)
  const extra = [...new Set(m[1].replace('U', ''))].filter((f) => !flags.includes(f)).join('')
  return new RegExp(pattern.slice(m[0].length), flags + extra)
}

function regexOf(pattern: string, flags = ''): RegExp {
  try {
    return re2(pattern, flags)
  } catch {
    return /(?!)/
  }
}

const tzFormatters = new Map<string, Intl.DateTimeFormat>()
function tzOffsetMs(ms: number, tz: string): number {
  let f = tzFormatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    tzFormatters.set(tz, f)
  }
  const p = f.formatToParts(ms)
  const get = (t: string) => Number(p.find((x) => x.type === t)!.value)
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  return local - Math.floor(ms / 1000) * 1000
}

function datetimePart(part: string, ms: number): number | null {
  const d = new Date(ms)
  switch (part.toLowerCase()) {
    case 'year':
      return d.getUTCFullYear()
    case 'quarter':
      return Math.floor(d.getUTCMonth() / 3) + 1
    case 'month':
      return d.getUTCMonth() + 1
    case 'week_of_year':
    case 'week':
      return weekOfYear(d)
    case 'day':
      return d.getUTCDate()
    case 'dayofyear':
      return Math.floor((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY) + 1
    case 'hour':
      return d.getUTCHours()
    case 'minute':
      return d.getUTCMinutes()
    case 'second':
      return d.getUTCSeconds()
    case 'millisecond':
      return d.getUTCMilliseconds()
    default:
      return null
  }
}

function weekOfYear(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1)
  return Math.floor((d.getTime() - start) / (7 * DAY)) + 1
}

function datetimeDiff(unit: string, a: number, b: number): number | null {
  const da = new Date(a)
  const db = new Date(b)
  switch (unit.toLowerCase()) {
    case 'year':
      return da.getUTCFullYear() - db.getUTCFullYear()
    case 'quarter':
      return (
        (da.getUTCFullYear() - db.getUTCFullYear()) * 4 +
        Math.floor(da.getUTCMonth() / 3) -
        Math.floor(db.getUTCMonth() / 3)
      )
    case 'month':
      return (da.getUTCFullYear() - db.getUTCFullYear()) * 12 + da.getUTCMonth() - db.getUTCMonth()
    case 'week':
      return Math.trunc((a - b) / (7 * DAY))
    case 'day':
      return Math.trunc((a - b) / DAY)
    case 'hour':
      return Math.trunc((a - b) / HOUR)
    case 'minute':
      return Math.trunc((a - b) / MINUTE)
    case 'second':
      return Math.trunc((a - b) / 1000)
    case 'millisecond':
      return Math.trunc(a - b)
    case 'microsecond':
      return Math.trunc((a - b) * 1000)
    case 'nanosecond':
      return Math.trunc((a - b) * 1_000_000)
    default:
      return null
  }
}

function datetimeAdd(unit: string, n: number, ms: number): number | null {
  const d = new Date(ms)
  switch (unit.toLowerCase()) {
    case 'year':
      return Date.UTC(
        d.getUTCFullYear() + n,
        d.getUTCMonth(),
        d.getUTCDate(),
        d.getUTCHours(),
        d.getUTCMinutes(),
        d.getUTCSeconds(),
        d.getUTCMilliseconds(),
      )
    case 'quarter':
      return datetimeAdd('month', n * 3, ms)
    case 'month':
      return Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth() + n,
        d.getUTCDate(),
        d.getUTCHours(),
        d.getUTCMinutes(),
        d.getUTCSeconds(),
        d.getUTCMilliseconds(),
      )
    case 'week':
      return ms + n * 7 * DAY
    case 'day':
      return ms + n * DAY
    case 'hour':
      return ms + n * HOUR
    case 'minute':
      return ms + n * MINUTE
    case 'second':
      return ms + n * 1000
    case 'millisecond':
      return ms + n
    default:
      return null
  }
}

/** .NET-style format strings used by format_datetime: yyyy MM dd HH mm ss fff tt. */
function formatDatetimeWith(ms: number, fmt: string): string {
  const d = new Date(ms)
  const pad = (n: number, w: number) => String(n).padStart(w, '0')
  return fmt.replace(
    /yyyy|yy|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|fffffff|ffffff|fffff|ffff|fff|ff|f|tt/g,
    (t) => {
      switch (t) {
        case 'yyyy':
          return String(d.getUTCFullYear())
        case 'yy':
          return pad(d.getUTCFullYear() % 100, 2)
        case 'MM':
          return pad(d.getUTCMonth() + 1, 2)
        case 'M':
          return String(d.getUTCMonth() + 1)
        case 'dd':
          return pad(d.getUTCDate(), 2)
        case 'd':
          return String(d.getUTCDate())
        case 'HH':
          return pad(d.getUTCHours(), 2)
        case 'H':
          return String(d.getUTCHours())
        case 'hh':
          return pad(d.getUTCHours() % 12 || 12, 2)
        case 'h':
          return String(d.getUTCHours() % 12 || 12)
        case 'mm':
          return pad(d.getUTCMinutes(), 2)
        case 'm':
          return String(d.getUTCMinutes())
        case 'ss':
          return pad(d.getUTCSeconds(), 2)
        case 's':
          return String(d.getUTCSeconds())
        case 'tt':
          return d.getUTCHours() < 12 ? 'AM' : 'PM'
        default: {
          const frac = (d.getUTCMilliseconds() / 1000).toFixed(7).slice(2)
          return frac.slice(0, t.length)
        }
      }
    },
  )
}

function ipv4ToLong(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(ip.trim())
  if (!m) return null
  const parts = [m[1], m[2], m[3], m[4]].map(Number)
  if (parts.some((p) => p > 255)) return null
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

function ipv4InRange(ip: string, range: string): boolean | null {
  const a = ipv4ToLong(ip)
  if (a === null) return null
  const slash = range.indexOf('/')
  const base = ipv4ToLong(slash >= 0 ? range.slice(0, slash) : range)
  if (base === null) return null
  const bits = slash >= 0 ? Number(range.slice(slash + 1)) : 32
  if (bits < 0 || bits > 32) return null
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return (a & mask) >>> 0 === (base & mask) >>> 0
}

const PRIVATE_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']

const numericResult = (args: KType[]): KType =>
  args.some((t) => t === 'real') ? 'real' : args.every((t) => t === 'long') ? 'long' : 'real'

export const FUNCTIONS: Record<string, FnSpec> = {
  // Strings
  tolower: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a], [t]) => str(a, t)?.toLowerCase() ?? null,
  },
  toupper: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a], [t]) => str(a, t)?.toUpperCase() ?? null,
  },
  strlen: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a], [t]) => (isNull(a) ? 0 : [...toStringValue(a, t)].length),
  },
  string_size: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a], [t]) => (isNull(a) ? 0 : new TextEncoder().encode(toStringValue(a, t)).length),
  },
  strcat: {
    minArgs: 1,
    maxArgs: 64,
    type: () => 'string',
    impl: (args, types) => args.map((a, i) => toStringValue(a, types[i])).join(''),
  },
  strcat_delim: {
    minArgs: 2,
    maxArgs: 64,
    type: () => 'string',
    impl: ([d, ...rest], [, ...types]) =>
      rest.map((a, i) => toStringValue(a, types[i])).join(toStringValue(d)),
  },
  strrep: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'string',
    impl: ([s, n, d]) =>
      isNull(s)
        ? null
        : Array(Math.max(0, num(n) ?? 0))
            .fill(toStringValue(s))
            .join(isNull(d) ? '' : toStringValue(d)),
  },
  reverse: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a], [t]) => (isNull(a) ? null : [...toStringValue(a, t)].reverse().join('')),
  },
  substring: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'string',
    impl: ([s, start, len], [t]) => {
      if (isNull(s)) return null
      const text = toStringValue(s, t)
      const from = Math.max(0, num(start) ?? 0)
      if (len === undefined) return text.slice(from)
      const l = num(len)
      return l === null || l < 0 ? '' : text.slice(from, from + l)
    },
  },
  indexof: {
    minArgs: 2,
    maxArgs: 5,
    type: () => 'long',
    impl: ([s, sub, start]) => {
      if (isNull(s) || isNull(sub)) return null
      const text = toStringValue(s)
      const i = text.indexOf(toStringValue(sub), Math.max(0, num(start) ?? 0))
      return i
    },
  },
  split: {
    minArgs: 2,
    maxArgs: 3,
    type: (args) => (args.length === 3 ? 'string' : 'dynamic'),
    impl: ([s, d, idx]) => {
      if (isNull(s)) return idx === undefined ? [] : null
      const parts = toStringValue(s).split(toStringValue(d))
      if (idx === undefined) return parts
      const i = num(idx) ?? 0
      return parts[i] ?? null
    },
  },
  extract: {
    minArgs: 3,
    maxArgs: 4,
    type: () => 'string',
    impl: ([re, group, s]) => {
      if (isNull(s) || isNull(re)) return null
      const m = regexOf(toStringValue(re)).exec(toStringValue(s))
      if (!m) return null
      const g = num(group) ?? 0
      return m[g] ?? null
    },
  },
  extract_all: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'dynamic',
    impl: ([re, ...rest]) => {
      const s = rest[rest.length - 1]
      if (isNull(s) || isNull(re)) return null
      const r = regexOf(toStringValue(re), 'g')
      const out: KValue[] = []
      for (const m of toStringValue(s).matchAll(r))
        out.push(m.length > 2 ? m.slice(1) : (m[1] ?? m[0]))
      return out
    },
  },
  replace_string: {
    minArgs: 3,
    maxArgs: 3,
    type: () => 'string',
    impl: ([s, from, to]) =>
      isNull(s) ? null : toStringValue(s).split(toStringValue(from)).join(toStringValue(to)),
  },
  replace_regex: {
    minArgs: 3,
    maxArgs: 3,
    type: () => 'string',
    impl: ([s, re, to]) =>
      isNull(s)
        ? null
        : toStringValue(s).replace(
            regexOf(toStringValue(re), 'g'),
            toStringValue(to).replace(/\\(\d)/g, '$$$1'),
          ),
  },
  trim: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([re, s]) =>
      isNull(s)
        ? null
        : toStringValue(s).replace(
            new RegExp(`^(?:${toStringValue(re)})+|(?:${toStringValue(re)})+$`, 'g'),
            '',
          ),
  },
  trim_start: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([re, s]) =>
      isNull(s) ? null : toStringValue(s).replace(new RegExp(`^(?:${toStringValue(re)})+`), ''),
  },
  trim_end: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([re, s]) =>
      isNull(s) ? null : toStringValue(s).replace(new RegExp(`(?:${toStringValue(re)})+$`), ''),
  },
  countof: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'long',
    impl: ([s, sub, kind]) => {
      if (isNull(s) || isNull(sub)) return null
      const text = toStringValue(s)
      const needle = toStringValue(sub)
      if (kind === 'regex') return [...text.matchAll(regexOf(needle, 'g'))].length
      if (needle === '') return 0
      return text.split(needle).length - 1
    },
  },
  url_decode: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([s]) => {
      try {
        return isNull(s) ? null : decodeURIComponent(toStringValue(s))
      } catch {
        return toStringValue(s)
      }
    },
  },
  url_encode: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([s]) => (isNull(s) ? null : encodeURIComponent(toStringValue(s))),
  },
  url_encode_component: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([s]) => (isNull(s) ? null : encodeURIComponent(toStringValue(s))),
  },
  base64_encode_tostring: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([s]) => (isNull(s) ? null : btoa(unescape(encodeURIComponent(toStringValue(s))))),
  },
  base64_decode_tostring: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([s]) => {
      try {
        return isNull(s) ? null : decodeURIComponent(escape(atob(toStringValue(s))))
      } catch {
        return null
      }
    },
  },
  parse_url: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'dynamic',
    impl: ([s]) => {
      if (isNull(s)) return null
      try {
        const u = new URL(toStringValue(s))
        const q: Record<string, KValue> = {}
        u.searchParams.forEach((v, k) => (q[k] = v))
        return {
          Scheme: u.protocol.replace(':', ''),
          Host: u.hostname,
          Port: u.port,
          Path: u.pathname,
          Username: u.username,
          Password: u.password,
          'Query Parameters': q,
          Fragment: u.hash.replace('#', ''),
        }
      } catch {
        return null
      }
    },
  },
  parse_json: { minArgs: 1, maxArgs: 1, type: () => 'dynamic', impl: ([s]) => toDynamic(s) },
  todynamic: { minArgs: 1, maxArgs: 1, type: () => 'dynamic', impl: ([s]) => toDynamic(s) },
  tostring: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a], [t]) => toStringValue(a, t),
  },
  gettype: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a], [t]) =>
      t !== 'dynamic'
        ? t
        : isNull(a)
          ? 'null'
          : Array.isArray(a)
            ? 'array'
            : typeof a === 'object'
              ? 'dictionary'
              : typeof a === 'string'
                ? 'string'
                : typeof a === 'boolean'
                  ? 'bool'
                  : Number.isInteger(a)
                    ? 'long'
                    : 'real',
  },
  isempty: { minArgs: 1, maxArgs: 1, type: () => 'bool', impl: ([a]) => isEmpty(a) },
  isnotempty: { minArgs: 1, maxArgs: 1, type: () => 'bool', impl: ([a]) => !isEmpty(a) },
  isnull: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'bool',
    impl: ([a], [t]) => (t === 'string' ? false : isNull(a)),
  },
  isnotnull: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'bool',
    impl: ([a], [t]) => (t === 'string' ? true : !isNull(a)),
  },
  not: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'bool',
    impl: ([a]) => (isNull(a) ? null : !toBool(a)),
  },
  coalesce: {
    minArgs: 1,
    maxArgs: 64,
    type: (args) => args.find((t) => t !== 'null') ?? 'dynamic',
    impl: (args) => args.find((a) => !isEmpty(a)) ?? null,
  },
  iff: {
    minArgs: 3,
    maxArgs: 3,
    type: (args) => (args[1] === 'null' ? args[2] : args[1]),
    impl: ([c, a, b]) => (c === true ? a : b),
  },
  iif: {
    minArgs: 3,
    maxArgs: 3,
    type: (args) => (args[1] === 'null' ? args[2] : args[1]),
    impl: ([c, a, b]) => (c === true ? a : b),
  },
  case: {
    minArgs: 3,
    maxArgs: 128,
    type: (args) => args[1],
    impl: (args) => {
      for (let i = 0; i + 1 < args.length; i += 2) if (args[i] === true) return args[i + 1]
      return args[args.length - 1]
    },
  },
  max_of: {
    minArgs: 2,
    maxArgs: 64,
    type: numericResult,
    impl: (args) => {
      const xs = args.map(num).filter((x): x is number => x !== null)
      return xs.length ? Math.max(...xs) : null
    },
  },
  min_of: {
    minArgs: 2,
    maxArgs: 64,
    type: numericResult,
    impl: (args) => {
      const xs = args.map(num).filter((x): x is number => x !== null)
      return xs.length ? Math.min(...xs) : null
    },
  },
  // Dynamic
  array_length: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a]) => (Array.isArray(a) ? a.length : null),
  },
  bag_keys: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'dynamic',
    impl: ([a]) => (a && typeof a === 'object' && !Array.isArray(a) ? Object.keys(a) : null),
  },
  bag_has_key: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'bool',
    impl: ([a, k]) =>
      a && typeof a === 'object' && !Array.isArray(a) ? toStringValue(k) in a : false,
  },
  pack: {
    minArgs: 2,
    maxArgs: 128,
    type: () => 'dynamic',
    impl: (args) => {
      const o: Record<string, KValue> = {}
      for (let i = 0; i + 1 < args.length; i += 2) o[toStringValue(args[i])] = args[i + 1]
      return o
    },
  },
  bag_pack: {
    minArgs: 2,
    maxArgs: 128,
    type: () => 'dynamic',
    impl: (args) => {
      const o: Record<string, KValue> = {}
      for (let i = 0; i + 1 < args.length; i += 2) o[toStringValue(args[i])] = args[i + 1]
      return o
    },
  },
  pack_array: { minArgs: 1, maxArgs: 128, type: () => 'dynamic', impl: (args) => args.slice() },
  set_has_element: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'bool',
    impl: ([arr, v]) =>
      Array.isArray(arr)
        ? arr.some(
            (x) => x === v || (typeof x === 'string' && typeof v === 'number' && Number(x) === v),
          )
        : false,
  },
  array_index_of: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'long',
    impl: ([arr, v]) => (Array.isArray(arr) ? arr.findIndex((x) => x === v) : -1),
  },
  array_concat: {
    minArgs: 1,
    maxArgs: 64,
    type: () => 'dynamic',
    impl: (args) => args.flatMap((a) => (Array.isArray(a) ? a : [])),
  },
  array_slice: {
    minArgs: 3,
    maxArgs: 3,
    type: () => 'dynamic',
    impl: ([arr, s, e]) =>
      Array.isArray(arr) ? arr.slice(num(s) ?? 0, (num(e) ?? arr.length - 1) + 1) : null,
  },
  array_sort_asc: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'dynamic',
    impl: ([arr]) =>
      Array.isArray(arr)
        ? [...arr].sort((a, b) => (toStringValue(a) < toStringValue(b) ? -1 : 1))
        : null,
  },
  strcat_array: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([arr, d]) =>
      Array.isArray(arr) ? arr.map((x) => toStringValue(x)).join(toStringValue(d)) : null,
  },
  // Conversion
  toint: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.trunc(n)
    },
  },
  tolong: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.trunc(n)
    },
  },
  toreal: { minArgs: 1, maxArgs: 1, type: () => 'real', impl: ([a]) => num(a) },
  todouble: { minArgs: 1, maxArgs: 1, type: () => 'real', impl: ([a]) => num(a) },
  todecimal: { minArgs: 1, maxArgs: 1, type: () => 'real', impl: ([a]) => num(a) },
  tobool: { minArgs: 1, maxArgs: 1, type: () => 'bool', impl: ([a]) => toBool(a) },
  toboolean: { minArgs: 1, maxArgs: 1, type: () => 'bool', impl: ([a]) => toBool(a) },
  todatetime: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'datetime',
    impl: ([a], [t]) =>
      isNull(a)
        ? null
        : t === 'datetime' || typeof a === 'number'
          ? (a as number)
          : parseDatetime(toStringValue(a)),
  },
  totimespan: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'timespan',
    impl: ([a], [t]) =>
      isNull(a)
        ? null
        : t === 'timespan' || typeof a === 'number'
          ? (a as number)
          : parseTimespan(toStringValue(a)),
  },
  unixtime_seconds_todatetime: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'datetime',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : n * 1000
    },
  },
  unixtime_milliseconds_todatetime: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'datetime',
    impl: ([a]) => num(a),
  },
  // Math
  round: {
    minArgs: 1,
    maxArgs: 2,
    type: (a) => (a[0] === 'long' ? 'long' : 'real'),
    impl: ([a, p]) => {
      const n = num(a)
      if (n === null) return null
      const f = 10 ** (num(p) ?? 0)
      return Math.round(n * f) / f
    },
  },
  floor: { minArgs: 1, maxArgs: 2, type: (a) => a[0], impl: ([a, b], [t]) => binValue(a, b, t) },
  ceiling: {
    minArgs: 1,
    maxArgs: 1,
    type: (a) => (a[0] === 'long' ? 'long' : 'real'),
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.ceil(n)
    },
  },
  abs: {
    minArgs: 1,
    maxArgs: 1,
    type: (a) => a[0],
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.abs(n)
    },
  },
  sqrt: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.sqrt(n)
    },
  },
  log: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.log(n)
    },
  },
  log10: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.log10(n)
    },
  },
  log2: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.log2(n)
    },
  },
  exp: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'real',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.exp(n)
    },
  },
  pow: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'real',
    impl: ([a, b]) => {
      const n = num(a)
      const m = num(b)
      return n === null || m === null ? null : n ** m
    },
  },
  bin: { minArgs: 2, maxArgs: 2, type: (a) => a[0], impl: ([a, b], [t]) => binValue(a, b, t) },
  bin_at: {
    minArgs: 3,
    maxArgs: 3,
    type: (a) => a[0],
    impl: ([a, b, c]) => {
      const v = num(a)
      const s = num(b)
      const f = num(c)
      if (v === null || s === null || f === null || s <= 0) return null
      return f + Math.floor((v - f) / s) * s
    },
  },
  // Time
  now: {
    minArgs: 0,
    maxArgs: 1,
    type: () => 'datetime',
    impl: ([off], _t, ctx) => ctx.now + (num(off ?? null) ?? 0),
  },
  ago: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'datetime',
    impl: ([d], _t, ctx) => {
      const n = num(d)
      return n === null ? null : ctx.now - n
    },
  },
  startofday: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      return n === null ? null : Math.floor(n / DAY) * DAY + (num(off ?? null) ?? 0) * DAY
    },
  },
  endofday: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      return n === null ? null : (Math.floor(n / DAY) + 1 + (num(off ?? null) ?? 0)) * DAY - 1
    },
  },
  startofhour: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      return n === null ? null : Math.floor(n / HOUR) * HOUR + (num(off ?? null) ?? 0) * HOUR
    },
  },
  endofhour: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      return n === null ? null : (Math.floor(n / HOUR) + 1 + (num(off ?? null) ?? 0)) * HOUR - 1
    },
  },
  startofweek: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      if (n === null) return null
      const day = Math.floor(n / DAY)
      const dow = new Date(day * DAY).getUTCDay()
      return (day - dow + 7 * (num(off ?? null) ?? 0)) * DAY
    },
  },
  startofmonth: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      if (n === null) return null
      const x = new Date(n)
      return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + (num(off ?? null) ?? 0), 1)
    },
  },
  endofmonth: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      if (n === null) return null
      const x = new Date(n)
      return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1 + (num(off ?? null) ?? 0), 1) - 1
    },
  },
  startofyear: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, off]) => {
      const n = num(d)
      if (n === null) return null
      return Date.UTC(new Date(n).getUTCFullYear() + (num(off ?? null) ?? 0), 0, 1)
    },
  },
  hourofday: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCHours()
    },
  },
  dayofweek: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'timespan',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCDay() * DAY
    },
  },
  dayofmonth: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCDate()
    },
  },
  dayofyear: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : datetimePart('dayofyear', n)
    },
  },
  getyear: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCFullYear()
    },
  },
  getmonth: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCMonth() + 1
    },
  },
  monthofyear: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : new Date(n).getUTCMonth() + 1
    },
  },
  weekofyear: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : weekOfYear(new Date(n))
    },
  },
  week_of_year: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([d]) => {
      const n = num(d)
      return n === null ? null : weekOfYear(new Date(n))
    },
  },
  datetime_part: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'long',
    impl: ([p, d]) => {
      const n = num(d)
      return n === null || isNull(p) ? null : datetimePart(toStringValue(p), n)
    },
  },
  datetime_diff: {
    minArgs: 3,
    maxArgs: 3,
    type: () => 'long',
    impl: ([u, a, b]) => {
      const x = num(a)
      const y = num(b)
      return x === null || y === null || isNull(u) ? null : datetimeDiff(toStringValue(u), x, y)
    },
  },
  datetime_add: {
    minArgs: 3,
    maxArgs: 3,
    type: () => 'datetime',
    impl: ([u, n, d]) => {
      const x = num(n)
      const y = num(d)
      return x === null || y === null || isNull(u) ? null : datetimeAdd(toStringValue(u), x, y)
    },
  },
  datetime_utc_to_local: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, tz]) => {
      const n = num(d)
      if (n === null || isNull(tz)) return null
      try {
        return n + tzOffsetMs(n, toStringValue(tz))
      } catch {
        return null
      }
    },
  },
  datetime_local_to_utc: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'datetime',
    impl: ([d, tz]) => {
      const n = num(d)
      if (n === null || isNull(tz)) return null
      try {
        const guess = n - tzOffsetMs(n, toStringValue(tz))
        return n - tzOffsetMs(guess, toStringValue(tz))
      } catch {
        return null
      }
    },
  },
  make_datetime: {
    minArgs: 3,
    maxArgs: 6,
    type: () => 'datetime',
    impl: (args) => {
      const [y, mo, d, h, mi, s] = args.map((a) => num(a) ?? 0)
      return Date.UTC(y, mo - 1, d, h ?? 0, mi ?? 0, s ?? 0)
    },
  },
  make_timespan: {
    minArgs: 2,
    maxArgs: 4,
    type: () => 'timespan',
    impl: (args) => {
      const v = args.map((a) => num(a) ?? 0)
      return v.length === 4
        ? ((v[0] * 24 + v[1]) * 60 + v[2]) * 60_000 + v[3] * 1000
        : v.length === 3
          ? (v[0] * 60 + v[1]) * 60_000 + v[2] * 1000
          : (v[0] * 60 + v[1]) * 60_000
    },
  },
  format_datetime: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([d, f]) => {
      const n = num(d)
      return n === null ? null : formatDatetimeWith(n, toStringValue(f))
    },
  },
  format_timespan: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'string',
    impl: ([d, f]) => {
      const n = num(d)
      if (n === null) return null
      const fmt = toStringValue(f)
      const base = Date.UTC(1970, 0, 1) + (n % DAY)
      return fmt
        .replace(/d+/, String(Math.floor(n / DAY)))
        .replace(/HH|H|hh|h|mm|m|ss|s|f+/g, (t) => formatDatetimeWith(base, t))
    },
  },
  // Network
  ipv4_is_private: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'bool',
    impl: ([ip]) =>
      isNull(ip) ? null : PRIVATE_RANGES.some((r) => ipv4InRange(toStringValue(ip), r) === true),
  },
  ipv4_is_in_range: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'bool',
    impl: ([ip, r]) =>
      isNull(ip) || isNull(r) ? null : ipv4InRange(toStringValue(ip), toStringValue(r)),
  },
  ipv4_is_in_any_range: {
    minArgs: 2,
    maxArgs: 64,
    type: () => 'bool',
    impl: ([ip, ...ranges]) =>
      isNull(ip)
        ? null
        : ranges
            .flatMap((r) => (Array.isArray(r) ? r : [r]))
            .some((r) => ipv4InRange(toStringValue(ip), toStringValue(r)) === true),
  },
  ipv4_is_match: {
    minArgs: 2,
    maxArgs: 3,
    type: () => 'bool',
    impl: ([a, b, bits]) => {
      if (isNull(a) || isNull(b)) return null
      const x = ipv4ToLong(toStringValue(a))
      const y = ipv4ToLong(toStringValue(b))
      if (x === null || y === null) return null
      const p = num(bits ?? null) ?? 32
      const mask = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0
      return (x & mask) >>> 0 === (y & mask) >>> 0
    },
  },
  ipv4_compare: {
    minArgs: 2,
    maxArgs: 2,
    type: () => 'long',
    impl: ([a, b]) => {
      const x = ipv4ToLong(toStringValue(a))
      const y = ipv4ToLong(toStringValue(b))
      return x === null || y === null ? null : x < y ? -1 : x > y ? 1 : 0
    },
  },
  parse_ipv4: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'long',
    impl: ([a]) => (isNull(a) ? null : ipv4ToLong(toStringValue(a))),
  },
  format_ipv4: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
    },
  },
  // Misc
  hash: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'long',
    impl: ([a, mod]) => {
      if (isNull(a)) return null
      const s = toStringValue(a)
      let h = 0xcbf29ce4
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        h = Math.imul(h, 0x01000193) >>> 0
      }
      const m = num(mod ?? null)
      return m ? h % m : h
    },
  },
  hash_sha256: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'string',
    impl: ([a]) => {
      if (isNull(a)) return null
      const s = toStringValue(a)
      let out = ''
      let h = 0x811c9dc5
      for (let k = 0; k < 8; k++) {
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i) + k
          h = Math.imul(h, 0x01000193) >>> 0
        }
        out += h.toString(16).padStart(8, '0')
      }
      return out
    },
  },
  tohex: {
    minArgs: 1,
    maxArgs: 2,
    type: () => 'string',
    impl: ([a]) => {
      const n = num(a)
      return n === null ? null : Math.trunc(n).toString(16)
    },
  },
  isascii: {
    minArgs: 1,
    maxArgs: 1,
    type: () => 'bool',
    impl: ([a]) => {
      if (isNull(a)) return null
      const s = toStringValue(a)
      for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return false
      return true
    },
  },
  typeof_: { minArgs: 1, maxArgs: 1, type: () => 'string', impl: () => null },
}

/** bin() and floor(): datetime or number rounded down to a multiple of the bin size. */
function binValue(a: KValue, b: KValue | undefined, _t: KType): KValue {
  const v = toNumber(a)
  if (v === null) return null
  if (b === undefined) return Math.floor(v)
  const size = toNumber(b)
  if (size === null || size <= 0) return null
  return Math.floor(v / size) * size
}

export const DYNAMIC_RESULT_HINT: Partial<Record<string, KType>> = {}

export { formatDatetime, formatTimespan, isNumeric, dynamicGet }
export type { KDynamic }
