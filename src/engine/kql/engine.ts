// Tabular evaluator: runs a parsed query against relations. Operators are
// compiled once and then stream over plain row objects.
import type { Expr, NamedExpr, Operator, Query, SortKey, Source, TabularExpr } from './ast'
import {
  AGGREGATES,
  checkAggregate,
  literalText,
  type AggCall,
  type AggSpec,
  type AggState,
} from './aggregates'
import {
  type Compiled,
  type CompileCtx,
  type Env,
  type Scope,
  compileExpr,
  evalConstant,
  makeScope,
  typeFromName,
} from './compile'
import { KqlError, semantic, typeMismatch, unresolvedColumn, unresolvedTable } from './errors'
import { parse } from './parser'
import {
  type Column,
  type KRow,
  type KType,
  type KValue,
  type Relation,
  compare,
  groupKey,
  isNull,
  toBool,
  toDynamic,
  toNumber,
  toStringValue,
} from './values'

export interface TableProvider {
  /** Names of every table a query may read. */
  names(): string[]
  /** Columns of a table, in schema order. */
  columns(name: string): Column[] | null
  /** Rows of a table within the query's time range and visibility. */
  rows(name: string): KRow[]
  /** Rows of a table regardless of the time picker (still only what has arrived). */
  allRows?(name: string): KRow[]
}

export interface EngineOptions {
  now: number
  maxRows?: number
  tables: TableProvider
}

export interface RenderSpec {
  chart: string
}

export interface QueryStats {
  elapsedMs: number
  rowsScanned: number
  tables: string[]
}

export interface QueryResult {
  columns: Column[]
  rows: KRow[]
  /** True when the result was cut at maxRows. */
  truncated: boolean
  totalRows: number
  render: RenderSpec | null
  stats: QueryStats
  warnings: string[]
}

export const DEFAULT_MAX_ROWS = 30_000
const RANGE_LIMIT = 10_000_000

const EMPTY_ENV: Env = { rows: [], index: 0 }

function rel(columns: Column[], rows: KRow[], serialized = false): Relation {
  return { columns, rows, serialized }
}

function defaultName(ne: NamedExpr, index: number, used: Set<string>): string {
  if (ne.name) return ne.name
  const e = ne.expr
  if (e.kind === 'column') return e.name
  if (e.kind === 'call' && e.name === 'bin' && e.args[0]?.kind === 'column') return e.args[0].name
  let n = index
  let name = `Column${n}`
  while (used.has(name)) name = `Column${++n}`
  return name
}

/** Replace every aggregation call inside an expression by a column reference. */
function rewriteAggregates(
  e: Expr,
  replace: (call: Extract<Expr, { kind: 'call' }>) => string,
): Expr {
  const walk = (x: Expr): Expr => {
    switch (x.kind) {
      case 'call':
        if (x.name in AGGREGATES) return { kind: 'column', name: replace(x), pos: x.pos }
        return { ...x, args: x.args.map(walk) }
      case 'binary':
        return { ...x, left: walk(x.left), right: walk(x.right) }
      case 'unary':
        return { ...x, operand: walk(x.operand) }
      case 'in':
        return { ...x, left: walk(x.left), items: x.items ? x.items.map(walk) : null }
      case 'between':
        return { ...x, value: walk(x.value), low: walk(x.low), high: walk(x.high) }
      case 'member':
        return { ...x, target: walk(x.target) }
      case 'index':
        return { ...x, target: walk(x.target), index: walk(x.index) }
      default:
        return x
    }
  }
  return walk(e)
}

export class Engine {
  private readonly ctx: CompileCtx
  private readonly tabularLets = new Map<string, Relation>()
  private readonly tableNames: Set<string>
  readonly stats: QueryStats = { elapsedMs: 0, rowsScanned: 0, tables: [] }
  readonly warnings: string[] = []
  render: RenderSpec | null = null

  private readonly options: EngineOptions

  constructor(options: EngineOptions) {
    this.options = options
    this.tableNames = new Set(options.tables.names())
    this.ctx = {
      now: options.now,
      lets: new Map(),
      runTabular: (q) => this.runTabular(q),
    }
  }

  get knownTables(): Set<string> {
    return this.tableNames
  }

  run(query: Query): Relation {
    for (const st of query.statements) {
      if (st.kind === 'let-scalar') this.ctx.lets.set(st.name, evalConstant(st.expr, this.ctx))
      else this.tabularLets.set(st.name, this.runTabular(st.query))
    }
    return this.runTabular(query.body)
  }

  runTabular(q: TabularExpr): Relation {
    let r = this.runSource(q.source)
    for (const op of q.operators) {
      const next = this.runOperator(r, op)
      // Rows that are still the table's own rows keep its name, for union withsource.
      if (next.source === undefined && next.columns === r.columns) next.source = r.source
      r = next
    }
    return r
  }

  private loadTable(name: string, pos: { line: number; column: number }): Relation {
    const letRel = this.tabularLets.get(name)
    if (letRel) return letRel
    const columns = this.options.tables.columns(name)
    if (!columns) throw unresolvedTable(name, pos.line, pos.column)
    const rows = this.options.tables.rows(name)
    this.stats.rowsScanned += rows.length
    if (!this.stats.tables.includes(name)) this.stats.tables.push(name)
    return { ...rel(columns, rows), source: name }
  }

