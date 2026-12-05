// Expression compiler: resolves names, checks types the way Kusto does
// (SEM0100 for unknown names, SEM0025 for type mismatches) and produces a
// closure that evaluates the expression on one row.
import type { Expr, TabularExpr } from './ast'
import { KqlError, semantic, typeMismatch, unresolvedColumn } from './errors'
import { FUNCTIONS, re2, type FnContext } from './functions'
import {
  type Column,
  type KRow,
  type KType,
  type KValue,
  type Relation,
  compare,
  equals,
  hasPrefixTerm,
  hasSuffixTerm,
  hasTerm,
  isNull,
  isNumeric,
  toBool,
  toNumber,
  toStringValue,
  dynamicGet,
  TYPE_ALIASES,
} from './values'

export interface Env {
  rows: KRow[]
  index: number
}

export interface Compiled {
  type: KType
  eval: (row: KRow, env: Env) => KValue
  /** True when the value does not depend on the row. */
  constant: boolean
  /** True when prev/next/row_number is used: the input must be serialized. */
  windowed: boolean
}

export interface Scope {
  columns: Column[]
  byName: Map<string, KType>
  /** Name of the operator being compiled, for error messages. */
  operator: string
  serialized: boolean
}

export interface CompileCtx extends FnContext {
  lets: Map<string, { type: KType; value: KValue }>
  runTabular: (q: TabularExpr) => Relation
}

export function makeScope(columns: Column[], operator: string, serialized = false): Scope {
  return { columns, byName: new Map(columns.map((c) => [c.name, c.type])), operator, serialized }
}

const EMPTY_ENV: Env = { rows: [], index: 0 }

export function constant(type: KType, value: KValue): Compiled {
  return { type, eval: () => value, constant: true, windowed: false }
}

function category(
  t: KType,
): 'string' | 'number' | 'bool' | 'datetime' | 'timespan' | 'dynamic' | 'null' {
  if (t === 'long' || t === 'real') return 'number'
  return t
}

/** Can values of these two types be compared with ==, <, in or between? */
function comparable(a: KType, b: KType): boolean {
  const ca = category(a)
  const cb = category(b)
  return ca === cb || ca === 'dynamic' || cb === 'dynamic' || ca === 'null' || cb === 'null'
}

export function typeFromName(name: string, pos: { line: number; column: number }): KType {
  const t = TYPE_ALIASES[name]
  if (!t) throw semantic(`Unknown type '${name}'`, pos.line, pos.column)
  return t
}

/** Static result type of an arithmetic expression, or an error when Kusto would refuse it. */
function arithmeticType(op: string, lt: KType, rt: KType, pos: Expr['pos']): KType {
  if (lt === 'dynamic' || rt === 'dynamic') return 'dynamic'
  if (lt === 'null') return rt === 'null' ? 'null' : rt
  if (rt === 'null') return lt
  const l = category(lt)
  const r = category(rt)
  if (l === 'number' && r === 'number') {
    if (op === '/') return lt === 'long' && rt === 'long' ? 'long' : 'real'
    return lt === 'real' || rt === 'real' ? 'real' : 'long'
  }
  if (op === '+') {
    if (lt === 'datetime' && rt === 'timespan') return 'datetime'
    if (lt === 'timespan' && rt === 'datetime') return 'datetime'
    if (lt === 'timespan' && rt === 'timespan') return 'timespan'
  }
  if (op === '-') {
    if (lt === 'datetime' && rt === 'datetime') return 'timespan'
    if (lt === 'datetime' && rt === 'timespan') return 'datetime'
    if (lt === 'timespan' && rt === 'timespan') return 'timespan'
  }
  if (
    op === '*' &&
    ((lt === 'timespan' && r === 'number') || (l === 'number' && rt === 'timespan'))
  )
    return 'timespan'
  if (op === '/' && lt === 'timespan' && rt === 'timespan') return 'real'
  if (op === '/' && lt === 'timespan' && r === 'number') return 'timespan'
  if (op === '%' && lt === 'timespan' && rt === 'timespan') return 'timespan'
  if (lt === 'string' || rt === 'string')
    throw semantic(
      `The '${op}' operator cannot be applied to strings; use strcat() to join text`,
      pos.line,
      pos.column,
      'SEM0025',
    )
  throw semantic(
    `Relop semantic error: SEM0025: The '${op}' operator cannot be applied to operands of type '${lt}' and '${rt}'`,
    pos.line,
    pos.column,
    'SEM0025',
  )
}

