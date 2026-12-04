// Tokenizer for the KQL subset. Positions are 1-based line and column, as the
// Sentinel editor reports them.
import { syntaxError } from './errors'

export type TokenKind =
  | 'raw' // the text inside datetime(...), timespan(...), dynamic(...)
  | 'ident' // bare identifier or ['bracketed name']
  | 'number' // long or real literal
  | 'string'
  | 'timespan' // 1h, 30m, 5d, 10s, 100ms
  | 'pipe'
  | 'op' // == != =~ !~ < > <= >= + - * / % = ! .. : ; , . ( ) [ ] { }
  | 'eof'

export interface Token {
  kind: TokenKind
  text: string
  /** For string: the unescaped value. For number/timespan: the numeric value (timespan in ms). */
  value?: string | number
  /** True when the number literal has a decimal point or exponent. */
  real?: boolean
  line: number
  column: number
  /** Offset in the source, for slicing the original text of expressions. */
  start: number
  end: number
}

const TIMESPAN_UNITS: Record<string, number> = {
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  m: 60_000,
  min: 60_000,
  minute: 60_000,
  minutes: 60_000,
  s: 1000,
  sec: 1000,
  second: 1000,
  seconds: 1000,
  ms: 1,
  milli: 1,
  millis: 1,
  millisecond: 1,
  milliseconds: 1,
  micro: 0.001,
  micros: 0.001,
  microsecond: 0.001,
  microseconds: 0.001,
  tick: 0.0001,
  ticks: 0.0001,
}

/** Typed literals whose argument is raw text, not tokens: datetime(2026-12-08T10:00:00Z). */
const RAW_LITERALS = new Set([
  'datetime',
  'date',
  'timespan',
  'time',
  'dynamic',
  'long',
  'int',
  'real',
  'double',
  'decimal',
  'bool',
  'string',
  'guid',
])

/** Operator names written with a dash. Lexed as one identifier. */
const DASHED = new Set([
  'project-away',
  'project-rename',
  'project-reorder',
  'project-keep',
  'mv-expand',
  'mv-apply',
  'make-series',
  'top-nested',
  'top-hitters',
])