  private runSource(s: Source): Relation {
    switch (s.kind) {
      case 'table':
        return this.loadTable(s.name, s.pos)
      case 'paren':
        return this.runTabular(s.query)
      case 'union':
        return this.union(
          s.sources.map((q) => this.runTabular(q)),
          s.withSource,
        )
      case 'print': {
        const scope = makeScope([], 'print')
        const used = new Set<string>()
        const row: KRow = {}
        const columns: Column[] = []
        s.columns.forEach((ne, i) => {
          const name = ne.name ?? (ne.expr.kind === 'column' ? ne.expr.name : `print_${i}`)
          const c = compileExpr(ne.expr, scope, this.ctx)
          columns.push({ name, type: c.type })
          row[name] = c.eval({}, EMPTY_ENV)
          used.add(name)
        })
        return rel(columns, [row])
      }
      case 'datatable': {
        const columns = s.columns.map((c) => ({ name: c.name, type: typeFromName(c.type, s.pos) }))
        if (columns.length === 0)
          throw semantic('datatable: at least one column is required', s.pos.line, s.pos.column)
        if (s.values.length % columns.length !== 0)
          throw semantic(
            `datatable: ${s.values.length} values do not fill ${columns.length} columns evenly`,
            s.pos.line,
            s.pos.column,
          )
        const rows: KRow[] = []
        for (let i = 0; i < s.values.length; i += columns.length) {
          const row: KRow = {}
          columns.forEach((c, k) => {
            row[c.name] = castTo(evalConstant(s.values[i + k], this.ctx, 'datatable').value, c.type)
          })
          rows.push(row)
        }
        return rel(columns, rows)
      }
      case 'watchlist': {
        // Sentinel ignores the time picker for _GetWatchlist: the items count
        // however long ago they were uploaded (Microsoft Learn, "Build queries
        // or rules with watchlists").
        const all =
          this.options.tables.allRows && !this.tabularLets.has('Watchlist')
            ? (() => {
                const cols = this.options.tables.columns('Watchlist')
                if (!cols) throw unresolvedTable('Watchlist', s.pos.line, s.pos.column)
                const rows = this.options.tables.allRows!('Watchlist')
                this.stats.rowsScanned += rows.length
                if (!this.stats.tables.includes('Watchlist')) this.stats.tables.push('Watchlist')
                return rel(cols, rows)
              })()
            : this.loadTable('Watchlist', s.pos)
        const items = all.rows.filter((r) => r.WatchlistAlias === s.alias)
        if (items.length === 0)
          throw semantic(
            `Watchlist '${s.alias}' does not exist. Known aliases: ${[...new Set(all.rows.map((r) => String(r.WatchlistAlias)))].join(', ')}`,
            s.pos.line,
            s.pos.column,
            'SEM0100',
          )
        const fields: string[] = []
        for (const r of items) {
          const item = r.WatchlistItem
          if (item && typeof item === 'object' && !Array.isArray(item))
            for (const k of Object.keys(item)) if (!fields.includes(k)) fields.push(k)
        }
        const columns: Column[] = [
          { name: '_DTItemId', type: 'string' },
          { name: 'LastUpdatedTimeUTC', type: 'datetime' },
          { name: 'SearchKey', type: 'string' },
          ...fields.map((f) => ({ name: f, type: 'string' as KType })),
        ]
        const out: KRow[] = items.map((r) => {
          const row: KRow = {
            _DTItemId: r._DTItemId,
            LastUpdatedTimeUTC: r.LastUpdatedTimeUTC,
            SearchKey: r.SearchKey,
          }
          const item = (r.WatchlistItem ?? {}) as Record<string, unknown>
          for (const f of fields) {
            const v = item[f]
            row[f] =
              v === null || v === undefined
                ? ''
                : typeof v === 'object'
                  ? JSON.stringify(v)
                  : String(v)
          }
          return row
        })
        return rel(columns, out)
      }
      case 'range': {
        const from = evalConstant(s.from, this.ctx, 'range')
        const to = evalConstant(s.to, this.ctx, 'range')
        const step = evalConstant(s.step, this.ctx, 'range')
        const a = toNumber(from.value)
        const b = toNumber(to.value)
        const st = toNumber(step.value)
        if (a === null || b === null || st === null || st === 0)
          throw semantic(
            'range: from, to and step must be non-null and step must not be zero',
            s.pos.line,
            s.pos.column,
          )
        const rows: KRow[] = []
        for (let v = a; st > 0 ? v <= b : v >= b; v += st) {
          rows.push({ [s.name]: v })
          if (rows.length >= RANGE_LIMIT)
            throw semantic(
              `range: more than ${RANGE_LIMIT.toLocaleString('en-US')} rows`,
              s.pos.line,
              s.pos.column,
            )
        }
        return rel(
          [
            {
              name: s.name,
              type:
                from.type === 'datetime'
                  ? 'datetime'
                  : from.type === 'timespan'
                    ? 'timespan'
                    : from.type === 'real' || step.type === 'real'
                      ? 'real'
                      : 'long',
            },
          ],
          rows,
        )
      }
    }
  }