const regexCache = new Map<string, RegExp>()
function cachedRegex(pattern: string): RegExp {
  let r = regexCache.get(pattern)
  if (!r) {
    try {
      r = re2(pattern)
    } catch (e) {
      throw new KqlError(
        'semantic',
        'SEM0001',
        `Invalid regular expression '${pattern}': ${(e as Error).message}`,
      )
    }
    regexCache.set(pattern, r)
  }
  return r
}

function stringOp(op: string): (hay: string, needle: string) => boolean {
  switch (op) {
    case 'contains':
      return (h, n) => h.toLowerCase().includes(n.toLowerCase())
    case 'contains_cs':
      return (h, n) => h.includes(n)
    case 'has':
      return (h, n) => hasTerm(h, n)
    case 'has_cs':
      return (h, n) => hasTerm(h, n, true)
    case 'hasprefix':
      return (h, n) => hasPrefixTerm(h, n)
    case 'hasprefix_cs':
      return (h, n) => hasPrefixTerm(h, n, true)
    case 'hassuffix':
      return (h, n) => hasSuffixTerm(h, n)
    case 'hassuffix_cs':
      return (h, n) => hasSuffixTerm(h, n, true)
    case 'startswith':
      return (h, n) => h.toLowerCase().startsWith(n.toLowerCase())
    case 'startswith_cs':
      return (h, n) => h.startsWith(n)
    case 'endswith':
      return (h, n) => h.toLowerCase().endsWith(n.toLowerCase())
    case 'endswith_cs':
      return (h, n) => h.endsWith(n)
    case 'matches regex':
      return (h, n) => cachedRegex(n).test(h)
    case '=~':
      return (h, n) => h.toLowerCase() === n.toLowerCase()
    case '!~':
      return (h, n) => h.toLowerCase() !== n.toLowerCase()
    default:
      throw new Error(`unknown string operator ${op}`)
  }
}

export const STRING_OPERATORS = new Set([
  'contains',
  'contains_cs',
  'has',
  'has_cs',
  'hasprefix',
  'hasprefix_cs',
  'hassuffix',
  'hassuffix_cs',
  'startswith',
  'startswith_cs',
  'endswith',
  'endswith_cs',
  'matches regex',
  '=~',
  '!~',
])

/** Window functions: only valid after serialize, sort or top. */
const WINDOW_FUNCTIONS = new Set([
  'prev',
  'next',
  'row_number',
  'row_cumsum',
  'row_rank_dense',
  'row_rank_min',
])

export function compileExpr(expr: Expr, scope: Scope, ctx: CompileCtx): Compiled {
  switch (expr.kind) {
    case 'literal':
      return constant(
        expr.value === null ? (expr.type === 'null' ? 'null' : expr.type) : expr.type,
        expr.value as KValue,
      )
    case 'column':
      return compileColumn(expr.name, expr.pos, scope, ctx)
    case 'star':
      throw semantic(
        `'${scope.operator}' operator: '*' is only valid inside count() or arg_max()/arg_min()`,
        expr.pos.line,
        expr.pos.column,
      )
    case 'qualified':
      throw semantic(
        `'$${expr.side}' is only valid in the 'on' clause of join`,
        expr.pos.line,
        expr.pos.column,
      )
    case 'unary':
      return compileUnary(expr, scope, ctx)
    case 'binary':
      return compileBinary(expr, scope, ctx)
    case 'in':
      return compileIn(expr, scope, ctx)
    case 'between':
      return compileBetween(expr, scope, ctx)
    case 'member': {
      const target = compileExpr(expr.target, scope, ctx)
      if (target.type !== 'dynamic' && target.type !== 'null')
        throw semantic(
          `'${scope.operator}' operator: dot notation ('.${expr.name}') needs a dynamic value; '${exprText(expr.target)}' is ${target.type}. Use parse_json() first`,
          expr.pos.line,
          expr.pos.column,
        )
      const name = expr.name
      return {
        type: 'dynamic',
        eval: (row, env) => dynamicGet(target.eval(row, env), name),
        constant: target.constant,
        windowed: target.windowed,
      }
    }
    case 'index': {
      const target = compileExpr(expr.target, scope, ctx)
      const index = compileExpr(expr.index, scope, ctx)
      if (target.type !== 'dynamic' && target.type !== 'null')
        throw semantic(
          `'${scope.operator}' operator: indexing with [] needs a dynamic value; '${exprText(expr.target)}' is ${target.type}`,
          expr.pos.line,
          expr.pos.column,
        )
      return {
        type: 'dynamic',
        eval: (row, env) => {
          const i = index.eval(row, env)
          if (isNull(i)) return null
          return dynamicGet(target.eval(row, env), typeof i === 'number' ? i : toStringValue(i))
        },
        constant: target.constant && index.constant,
        windowed: target.windowed || index.windowed,
      }
    }
    case 'toscalar': {
      const rel = ctx.runTabular(expr.query)
      if (rel.columns.length === 0) return constant('null', null)
      const col = rel.columns[0]
      const v = rel.rows.length ? (rel.rows[0][col.name] ?? null) : null
      return constant(col.type, v)
    }
    case 'call':
      return compileCall(expr, scope, ctx)
  }
}