export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  let line = 1
  let lineStart = 0
  const n = src.length
  const col = (pos: number) => pos - lineStart + 1

  while (i < n) {
    const c = src[i]
    // Whitespace and newlines.
    if (c === '\n') {
      i++
      line++
      lineStart = i
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    // Line comment.
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    const start = i
    const startCol = col(i)
    // Strings: "...", '...', @"...", @'...', h"..." (obfuscated prefix, treated as plain).
    if (
      c === '"' ||
      c === "'" ||
      ((c === '@' || c === 'h' || c === 'H') && (src[i + 1] === '"' || src[i + 1] === "'"))
    ) {
      const verbatim = c === '@'
      if (c !== '"' && c !== "'") i++
      const quote = src[i]
      i++
      let value = ''
      let closed = false
      while (i < n) {
        const ch = src[i]
        if (ch === quote) {
          if (verbatim && src[i + 1] === quote) {
            value += quote
            i += 2
            continue
          }
          i++
          closed = true
          break
        }
        if (ch === '\n') break
        if (ch === '\\' && !verbatim) {
          const e = src[i + 1]
          const map: Record<string, string> = {
            n: '\n',
            t: '\t',
            r: '\r',
            '\\': '\\',
            '"': '"',
            "'": "'",
            '0': '\0',
          }
          if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
            value += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16))
            i += 6
            continue
          }
          if (e in map) {
            value += map[e]
            i += 2
            continue
          }
          value += ch
          i++
          continue
        }
        value += ch
        i++
      }
      if (!closed)
        throw syntaxError(
          src.slice(start, Math.min(i, start + 20)),
          line,
          startCol,
          'closing quote',
        )
      out.push({
        kind: 'string',
        text: src.slice(start, i),
        value,
        line,
        column: startCol,
        start,
        end: i,
      })
      continue
    }
    // Bracketed identifier ['Column Name'] or ["Column Name"]. Glued to the
    // previous token it is an index instead: Entities["$id"].
    const prev = out[out.length - 1]
    const glued =
      prev !== undefined &&
      ((prev.end === i && (prev.kind === 'ident' || (prev.kind === 'op' && prev.text === ']'))) ||
        (prev.kind === 'op' && prev.text === ')'))
    if (c === '[' && !glued && (src[i + 1] === "'" || src[i + 1] === '"')) {
      const quote = src[i + 1]
      let j = i + 2
      let value = ''
      while (j < n && src[j] !== quote && src[j] !== '\n') value += src[j++]
      // ["a", 1] in a datatable is a list, not a bracketed name: fall through to the '[' operator.
      if (src[j] === quote && src[j + 1] === ']') {
        i = j + 2
        out.push({
          kind: 'ident',
          text: src.slice(start, i),
          value,
          line,
          column: startCol,
          start,
          end: i,
        })
        continue
      }
    }
    // Numbers and timespan literals.
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i
      let real = false
      if (src[j] === '0' && (src[j + 1] === 'x' || src[j + 1] === 'X')) {
        j += 2
        while (j < n && /[0-9a-fA-F]/.test(src[j])) j++
        out.push({
          kind: 'number',
          text: src.slice(i, j),
          value: parseInt(src.slice(i + 2, j), 16),
          line,
          column: startCol,
          start,
          end: j,
        })
        i = j
        continue
      }
      while (j < n && /[0-9]/.test(src[j])) j++
      if (src[j] === '.' && /[0-9]/.test(src[j + 1] ?? '')) {
        real = true
        j++
        while (j < n && /[0-9]/.test(src[j])) j++
      }
      if ((src[j] === 'e' || src[j] === 'E') && /[0-9+-]/.test(src[j + 1] ?? '')) {
        real = true
        j += 2
        while (j < n && /[0-9]/.test(src[j])) j++
      }
      const numText = src.slice(i, j)
      // Timespan suffix glued to the number: 1h, 30m, 5d, 10s, 100ms, 2.5h.
      let k = j
      while (k < n && /[a-zA-Z]/.test(src[k])) k++
      const unit = src.slice(j, k)
      if (unit && unit in TIMESPAN_UNITS) {
        out.push({
          kind: 'timespan',
          text: src.slice(i, k),
          value: Number(numText) * TIMESPAN_UNITS[unit],
          line,
          column: startCol,
          start,
          end: k,
        })
        i = k
        continue
      }
      if (unit)
        throw syntaxError(
          src.slice(i, k),
          line,
          startCol,
          'a number or a timespan literal such as 1h',
        )
      out.push({
        kind: 'number',
        text: numText,
        value: Number(numText),
        real,
        line,
        column: startCol,
        start,
        end: j,
      })
      i = j
      continue
    }
    // Identifiers, keywords, dashed operator names, $left / $right.
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++
      // Dashed operator names: project-away, mv-expand.
      if (src[j] === '-') {
        let k = j + 1
        while (k < n && /[A-Za-z]/.test(src[k])) k++
        const candidate = src.slice(i, k)
        if (DASHED.has(candidate)) j = k
      }
      // in~ is one operator.
      if (src.slice(i, j) === 'in' && src[j] === '~') j++
      const text = src.slice(i, j)
      out.push({ kind: 'ident', text, value: text, line, column: startCol, start, end: j })
      i = j
      // datetime(2026-12-08T10:00:00Z): the argument is raw text up to the matching parenthesis.
      if (RAW_LITERALS.has(text) && src[i] === '(') {
        let k = i + 1
        let depth = 1
        let quote: string | null = null
        while (k < n) {
          const ch = src[k]
          if (quote) {
            if (ch === '\\') k++
            else if (ch === quote) quote = null
          } else if (ch === '"' || ch === "'") quote = ch
          else if (ch === '(' || ch === '[' || ch === '{') depth++
          else if (ch === ')' || ch === ']' || ch === '}') {
            depth--
            if (depth === 0) break
          } else if (ch === '\n') {
            line++
            lineStart = k + 1
          }
          k++
        }
        if (k >= n) throw syntaxError('', line, col(i), "')'")
        out.push({ kind: 'op', text: '(', line, column: col(i), start: i, end: i + 1 })
        const inner = src.slice(i + 1, k)
        out.push({
          kind: 'raw',
          text: inner,
          value: inner.trim(),
          line,
          column: col(i + 1),
          start: i + 1,
          end: k,
        })
        out.push({ kind: 'op', text: ')', line, column: col(k), start: k, end: k + 1 })
        i = k + 1
      }
      continue
    }
    if (c === '|') {
      out.push({ kind: 'pipe', text: '|', line, column: startCol, start, end: i + 1 })
      i++
      continue
    }
    // Multi-character operators first.
    const three = src.slice(i, i + 3)
    const two = src.slice(i, i + 2)
    if (
      two === '==' ||
      two === '!=' ||
      two === '=~' ||
      two === '!~' ||
      two === '<=' ||
      two === '>=' ||
      two === '..' ||
      two === '<>'
    ) {
      out.push({
        kind: 'op',
        text: two === '<>' ? '!=' : two,
        line,
        column: startCol,
        start,
        end: i + 2,
      })
      i += 2
      continue
    }
    void three
    // Negated word operators: !contains, !has, !in, !startswith, !endswith, !in~, !has_cs.
    if (c === '!' && /[a-z]/.test(src[i + 1] ?? '')) {
      let j = i + 1
      while (j < n && /[A-Za-z_]/.test(src[j])) j++
      if (src[j] === '~') j++
      out.push({
        kind: 'ident',
        text: src.slice(i, j),
        value: src.slice(i, j),
        line,
        column: startCol,
        start,
        end: j,
      })
      i = j
      continue
    }
    if ('<>+-*/%=!:;,.()[]{}'.includes(c)) {
      out.push({ kind: 'op', text: c, line, column: startCol, start, end: i + 1 })
      i++
      continue
    }
    throw syntaxError(c, line, startCol)
  }
  out.push({ kind: 'eof', text: '', line, column: col(i), start: i, end: i })
  return out
}