  private runOperator(input: Relation, op: Operator): Relation {
    switch (op.kind) {
      case 'where':
        return this.where(input, op)
      case 'project':
        return this.project(input, op.columns, 'project')
      case 'project-away':
        return this.projectAway(input, op.names, op.pos, false)
      case 'project-keep':
        return this.projectAway(input, op.names, op.pos, true)
      case 'project-rename':
        return this.projectRename(input, op)
      case 'project-reorder':
        return this.projectReorder(input, op)
      case 'extend':
        return this.extend(input, op.columns, 'extend', input.serialized)
      case 'summarize':
        return this.summarize(input, op)
      case 'sort':
        return this.sort(input, op.keys, 'sort')
      case 'take':
        return this.take(input, op.count, op.pos)
      case 'top':
        return this.take(this.sort(input, [op.key], 'top'), op.count, op.pos)
      case 'distinct':
        return this.distinct(input, op)
      case 'count':
        return rel([{ name: 'Count', type: 'long' }], [{ Count: input.rows.length }])
      case 'join':
        return this.join(input, op)
      case 'union':
        return this.union([input, ...op.sources.map((q) => this.runTabular(q))], op.withSource)
      case 'serialize':
        return this.extend({ ...input, serialized: true }, op.columns, 'serialize', true)
      case 'mv-expand':
        return this.mvExpand(input, op)
      case 'parse':
        return this.parse(input, op)
      case 'render':
        this.render = { chart: op.chart }
        return input
      case 'getschema':
        return rel(
          [
            { name: 'ColumnName', type: 'string' },
            { name: 'ColumnOrdinal', type: 'long' },
            { name: 'DataType', type: 'string' },
            { name: 'ColumnType', type: 'string' },
          ],
          input.columns.map((c, i) => ({
            ColumnName: c.name,
            ColumnOrdinal: i,
            DataType: dotnetType(c.type),
            ColumnType: c.type,
          })),
        )
      case 'search':
        return this.search(input, op)
    }
  }

  private where(input: Relation, op: Extract<Operator, { kind: 'where' }>): Relation {
    const scope = makeScope(input.columns, 'where', input.serialized)
    const c = compileExpr(op.expr, scope, this.ctx)
    if (c.type !== 'bool' && c.type !== 'dynamic' && c.type !== 'null')
      throw semantic(
        `'where' operator: the expression must be of type bool, got ${c.type}`,
        op.pos.line,
        op.pos.column,
        'SEM0025',
      )
    const out: KRow[] = []
    const rows = input.rows
    const env: Env = { rows, index: 0 }
    const ev = c.eval
    for (let i = 0; i < rows.length; i++) {
      env.index = i
      const v = ev(rows[i], env)
      if (v === true || (c.type === 'dynamic' && toBool(v) === true)) out.push(rows[i])
    }
    return { ...rel(input.columns, out, input.serialized), source: input.source }
  }

  private compileNamed(
    input: Relation,
    columns: NamedExpr[],
    operator: string,
    serialized: boolean,
  ): { name: string; c: Compiled }[] {
    const scope = makeScope(input.columns, operator, serialized)
    const used = new Set<string>()
    const out: { name: string; c: Compiled }[] = []
    let unnamed = 0
    columns.forEach((ne) => {
      const name = defaultName(
        ne,
        ne.name || ne.expr.kind === 'column' ? 0 : ++unnamed,
        new Set([...used, ...input.columns.map((c) => c.name)]),
      )
      if (used.has(name))
        throw semantic(
          `'${operator}' operator: duplicate column name '${name}'`,
          ne.pos.line,
          ne.pos.column,
        )
      used.add(name)
      out.push({ name, c: compileExpr(ne.expr, scope, this.ctx) })
    })
    return out
  }

  private project(input: Relation, columns: NamedExpr[], operator: string): Relation {
    const compiled = this.compileNamed(input, columns, operator, input.serialized)
    const cols: Column[] = compiled.map((x) => ({ name: x.name, type: x.c.type }))
    const rows = input.rows
    const out = new Array<KRow>(rows.length)
    const env: Env = { rows, index: 0 }
    const n = compiled.length
    for (let i = 0; i < rows.length; i++) {
      env.index = i
      const r: KRow = {}
      for (let k = 0; k < n; k++) r[compiled[k].name] = compiled[k].c.eval(rows[i], env)
      out[i] = r
    }
    return rel(cols, out, input.serialized)
  }

  private extend(
    input: Relation,
    columns: NamedExpr[],
    operator: string,
    serialized: boolean,
  ): Relation {
    if (columns.length === 0) return { ...input, serialized }
    const compiled = this.compileNamed(input, columns, operator, serialized)
    const cols: Column[] = input.columns.filter((c) => !compiled.some((x) => x.name === c.name))
    for (const x of compiled) cols.push({ name: x.name, type: x.c.type })
    const rows = input.rows
    const out = new Array<KRow>(rows.length)
    const env: Env = { rows, index: 0 }
    const n = compiled.length
    for (let i = 0; i < rows.length; i++) {
      env.index = i
      const r: KRow = { ...rows[i] }
      for (let k = 0; k < n; k++) r[compiled[k].name] = compiled[k].c.eval(rows[i], env)
      out[i] = r
    }
    return rel(cols, out, serialized)
  }

  private matchNames(
    input: Relation,
    names: string[],
    pos: { line: number; column: number },
    operator: string,
  ): Set<string> {
    const picked = new Set<string>()
    for (const n of names) {
      if (n.includes('*')) {
        const re = new RegExp(
          `^${n
            .split('*')
            .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*')}$`,
        )
        for (const c of input.columns) if (re.test(c.name)) picked.add(c.name)
      } else {
        if (!input.columns.some((c) => c.name === n))
          throw unresolvedColumn(operator, n, pos.line, pos.column)
        picked.add(n)
      }
    }
    return picked
  }

  private projectAway(
    input: Relation,
    names: string[],
    pos: { line: number; column: number },
    keep: boolean,
  ): Relation {
    const op = keep ? 'project-keep' : 'project-away'
    const picked = this.matchNames(input, names, pos, op)
    const cols = input.columns.filter((c) => picked.has(c.name) === keep)
    return this.narrow(input, cols)
  }

  private narrow(input: Relation, cols: Column[]): Relation {
    const names = cols.map((c) => c.name)
    const out = input.rows.map((row) => {
      const r: KRow = {}
      for (const n of names) if (row[n] !== undefined) r[n] = row[n]
      return r
    })
    return rel(cols, out, input.serialized)
  }