function exprText(e: Expr): string {
  switch (e.kind) {
    case 'column':
      return e.name
    case 'member':
      return `${exprText(e.target)}.${e.name}`
    case 'call':
      return `${e.name}(...)`
    case 'literal':
      return String(e.value)
    default:
      return e.kind
  }
}

function compileColumn(name: string, pos: Expr['pos'], scope: Scope, ctx: CompileCtx): Compiled {
  const type = scope.byName.get(name)
  if (type !== undefined) {
    // String columns are never null in Kusto: a missing value reads as ''.
    if (type === 'string')
      return { type, eval: (row) => (row[name] ?? '') as KValue, constant: false, windowed: false }
    return {
      type,
      eval: (row) => (row[name] === undefined ? null : row[name]),
      constant: false,
      windowed: false,
    }
  }
  const v = ctx.lets.get(name)
  if (v) return constant(v.type, v.value)
  throw unresolvedColumn(scope.operator, name, pos.line, pos.column)
}

function compileUnary(
  expr: Extract<Expr, { kind: 'unary' }>,
  scope: Scope,
  ctx: CompileCtx,
): Compiled {
  const operand = compileExpr(expr.operand, scope, ctx)
  if (expr.op === '-') {
    if (
      !isNumeric(operand.type) &&
      operand.type !== 'timespan' &&
      operand.type !== 'dynamic' &&
      operand.type !== 'null'
    )
      throw typeMismatch('-', 'long', expr.pos.line, expr.pos.column)
    return {
      type: operand.type,
      eval: (r, e) => {
        const v = toNumber(operand.eval(r, e))
        return v === null ? null : -v
      },
      constant: operand.constant,
      windowed: operand.windowed,
    }
  }
  if (operand.type !== 'bool' && operand.type !== 'dynamic' && operand.type !== 'null')
    throw typeMismatch('not', 'bool', expr.pos.line, expr.pos.column)
  return {
    type: 'bool',
    eval: (r, e) => {
      const v = toBool(operand.eval(r, e))
      return v === null ? null : !v
    },
    constant: operand.constant,
    windowed: operand.windowed,
  }
}

function compileBinary(
  expr: Extract<Expr, { kind: 'binary' }>,
  scope: Scope,
  ctx: CompileCtx,
): Compiled {
  const op = expr.op
  const pos = expr.pos
  // Logical: three-valued, short-circuit.
  if (op === 'and' || op === 'or') {
    const l = compileExpr(expr.left, scope, ctx)
    const r = compileExpr(expr.right, scope, ctx)
    for (const side of [l, r])
      if (side.type !== 'bool' && side.type !== 'dynamic' && side.type !== 'null')
        throw typeMismatch(op, 'bool', pos.line, pos.column)
    const meta = { constant: l.constant && r.constant, windowed: l.windowed || r.windowed }
    if (op === 'and') {
      return {
        type: 'bool',
        ...meta,
        eval: (row, env) => {
          const a = toBool(l.eval(row, env))
          if (a === false) return false
          const b = toBool(r.eval(row, env))
          if (b === false) return false
          return a === true && b === true ? true : null
        },
      }
    }
    return {
      type: 'bool',
      ...meta,
      eval: (row, env) => {
        const a = toBool(l.eval(row, env))
        if (a === true) return true
        const b = toBool(r.eval(row, env))
        if (b === true) return true
        return a === false && b === false ? false : null
      },
    }
  }
  // Negated word operators: !contains, !has, !startswith ...
  if (op.startsWith('!') && op !== '!=' && op !== '!~') {
    const inner = compileBinary({ ...expr, op: op.slice(1) }, scope, ctx)
    return {
      ...inner,
      eval: (row, env) => {
        const v = inner.eval(row, env)
        return v === null ? null : !v
      },
    }
  }
  // * has "x": the operator on every string and dynamic column, true when one matches
  if (expr.left.kind === 'star' && STRING_OPERATORS.has(op)) {
    const r = compileExpr(expr.right, scope, ctx)
    if (r.type !== 'string' && r.type !== 'dynamic' && r.type !== 'null')
      throw typeMismatch(op, 'string', pos.line, pos.column)
    const f = stringOp(op)
    const cols = scope.columns.filter((c) => c.type === 'string' || c.type === 'dynamic')
    return {
      type: 'bool',
      constant: false,
      windowed: r.windowed,
      eval: (row, env) => {
        const b = r.eval(row, env)
        if (isNull(b)) return null
        const needle = toStringValue(b, r.type)
        return cols.some((c) => {
          const v = row[c.name]
          return !isNull(v) && f(toStringValue(v, c.type), needle)
        })
      },
    }
  }
  const l = compileExpr(expr.left, scope, ctx)
  const r = compileExpr(expr.right, scope, ctx)
  const meta = { constant: l.constant && r.constant, windowed: l.windowed || r.windowed }
  if (STRING_OPERATORS.has(op)) {
    // Kusto wants strings on both sides. Numbers are converted through tostring() here (documented deviation).
    if (r.type !== 'string' && r.type !== 'dynamic' && r.type !== 'null')
      throw typeMismatch(op, 'string', pos.line, pos.column)
    const f = stringOp(op)
    const lt = l.type
    const rt = r.type
    return {
      type: 'bool',
      ...meta,
      eval: (row, env) => {
        const a = l.eval(row, env)
        const b = r.eval(row, env)
        if (isNull(b)) return null
        if (isNull(a)) return lt === 'string' ? f('', toStringValue(b, rt)) : null
        return f(toStringValue(a, lt), toStringValue(b, rt))
      },
    }
  }
  if (op === '==' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    if (!comparable(l.type, r.type))
      throw typeMismatch(op, l.type === 'null' ? r.type : l.type, pos.line, pos.column)
    const neg = op === '!='
    if (op === '==' || op === '!=') {
      return {
        type: 'bool',
        ...meta,
        eval: (row, env) => {
          const v = equals(l.eval(row, env), r.eval(row, env))
          return v === null ? null : neg ? !v : v
        },
      }
    }
    const test =
      op === '<'
        ? (c: number) => c < 0
        : op === '>'
          ? (c: number) => c > 0
          : op === '<='
            ? (c: number) => c <= 0
            : (c: number) => c >= 0
    return {
      type: 'bool',
      ...meta,
      eval: (row, env) => {
        const c = compare(l.eval(row, env), r.eval(row, env))
        return c === null ? null : test(c)
      },
    }
  }
  if (op === '+' || op === '-' || op === '*' || op === '/' || op === '%') {
    const type = arithmeticType(op, l.type, r.type, pos)
    const integer = type === 'long'
    return {
      type,
      ...meta,
      eval: (row, env) => {
        const a = toNumber(l.eval(row, env))
        const b = toNumber(r.eval(row, env))
        if (a === null || b === null) return null
        switch (op) {
          case '+':
            return a + b
          case '-':
            return a - b
          case '*':
            return a * b
          case '/':
            if (b === 0) return integer ? null : a === 0 ? NaN : a > 0 ? Infinity : -Infinity
            return integer ? Math.trunc(a / b) : a / b
          default:
            return b === 0 ? null : a % b
        }
      },
    }
  }
  throw semantic(`Unknown operator '${op}'`, pos.line, pos.column)
}