  private projectRename(
    input: Relation,
    op: Extract<Operator, { kind: 'project-rename' }>,
  ): Relation {
    const map = new Map<string, string>()
    for (const r of op.renames) {
      if (!input.columns.some((c) => c.name === r.from))
        throw unresolvedColumn('project-rename', r.from, op.pos.line, op.pos.column)
      map.set(r.from, r.to)
    }
    const cols = input.columns.map((c) => ({ name: map.get(c.name) ?? c.name, type: c.type }))
    const out = input.rows.map((row) => {
      const r: KRow = {}
      for (const c of input.columns) r[map.get(c.name) ?? c.name] = row[c.name] as KValue
      return r
    })
    return rel(cols, out, input.serialized)
  }

  private projectReorder(
    input: Relation,
    op: Extract<Operator, { kind: 'project-reorder' }>,
  ): Relation {
    const picked = this.matchNames(input, op.names, op.pos, 'project-reorder')
    const firstCols: Column[] = []
    for (const n of op.names) {
      for (const c of input.columns)
        if ((n.includes('*') ? picked.has(c.name) : c.name === n) && !firstCols.includes(c))
          firstCols.push(c)
    }
    const rest = input.columns.filter((c) => !firstCols.includes(c))
    return rel([...firstCols, ...rest], input.rows, input.serialized)
  }

  private sortKeys(input: Relation, keys: SortKey[], operator: string): Compiled[] {
    const scope = makeScope(input.columns, operator, input.serialized)
    return keys.map((k) => {
      const c = compileExpr(k.expr, scope, this.ctx)
      if (c.type === 'dynamic')
        throw semantic(
          `'${operator}' operator: cannot sort by a dynamic column; convert it with tostring() or tolong() first`,
          k.expr.pos.line,
          k.expr.pos.column,
          'SEM0025',
        )
      return c
    })
  }

  private sort(input: Relation, keys: SortKey[], operator: string): Relation {
    const compiled = this.sortKeys(input, keys, operator)
    const rows = input.rows
    const n = rows.length
    const env: Env = { rows, index: 0 }
    // Precompute key values once per row.
    const keyVals = compiled.map((c) => {
      const arr = new Array<KValue>(n)
      for (let i = 0; i < n; i++) {
        env.index = i
        arr[i] = c.eval(rows[i], env)
      }
      return arr
    })
    const idx = new Array<number>(n)
    for (let i = 0; i < n; i++) idx[i] = i
    const dirs = keys.map((k) => (k.asc ? 1 : -1))
    // Kusto: asc puts nulls first, desc puts nulls last, unless told otherwise.
    const nullsFirst = keys.map((k) => (k.nullsFirst === null ? k.asc : k.nullsFirst))
    idx.sort((a, b) => {
      for (let k = 0; k < keyVals.length; k++) {
        const va = keyVals[k][a]
        const vb = keyVals[k][b]
        const na = isNull(va)
        const nb = isNull(vb)
        if (na || nb) {
          if (na && nb) continue
          return (na ? -1 : 1) * (nullsFirst[k] ? 1 : -1)
        }
        const c = compare(va, vb)
        if (c !== null && c !== 0) return c * dirs[k]
      }
      return a - b
    })
    return rel(
      input.columns,
      idx.map((i) => rows[i]),
      true,
    )
  }

  private take(input: Relation, countExpr: Expr, pos: { line: number; column: number }): Relation {
    const c = evalConstant(countExpr, this.ctx, 'take')
    const n = toNumber(c.value)
    if (n === null || n < 0)
      throw semantic(
        `'take' operator: the count must be a non-negative number`,
        pos.line,
        pos.column,
      )
    return rel(input.columns, input.rows.slice(0, n), input.serialized)
  }

  private distinct(input: Relation, op: Extract<Operator, { kind: 'distinct' }>): Relation {
    let compiled: { name: string; c: Compiled }[]
    if (op.columns === 'all') {
      const scope = makeScope(input.columns, 'distinct')
      compiled = input.columns.map((c) => ({
        name: c.name,
        c: compileExpr({ kind: 'column', name: c.name, pos: op.pos }, scope, this.ctx),
      }))
    } else {
      compiled = this.compileNamed(
        input,
        op.columns.map((e) => ({ name: null, expr: e, pos: e.pos })),
        'distinct',
        false,
      )
    }
    const seen = new Set<string>()
    const out: KRow[] = []
    const env: Env = { rows: input.rows, index: 0 }
    const vals = new Array<KValue>(compiled.length)
    for (let i = 0; i < input.rows.length; i++) {
      env.index = i
      for (let k = 0; k < compiled.length; k++) vals[k] = compiled[k].c.eval(input.rows[i], env)
      const key = groupKey(vals)
      if (seen.has(key)) continue
      seen.add(key)
      const r: KRow = {}
      compiled.forEach((x, k) => (r[x.name] = vals[k]))
      out.push(r)
    }
    return rel(
      compiled.map((x) => ({ name: x.name, type: x.c.type })),
      out,
    )
  }

  private summarize(input: Relation, op: Extract<Operator, { kind: 'summarize' }>): Relation {
    const scope = makeScope(input.columns, 'summarize', input.serialized)
    // Group keys.
    const byUsed = new Set<string>()
    let unnamed = 0
    const by = op.by.map((ne) => {
      const name = defaultName(ne, ne.name ? 0 : ++unnamed, byUsed)
      byUsed.add(name)
      return { name, c: compileExpr(ne.expr, scope, this.ctx) }
    })
    interface AggPlan {
      agg: AggCall
      spec: AggSpec
      args: Compiled[]
      consts: KValue[]
      outputs: Column[]
      /** For arg_max/arg_min/any with '*': the columns to copy from the chosen row. */
      starColumns: Column[] | null
      /** Hidden plans feed an expression such as max(X) - min(X). */
      hidden: boolean
    }
    const plans: AggPlan[] = []
    const outCols: Column[] = by.map((b) => ({ name: b.name, type: b.c.type }))
    const used = new Set(outCols.map((c) => c.name))
    const uniq = (n: string): string => {
      let name = n
      let k = 1
      while (used.has(name)) name = `${n}${k++}`
      used.add(name)
      return name
    }
    const addPlan = (agg: AggCall, hidden: boolean): AggPlan => {
      const spec = checkAggregate(agg)
      const starAt = agg.args.findIndex((a) => a.kind === 'star')
      if (starAt >= 0 && !['arg_max', 'arg_min', 'any', 'take_any'].includes(agg.func))
        throw semantic(`${agg.func}(): '*' is not a valid argument`, agg.pos.line, agg.pos.column)
      if (
        hidden &&
        (starAt >= 0 || ['arg_max', 'arg_min', 'any', 'take_any', 'percentiles'].includes(agg.func))
      )
        throw semantic(
          `${agg.func}() cannot be part of a larger expression in summarize; give it its own column`,
          agg.pos.line,
          agg.pos.column,
        )
      const argExprs = agg.args.filter((a) => a.kind !== 'star')
      const args = argExprs.map((a) => compileExpr(a, scope, this.ctx))
      if (spec.predicate !== undefined) {
        const p = args[spec.predicate]
        if (p && p.type !== 'bool' && p.type !== 'dynamic')
          throw typeMismatch(agg.func, 'bool', agg.pos.line, agg.pos.column)
      }
      if (
        ['sum', 'sumif', 'avg', 'avgif', 'percentile', 'percentiles', 'stdev', 'variance'].includes(
          agg.func,
        )
      ) {
        const t = args[0].type
        if (t === 'string' || t === 'bool' || t === 'datetime')
          throw semantic(
            `${agg.func}(): the argument must be numeric or timespan, got ${t}`,
            agg.pos.line,
            agg.pos.column,
            'SEM0025',
          )
      }
      const consts = argExprs.map((_a, i) =>
        args[i].constant ? args[i].eval({}, EMPTY_ENV) : null,
      )
      const argText = literalText(argExprs[0])
      const outputs: Column[] = []
      let starColumns: Column[] | null = null
      if (hidden) {
        outputs.push({ name: `__agg${plans.length}`, type: spec.type(args.map((a) => a.type)) })
      } else if (agg.func === 'arg_max' || agg.func === 'arg_min') {
        // First column: the key; then the named columns or all other columns.
        outputs.push({ name: uniq(agg.name ?? (argText || agg.func)), type: args[0].type })
        if (starAt >= 0) {
          starColumns = input.columns.filter((c) => !outputs.some((o) => o.name === c.name))
          for (const c of starColumns) outputs.push({ name: uniq(c.name), type: c.type })
        } else {
          argExprs.slice(1).forEach((e, i) =>
            outputs.push({
              name: uniq(literalText(e) || `${agg.func}_${i + 1}`),
              type: args[i + 1].type,
            }),
          )
        }
      } else if (agg.func === 'any' || agg.func === 'take_any') {
        if (starAt >= 0) {
          starColumns = input.columns
          for (const c of starColumns) outputs.push({ name: uniq(c.name), type: c.type })
        } else
          argExprs.forEach((e, i) =>
            outputs.push({
              name: uniq(agg.name && i === 0 ? agg.name : `any_${literalText(e)}`),
              type: args[i].type,
            }),
          )
      } else if (spec.multi) {
        const count = spec.multi(agg.args)
        for (let i = 0; i < count; i++)
          outputs.push({
            name: uniq(
              agg.name
                ? count === 1
                  ? agg.name
                  : `${agg.name}_${literalText(agg.args[i + 1])}`
                : `percentile_${argText}_${literalText(agg.args[i + 1])}`,
            ),
            type: spec.type(args.map((a) => a.type)),
          })
      } else {
        outputs.push({
          name: uniq(agg.name ?? spec.name(argText, agg.args)),
          type: spec.type(args.map((a) => a.type)),
        })
      }
      if (!hidden) outCols.push(...outputs)
      const plan = { agg, spec, args, consts, outputs, starColumns, hidden }
      plans.push(plan)
      return plan
    }
    // Expressions over aggregates: max(X) - min(X). Compiled against the hidden aggregate columns.
    const derived: { name: string; c: Compiled }[] = []
    for (const ne of op.aggregates) {
      const e = ne.expr
      if (e.kind === 'call' && e.name in AGGREGATES) {
        addPlan({ name: ne.name, func: e.name, args: e.args, pos: e.pos }, false)
        continue
      }
      const hiddenCols: Column[] = []
      const rewritten = rewriteAggregates(e, (call) => {
        const plan = addPlan({ name: null, func: call.name, args: call.args, pos: call.pos }, true)
        hiddenCols.push(plan.outputs[0])
        return plan.outputs[0].name
      })
      if (hiddenCols.length === 0)
        throw semantic(
          `'summarize' operator: '${ne.expr.kind === 'column' ? ne.expr.name : 'the expression'}' is not an aggregation function; use count(), dcount(), max() ... or put it after 'by'`,
          ne.pos.line,
          ne.pos.column,
          'SEM0100',
        )
      const dscope = makeScope(
        [...outCols.filter((c) => by.some((b) => b.name === c.name)), ...hiddenCols],
        'summarize',
      )
      const c = compileExpr(rewritten, dscope, this.ctx)
      const name = uniq(ne.name ?? `Column${++unnamed}`)
      outCols.push({ name, type: c.type })
      derived.push({ name, c })
    }
    // Grouping pass.
    const groups = new Map<string, { keys: KValue[]; states: AggState[] }>()
    const rows = input.rows
    const env: Env = { rows, index: 0 }
    const keyVals = new Array<KValue>(by.length)
    const argTypes = plans.map((p) => p.args.map((a) => a.type))
    const makeStates = (): AggState[] => {
      const states = new Array<AggState>(plans.length)
      for (let p = 0; p < plans.length; p++)
        states[p] = plans[p].spec.create(argTypes[p], plans[p].consts)
      return states
    }
    // Argument buffers are reused per row; states copy what they keep.
    const argBuffers = plans.map((p) => new Array<KValue>(p.args.length))
    if (by.length === 0) groups.set('', { keys: [], states: makeStates() })
    for (let i = 0; i < rows.length; i++) {
      env.index = i
      const row = rows[i]
      let key = ''
      if (by.length > 0) {
        for (let k = 0; k < by.length; k++) keyVals[k] = by[k].c.eval(row, env)
        key = groupKey(keyVals)
      }
      let g = groups.get(key)
      if (!g) {
        g = { keys: keyVals.slice(), states: makeStates() }
        groups.set(key, g)
      }
      for (let p = 0; p < plans.length; p++) {
        const args = plans[p].args
        const vals = argBuffers[p]
        for (let k = 0; k < args.length; k++) vals[k] = args[k].eval(row, env)
        g.states[p].step(vals, row)
      }
    }
    // Output.
    const out: KRow[] = []
    for (const g of groups.values()) {
      const r: KRow = {}
      by.forEach((b, k) => (r[b.name] = g.keys[k]))
      plans.forEach((plan, p) => {
        const res = g.states[p].result()
        if (
          plan.agg.func === 'arg_max' ||
          plan.agg.func === 'arg_min' ||
          plan.agg.func === 'any' ||
          plan.agg.func === 'take_any'
        ) {
          const vals = res as KValue[]
          const st = g.states[p] as unknown as { row: KRow | null }
          if (plan.starColumns) {
            const srcRow =
              plan.agg.func === 'any' || plan.agg.func === 'take_any'
                ? firstRowOfGroup(g.keys)
                : st.row
            let o = 0
            if (plan.agg.func === 'arg_max' || plan.agg.func === 'arg_min')
              r[plan.outputs[o++].name] = vals[0] ?? null
            for (const c of plan.starColumns)
              r[plan.outputs[o++].name] = srcRow ? (srcRow[c.name] ?? null) : null
          } else plan.outputs.forEach((c, i) => (r[c.name] = vals[i] ?? null))
        } else if (plan.spec.multi || plan.agg.func === 'percentile') {
          const vals = res as KValue[]
          plan.outputs.forEach((c, i) => (r[c.name] = vals[i] ?? null))
        } else r[plan.outputs[0].name] = res as KValue
      })
      for (const d of derived) r[d.name] = d.c.eval(r, EMPTY_ENV)
      for (const plan of plans) if (plan.hidden) delete r[plan.outputs[0].name]
      out.push(r)
    }
    return rel(outCols, out)

    function firstRowOfGroup(keys: KValue[]): KRow | null {
      const want = groupKey(keys)
      for (let i = 0; i < rows.length; i++) {
        env.index = i
        if (groupKey(by.map((b) => b.c.eval(rows[i], env))) === want) return rows[i]
      }
      return null
    }
  }