function compileIn(expr: Extract<Expr, { kind: 'in' }>, scope: Scope, ctx: CompileCtx): Compiled {
  const left = compileExpr(expr.left, scope, ctx)
  const insensitive = expr.op.endsWith('~')
  const negate = expr.op.startsWith('!')
  const opName = expr.op.replace('!', '')
  const norm = (v: KValue): KValue =>
    insensitive && typeof v === 'string'
      ? v.toLowerCase()
      : typeof v === 'object' && v !== null
        ? JSON.stringify(v)
        : v
  let items: Compiled[]
  if (expr.subquery) {
    const rel = ctx.runTabular(expr.subquery)
    if (rel.columns.length === 0)
      throw semantic(`'in' operator: the subquery has no columns`, expr.pos.line, expr.pos.column)
    const col = rel.columns[0]
    if (!comparable(left.type, col.type))
      throw typeMismatch(opName, left.type, expr.pos.line, expr.pos.column)
    items = rel.rows.map((r) => constant(col.type, r[col.name] ?? null))
  } else {
    items = expr.items!.map((e) => compileExpr(e, scope, ctx))
    for (const it of items)
      if (!comparable(left.type, it.type))
        throw typeMismatch(opName, left.type, expr.pos.line, expr.pos.column)
  }
  const meta = {
    constant: left.constant && items.every((i) => i.constant),
    windowed: left.windowed || items.some((i) => i.windowed),
  }
  // Fast path: constant list.
  if (items.every((i) => i.constant)) {
    const set = new Set<KValue>()
    for (const it of items) {
      const v = it.eval({}, EMPTY_ENV)
      if (!isNull(v)) set.add(norm(v))
    }
    const numeric = [...set].every((v) => typeof v === 'number')
    return {
      type: 'bool',
      ...meta,
      eval: (row, env) => {
        let v = left.eval(row, env)
        if (isNull(v)) return negate
        if (numeric && typeof v === 'string') v = toNumber(v)
        const hit = set.has(norm(v)) || (typeof v === 'number' && set.has(String(v)))
        return negate ? !hit : hit
      },
    }
  }
  return {
    type: 'bool',
    ...meta,
    eval: (row, env) => {
      const v = left.eval(row, env)
      if (isNull(v)) return negate
      for (const it of items) {
        const w = it.eval(row, env)
        if (
          insensitive && typeof v === 'string' && typeof w === 'string'
            ? v.toLowerCase() === w.toLowerCase()
            : equals(v, w) === true
        )
          return !negate
      }
      return negate
    },
  }
}

function compileBetween(
  expr: Extract<Expr, { kind: 'between' }>,
  scope: Scope,
  ctx: CompileCtx,
): Compiled {
  const v = compileExpr(expr.value, scope, ctx)
  const lo = compileExpr(expr.low, scope, ctx)
  const hi = compileExpr(expr.high, scope, ctx)
  if (!comparable(v.type, lo.type))
    throw typeMismatch('between', v.type, expr.pos.line, expr.pos.column)
  // datetime between (start .. 1h): the high bound is a duration from the start.
  const spanHigh = (v.type === 'datetime' || lo.type === 'datetime') && hi.type === 'timespan'
  if (!spanHigh && !comparable(v.type, hi.type))
    throw typeMismatch('between', v.type, expr.pos.line, expr.pos.column)
  const negate = expr.negate
  return {
    type: 'bool',
    constant: v.constant && lo.constant && hi.constant,
    windowed: v.windowed || lo.windowed || hi.windowed,
    eval: (row, env) => {
      const x = v.eval(row, env)
      const a = lo.eval(row, env)
      let b = hi.eval(row, env)
      if (spanHigh && typeof a === 'number' && typeof b === 'number') b = a + b
      const c1 = compare(x, a)
      const c2 = compare(x, b)
      if (c1 === null || c2 === null) return null
      const inside = c1 >= 0 && c2 <= 0
      return negate ? !inside : inside
    },
  }
}

function compileCall(
  expr: Extract<Expr, { kind: 'call' }>,
  scope: Scope,
  ctx: CompileCtx,
): Compiled {
  const name = expr.name
  const pos = expr.pos
  const op = scope.operator
  const argc = expr.args.length
  switch (name) {
    case 'ingestion_time': {
      if (!scope.byName.has('_IngestionTime')) return constant('datetime', null)
      return {
        type: 'datetime',
        eval: (row) => (row._IngestionTime ?? null) as KValue,
        constant: false,
        windowed: false,
      }
    }
    case 'column_ifexists': {
      if (argc !== 2) throw semantic(`column_ifexists() expects 2 arguments`, pos.line, pos.column)
      const nameExpr = expr.args[0]
      const colName =
        nameExpr.kind === 'literal'
          ? String(nameExpr.value)
          : nameExpr.kind === 'column'
            ? nameExpr.name
            : null
      if (colName !== null && scope.byName.has(colName))
        return compileColumn(colName, pos, scope, ctx)
      return compileExpr(expr.args[1], scope, ctx)
    }
    case 'pack_all': {
      const cols = scope.columns
      return {
        type: 'dynamic',
        constant: false,
        windowed: false,
        eval: (row) => {
          const o: Record<string, KValue> = {}
          for (const c of cols) o[c.name] = row[c.name] ?? (c.type === 'string' ? '' : null)
          return o
        },
      }
    }
    case 'has_any':
    case 'has_all': {
      const left = compileExpr(expr.args[0], scope, ctx)
      const items = expr.args.slice(1).map((a) => compileExpr(a, scope, ctx))
      const all = name === 'has_all'
      const lt = left.type
      return {
        type: 'bool',
        constant: false,
        windowed: left.windowed,
        eval: (row, env) => {
          const hay = toStringValue(left.eval(row, env), lt)
          const needles: string[] = []
          for (const it of items) {
            const v = it.eval(row, env)
            if (Array.isArray(v)) for (const x of v) needles.push(toStringValue(x))
            else if (!isNull(v)) needles.push(toStringValue(v))
          }
          if (needles.length === 0) return false
          return all ? needles.every((n) => hasTerm(hay, n)) : needles.some((n) => hasTerm(hay, n))
        },
      }
    }
    case 'iff':
    case 'iif': {
      if (argc !== 3)
        throw semantic(`${name}(): expected 3 arguments, got ${argc}`, pos.line, pos.column)
      const [c, a, b] = expr.args.map((e) => compileExpr(e, scope, ctx))
      if (c.type !== 'bool' && c.type !== 'dynamic' && c.type !== 'null')
        throw semantic(
          `${name}(): the first argument must be of type bool, got ${c.type}`,
          pos.line,
          pos.column,
          'SEM0025',
        )
      const type = unifyTypes(name, a.type, b.type, pos)
      return {
        type,
        constant: c.constant && a.constant && b.constant,
        windowed: c.windowed || a.windowed || b.windowed,
        eval: (row, env) =>
          toBool(c.eval(row, env)) === true ? a.eval(row, env) : b.eval(row, env),
      }
    }
    case 'case': {
      if (argc < 3 || argc % 2 === 0)
        throw semantic(
          `case(): expected an odd number of arguments (predicate, value, ..., default), got ${argc}`,
          pos.line,
          pos.column,
        )
      const parts = expr.args.map((e) => compileExpr(e, scope, ctx))
      let type: KType = parts[argc - 1].type
      for (let i = 0; i + 1 < argc; i += 2) {
        if (parts[i].type !== 'bool' && parts[i].type !== 'dynamic' && parts[i].type !== 'null')
          throw semantic(
            `case(): argument #${i + 1} must be of type bool`,
            pos.line,
            pos.column,
            'SEM0025',
          )
        type = unifyTypes('case', parts[i + 1].type, type, pos)
      }
      return {
        type,
        constant: parts.every((p) => p.constant),
        windowed: parts.some((p) => p.windowed),
        eval: (row, env) => {
          for (let i = 0; i + 1 < argc; i += 2)
            if (toBool(parts[i].eval(row, env)) === true) return parts[i + 1].eval(row, env)
          return parts[argc - 1].eval(row, env)
        },
      }
    }
    case 'coalesce': {
      const parts = expr.args.map((e) => compileExpr(e, scope, ctx))
      let type: KType = 'null'
      for (const p of parts) type = unifyTypes('coalesce', type, p.type, pos)
      return {
        type,
        constant: parts.every((p) => p.constant),
        windowed: parts.some((p) => p.windowed),
        eval: (row, env) => {
          for (const p of parts) {
            const v = p.eval(row, env)
            if (!isNull(v) && v !== '') return v
          }
          return type === 'string' ? '' : null
        },
      }
    }
    case 'row_number':
    case 'prev':
    case 'next':
    case 'row_cumsum':
      return compileWindow(expr, scope, ctx)
    case 'typeof':
      throw semantic(
        `typeof() is only valid inside mv-expand ... to typeof(...)`,
        pos.line,
        pos.column,
      )
  }
  if (WINDOW_FUNCTIONS.has(name))
    throw semantic(`${name}() is not in this subset`, pos.line, pos.column)
  const spec = FUNCTIONS[name]
  if (!spec)
    throw semantic(
      `'${op}' operator: Failed to resolve scalar expression named '${name}'. Unknown function: '${name}'`,
      pos.line,
      pos.column,
      'SEM0100',
    )
  if (argc < spec.minArgs || argc > spec.maxArgs) {
    const want =
      spec.minArgs === spec.maxArgs ? `${spec.minArgs}` : `${spec.minArgs} to ${spec.maxArgs}`
    throw semantic(`${name}(): expected ${want} argument(s), got ${argc}`, pos.line, pos.column)
  }
  const args = expr.args.map((e) => compileExpr(e, scope, ctx))
  const types = args.map((a) => a.type)
  const type = spec.type(types)
  const impl = spec.impl
  const n = args.length
  const meta = {
    constant: args.every((a) => a.constant) && name !== 'now' && name !== 'ago',
    windowed: args.some((a) => a.windowed),
  }
  if (n === 1) {
    const a0 = args[0]
    return { type, ...meta, eval: (row, env) => impl([a0.eval(row, env)], types, ctx) }
  }
  if (n === 2) {
    const [a0, a1] = args
    return {
      type,
      ...meta,
      eval: (row, env) => impl([a0.eval(row, env), a1.eval(row, env)], types, ctx),
    }
  }
  return {
    type,
    ...meta,
    eval: (row, env) => {
      const vals = new Array<KValue>(n)
      for (let i = 0; i < n; i++) vals[i] = args[i].eval(row, env)
      return impl(vals, types, ctx)
    },
  }
}