  private join(left: Relation, op: Extract<Operator, { kind: 'join' }>): Relation {
    const right = this.runTabular(op.right)
    const lscope = makeScope(left.columns, 'join')
    const rscope = makeScope(right.columns, 'join')
    const keys = op.on.map((k) => {
      const l =
        k.left.kind === 'qualified'
          ? { kind: 'column' as const, name: k.left.name, pos: k.left.pos }
          : k.left
      const r =
        k.right.kind === 'qualified'
          ? { kind: 'column' as const, name: k.right.name, pos: k.right.pos }
          : k.right
      const lc = compileExpr(l, lscope, this.ctx)
      const rc = compileExpr(r, rscope, this.ctx)
      if (lc.type !== rc.type && lc.type !== 'dynamic' && rc.type !== 'dynamic')
        throw semantic(
          `'join' operator: the key '${l.kind === 'column' ? l.name : '?'}' has type ${lc.type} on the left and ${rc.type} on the right`,
          op.pos.line,
          op.pos.column,
          'SEM0025',
        )
      return { lc, rc }
    })
    const kind = op.joinKind
    // Output columns: left, then right with suffix 1 where names collide.
    const leftNames = new Set(left.columns.map((c) => c.name))
    const rightMap = new Map<string, string>()
    const columns: Column[] = [...left.columns]
    const semi =
      kind === 'leftsemi' || kind === 'leftanti' || kind === 'rightsemi' || kind === 'rightanti'
    if (kind === 'rightsemi' || kind === 'rightanti') {
      columns.length = 0
      columns.push(...right.columns)
    } else if (!semi) {
      for (const c of right.columns) {
        let name = c.name
        if (leftNames.has(name)) {
          let i = 1
          while (leftNames.has(`${c.name}${i}`) || rightMap.has(`${c.name}${i}`)) i++
          name = `${c.name}${i}`
        }
        rightMap.set(c.name, name)
        columns.push({ name, type: c.type })
      }
    }
    // Hash the right side.
    const renv: Env = { rows: right.rows, index: 0 }
    const rightIndex = new Map<string, number[]>()
    const rkeys = new Array<KValue>(keys.length)
    for (let i = 0; i < right.rows.length; i++) {
      renv.index = i
      let skip = false
      for (let k = 0; k < keys.length; k++) {
        const v = keys[k].rc.eval(right.rows[i], renv)
        if (isNull(v)) {
          skip = true
          break
        }
        rkeys[k] = v
      }
      if (skip) continue
      const key = groupKey(rkeys)
      const list = rightIndex.get(key)
      if (list) list.push(i)
      else rightIndex.set(key, [i])
    }
    const merge = (l: KRow, r: KRow | null): KRow => {
      const out: KRow = { ...l }
      for (const c of right.columns) out[rightMap.get(c.name)!] = r ? (r[c.name] ?? null) : null
      return out
    }
    const out: KRow[] = []
    const lenv: Env = { rows: left.rows, index: 0 }
    const matchedRight = new Set<number>()
    const seenLeftKeys = new Set<string>()
    const lkeys = new Array<KValue>(keys.length)
    for (let i = 0; i < left.rows.length; i++) {
      lenv.index = i
      const lrow = left.rows[i]
      let nullKey = false
      for (let k = 0; k < keys.length; k++) {
        const v = keys[k].lc.eval(lrow, lenv)
        if (isNull(v)) {
          nullKey = true
          break
        }
        lkeys[k] = v
      }
      const key = nullKey ? null : groupKey(lkeys)
      const matches = key === null ? undefined : rightIndex.get(key)
      switch (kind) {
        case 'innerunique': {
          if (key === null || !matches) break
          if (seenLeftKeys.has(key)) break
          seenLeftKeys.add(key)
          for (const j of matches) out.push(merge(lrow, right.rows[j]))
          break
        }
        case 'inner':
          if (matches) for (const j of matches) out.push(merge(lrow, right.rows[j]))
          break
        case 'leftouter':
          if (matches) for (const j of matches) out.push(merge(lrow, right.rows[j]))
          else out.push(merge(lrow, null))
          break
        case 'rightouter':
        case 'fullouter':
          if (matches)
            for (const j of matches) {
              matchedRight.add(j)
              out.push(merge(lrow, right.rows[j]))
            }
          else if (kind === 'fullouter') out.push(merge(lrow, null))
          break
        case 'leftsemi':
          if (matches) out.push(lrow)
          break
        case 'leftanti':
          if (!matches) out.push(lrow)
          break
        case 'rightsemi':
        case 'rightanti':
          if (matches) for (const j of matches) matchedRight.add(j)
          break
      }
    }
    if (kind === 'rightouter' || kind === 'fullouter') {
      const emptyLeft: KRow = {}
      for (const c of left.columns) emptyLeft[c.name] = null
      for (let j = 0; j < right.rows.length; j++)
        if (!matchedRight.has(j)) out.push(merge(emptyLeft, right.rows[j]))
    }
    if (kind === 'rightsemi')
      for (let j = 0; j < right.rows.length; j++) if (matchedRight.has(j)) out.push(right.rows[j])
    if (kind === 'rightanti')
      for (let j = 0; j < right.rows.length; j++) if (!matchedRight.has(j)) out.push(right.rows[j])
    return rel(columns, out)
  }