/** Common type of two branches (iff, case, coalesce). */
function unifyTypes(fn: string, a: KType, b: KType, pos: Expr['pos']): KType {
  if (a === b) return a
  if (a === 'null') return b
  if (b === 'null') return a
  if (a === 'dynamic' || b === 'dynamic') return 'dynamic'
  if (isNumeric(a) && isNumeric(b)) return 'real'
  throw semantic(
    `${fn}(): the result arguments must be of the same type; got ${a} and ${b}`,
    pos.line,
    pos.column,
    'SEM0025',
  )
}

function compileWindow(
  expr: Extract<Expr, { kind: 'call' }>,
  scope: Scope,
  ctx: CompileCtx,
): Compiled {
  const name = expr.name
  const pos = expr.pos
  if (!scope.serialized)
    throw semantic(
      `${name}() can only be used on a serialized (ordered) input. Add '| serialize' or '| sort by ...' before '${scope.operator}'`,
      pos.line,
      pos.column,
    )
  const args = expr.args.map((e) => compileExpr(e, scope, ctx))
  if (name === 'row_number') {
    const start = args[0]
    return {
      type: 'long',
      constant: false,
      windowed: true,
      eval: (row, env) => env.index + (start ? (toNumber(start.eval(row, env)) ?? 1) : 1),
    }
  }
  if (name === 'row_cumsum') {
    if (args.length < 1) throw semantic('row_cumsum(): expected a term', pos.line, pos.column)
    const term = args[0]
    const restart = args[1]
    let acc = 0
    let last = -1
    return {
      type: term.type === 'real' ? 'real' : term.type,
      constant: false,
      windowed: true,
      eval: (row, env) => {
        if (env.index <= last || (restart && toBool(restart.eval(row, env)) === true)) acc = 0
        if (env.index !== last) acc += toNumber(term.eval(row, env)) ?? 0
        last = env.index
        return acc
      },
    }
  }
  // prev(col [, offset [, default]]) and next(...)
  if (args.length < 1) throw semantic(`${name}(): expected a column`, pos.line, pos.column)
  const col = args[0]
  const offset = args[1]
  const dflt = args[2]
  const dir = name === 'prev' ? -1 : 1
  return {
    type: col.type,
    constant: false,
    windowed: true,
    eval: (row, env) => {
      const k = offset ? (toNumber(offset.eval(row, env)) ?? 1) : 1
      const j = env.index + dir * k
      if (j < 0 || j >= env.rows.length) return dflt ? dflt.eval(row, env) : null
      return col.eval(env.rows[j], { rows: env.rows, index: j })
    },
  }
}

/** Evaluate a constant expression (let statements, take counts). */
export function evalConstant(
  expr: Expr,
  ctx: CompileCtx,
  operator = 'let',
): { type: KType; value: KValue } {
  const c = compileExpr(expr, makeScope([], operator), ctx)
  return { type: c.type, value: c.eval({}, EMPTY_ENV) }
}