  private union(parts: Relation[], withSource: string | null): Relation {
    const columns: Column[] = []
    const seen = new Map<string, Column>()
    if (withSource) {
      const c = { name: withSource, type: 'string' as KType }
      columns.push(c)
      seen.set(withSource, c)
    }
    for (const p of parts) {
      for (const c of p.columns) {
        const prev = seen.get(c.name)
        if (!prev) {
          const nc = { ...c }
          columns.push(nc)
          seen.set(c.name, nc)
        } else if (prev.type !== c.type) prev.type = 'dynamic'
      }
    }
    const out: KRow[] = []
    parts.forEach((p) => {
      const sourceName = p.source ?? 'union'
      for (const row of p.rows) {
        if (!withSource && p.columns.length === columns.length) out.push(row)
        else {
          const r: KRow = withSource ? { [withSource]: sourceName, ...row } : { ...row }
          out.push(r)
        }
      }
    })
    return rel(columns, out)
  }
  private mvExpand(input: Relation, op: Extract<Operator, { kind: 'mv-expand' }>): Relation {
    const scope = makeScope(input.columns, 'mv-expand')
    const items = op.columns.map((c, i) => {
      const compiled = compileExpr(c.expr, scope, this.ctx)
      const name = c.name ?? (c.expr.kind === 'column' ? c.expr.name : `Column${i + 1}`)
      const toType = c.toType ? typeFromName(c.toType, op.pos) : null
      if (compiled.type !== 'dynamic' && compiled.type !== 'null')
        throw semantic(
          `'mv-expand' operator: '${name}' must be dynamic, got ${compiled.type}. Use parse_json() first`,
          op.pos.line,
          op.pos.column,
          'SEM0025',
        )
      return { name, compiled, toType }
    })
    const columns = input.columns.filter((c) => !items.some((it) => it.name === c.name))
    for (const it of items) columns.push({ name: it.name, type: it.toType ?? 'dynamic' })
    const limit = op.limit ?? 2_147_483_647
    const out: KRow[] = []
    const env: Env = { rows: input.rows, index: 0 }
    for (let i = 0; i < input.rows.length; i++) {
      env.index = i
      const row = input.rows[i]
      // Each column expands independently; several are zipped by position.
      const lists = items.map((it) => expandValues(it.compiled.eval(row, env)))
      const n = Math.min(limit, Math.max(...lists.map((l) => l.length)))
      for (let k = 0; k < n; k++) {
        const r: KRow = { ...row }
        items.forEach((it, idx) => {
          const v = lists[idx][k] ?? null
          r[it.name] = it.toType ? castTo(v, it.toType) : v
        })
        out.push(r)
      }
    }
    return rel(columns, out)
  }

  private parse(input: Relation, op: Extract<Operator, { kind: 'parse' }>): Relation {
    const scope = makeScope(input.columns, 'parse')
    const src = compileExpr(op.source, scope, this.ctx)
    const srcType = src.type
    const newCols: { name: string; type: KType }[] = []
    let pattern = ''
    let anchored = true
    op.parts.forEach((p, i) => {
      if (p.kind === 'text') {
        if (i === 0) anchored = false
        pattern += op.mode === 'regex' ? p.text : escapeRegex(p.text)
      } else if (p.kind === 'star') {
        if (i === 0) anchored = false
        else pattern += '.*?'
      } else {
        const last = i === op.parts.length - 1
        pattern += last ? '(.*)' : op.mode === 'relaxed' ? '(.*?)' : '(.*?)'
        newCols.push({ name: p.name, type: p.type ? typeFromName(p.type, op.pos) : 'string' })
      }
    })
    const re = new RegExp((anchored ? '^' : '') + pattern, 's')
    const columns = [
      ...input.columns.filter((c) => !newCols.some((n) => n.name === c.name)),
      ...newCols,
    ]
    const env: Env = { rows: input.rows, index: 0 }
    const out = input.rows.map((row, i) => {
      env.index = i
      const text = toStringValue(src.eval(row, env), srcType)
      const m = re.exec(text)
      const r: KRow = { ...row }
      newCols.forEach((c, k) => {
        const v = m ? (m[k + 1] ?? null) : null
        r[c.name] = v === null ? (c.type === 'string' ? '' : null) : castTo(v, c.type)
      })
      return r
    })
    return rel(columns, out, input.serialized)
  }

  private search(input: Relation, op: Extract<Operator, { kind: 'search' }>): Relation {
    const text = evalConstant(op.text, this.ctx, 'search')
    const needle = toStringValue(text.value).toLowerCase()
    const strCols = input.columns
      .filter((c) => c.type === 'string' || c.type === 'dynamic')
      .map((c) => c.name)
    const out = input.rows.filter((row) =>
      strCols.some((n) => {
        const v = row[n]
        return v !== undefined && v !== null && toStringValue(v).toLowerCase().includes(needle)
      }),
    )
    return rel(input.columns, out)
  }
}

function expandValues(v: KValue): KValue[] {
  if (v === null || v === undefined) return [null]
  if (Array.isArray(v)) return v
  if (typeof v === 'object') return Object.entries(v).map(([k, val]) => ({ [k]: val }))
  return [v]
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function dotnetType(t: KType): string {
  switch (t) {
    case 'string':
      return 'System.String'
    case 'long':
      return 'System.Int64'
    case 'real':
      return 'System.Double'
    case 'bool':
      return 'System.Boolean'
    case 'datetime':
      return 'System.DateTime'
    case 'timespan':
      return 'System.TimeSpan'
    default:
      return 'System.Object'
  }
}

export function castTo(v: KValue, type: KType): KValue {
  if (isNull(v)) return type === 'string' ? '' : null
  switch (type) {
    case 'string':
      return toStringValue(v)
    case 'long': {
      const n = toNumber(v)
      return n === null ? null : Math.trunc(n)
    }
    case 'real':
      return toNumber(v)
    case 'bool':
      return toBool(v)
    case 'datetime':
      return typeof v === 'number' ? v : parseDatetimeValue(toStringValue(v))
    case 'timespan':
      return toNumber(v)
    case 'dynamic':
      return toDynamic(v)
    default:
      return v
  }
}

function parseDatetimeValue(s: string): number | null {
  const n = Date.parse(s)
  return Number.isNaN(n) ? null : n
}

/** Fresh row objects with every column present: '' for missing strings, null otherwise. */
function materialize(columns: Column[], rows: KRow[]): KRow[] {
  const names = columns.map((c) => c.name)
  const blanks = columns.map((c) => (c.type === 'string' ? '' : null))
  return rows.map((row) => {
    const r: KRow = {}
    for (let i = 0; i < names.length; i++) {
      const v = row[names[i]]
      r[names[i]] = v === undefined || v === null ? blanks[i] : v
    }
    return r
  })
}

/** Compile and run a query text against a table provider. */
export function execute(text: string, options: EngineOptions): QueryResult {
  const started = performance.now()
  const engine = new Engine(options)
  const query = parse(text, { tables: engine.knownTables })
  let result: Relation
  try {
    result = engine.run(query)
  } catch (e) {
    if (e instanceof KqlError) throw e
    throw new KqlError('runtime', 'RUN0001', `Query execution failed: ${(e as Error).message}`)
  }
  const max = options.maxRows ?? DEFAULT_MAX_ROWS
  const truncated = result.rows.length > max
  const rows = materialize(result.columns, truncated ? result.rows.slice(0, max) : result.rows)
  const warnings = [...engine.warnings]
  if (truncated)
    warnings.push(
      `Results truncated: the query returned ${result.rows.length.toLocaleString('en-US')} rows, showing the first ${max.toLocaleString('en-US')}. Add a where, summarize or take to narrow it.`,
    )
  engine.stats.elapsedMs = Math.round((performance.now() - started) * 10) / 10
  return {
    columns: result.columns,
    rows,
    truncated,
    totalRows: result.rows.length,
    render: engine.render,
    stats: engine.stats,
    warnings,
  }
}

export type { Scope }
