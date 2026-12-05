// Recursive-descent parser for the KQL subset. Produces the tree in ast.ts.
import type {
  Expr,
  NamedExpr,
  Operator,
  Pos,
  Query,
  SortKey,
  Source,
  Statement,
  TabularExpr,
} from './ast'
import { KqlError, semantic, syntaxError } from './errors'
import { tokenize, type Token } from './lexer'

const STRING_OPS = new Set([
  'contains',
  '!contains',
  'contains_cs',
  '!contains_cs',
  'has',
  '!has',
  'has_cs',
  '!has_cs',
  'hasprefix',
  '!hasprefix',
  'hasprefix_cs',
  'hassuffix',
  '!hassuffix',
  'hassuffix_cs',
  'startswith',
  '!startswith',
  'startswith_cs',
  '!startswith_cs',
  'endswith',
  '!endswith',
  'endswith_cs',
  '!endswith_cs',
  'has_any',
  'has_all',
])
const IN_OPS = new Set(['in', '!in', 'in~', '!in~'])
const JOIN_KINDS = new Set([
  'inner',
  'innerunique',
  'leftouter',
  'rightouter',
  'fullouter',
  'leftanti',
  'rightanti',
  'leftsemi',
  'rightsemi',
  'anti',
  'leftantisemi',
  'rightantisemi',
])
const UNSUPPORTED_OPERATORS: Record<string, string> = {
  'mv-apply': 'mv-apply is not in this subset; use mv-expand followed by summarize',
  'make-series':
    'make-series is not in this subset; use summarize count() by bin(TimeGenerated, 1h)',
  'top-nested': 'top-nested is not in this subset; use summarize then top',
  'top-hitters': 'top-hitters is not in this subset; use summarize count() by X then top',
  invoke: 'invoke is not in this subset',
  evaluate: 'evaluate plugins are not in this subset',
  externaldata: 'externaldata is not available offline',
  as: 'the as operator is not in this subset; use let',
  lookup: 'lookup is not in this subset; use join kind=leftouter',
  facet: 'facet is not in this subset',
  fork: 'fork is not in this subset',
  partition: 'partition is not in this subset',
  reduce: 'reduce is not in this subset',
  scan: 'scan is not in this subset',
  sample: 'sample is not in this subset; use take',
  'sample-distinct': 'sample-distinct is not in this subset',
}

export interface ParseOptions {
  /** Known table names, used to tell tabular from scalar let statements and subqueries. */
  tables: Set<string>
}

class Parser {
  private readonly toks: Token[]
  private i = 0
  private readonly tabularNames = new Set<string>()
  private readonly scalarNames = new Set<string>()

  private readonly src: string
  private readonly tables: Set<string>

  constructor(src: string, tables: Set<string>) {
    this.src = src
    this.tables = tables
    this.toks = tokenize(src)
  }

  // Token helpers.
  private peek(offset = 0): Token {
    return this.toks[Math.min(this.i + offset, this.toks.length - 1)]
  }
  private next(): Token {
    return this.toks[this.i++]
  }
  private at(kind: Token['kind'], text?: string): boolean {
    const t = this.peek()
    return t.kind === kind && (text === undefined || t.text === text)
  }
  private atIdent(text: string): boolean {
    const t = this.peek()
    return t.kind === 'ident' && t.text === text
  }
  private accept(kind: Token['kind'], text?: string): Token | null {
    return this.at(kind, text) ? this.next() : null
  }
  private acceptIdent(text: string): Token | null {
    return this.atIdent(text) ? this.next() : null
  }
  private expect(kind: Token['kind'], text?: string, expected?: string): Token {
    if (this.at(kind, text)) return this.next()
    const t = this.peek()
    throw syntaxError(t.text, t.line, t.column, expected ?? text ?? kind)
  }
  private expectIdent(expected?: string): Token {
    if (this.peek().kind === 'ident') return this.next()
    const t = this.peek()
    throw syntaxError(t.text, t.line, t.column, expected ?? 'a name')
  }
  private pos(t: Token = this.peek()): Pos {
    return { line: t.line, column: t.column }
  }
  private fail(expected?: string): never {
    const t = this.peek()
    throw syntaxError(t.text, t.line, t.column, expected)
  }

  parseQuery(): Query {
    const statements: Statement[] = []
    while (this.atIdent('let')) {
      statements.push(this.parseLet())
      this.expect('op', ';', "';' after let statement")
    }
    // Stray semicolons are tolerated.
    while (this.accept('op', ';')) {
      /* skip */
    }
    const body = this.parseTabular()
    while (this.accept('op', ';')) {
      /* skip */
    }
    if (!this.at('eof')) this.fail("'|' or end of query")
    return { statements, body }
  }

  private parseLet(): Statement {
    const letTok = this.next()
    const name = this.expectIdent('a name after let')
    this.expect('op', '=', "'='")
    if (this.looksTabular()) {
      const query = this.parseTabular()
      this.tabularNames.add(name.value as string)
      return { kind: 'let-tabular', name: name.value as string, query, pos: this.pos(letTok) }
    }
    const expr = this.parseExpr()
    this.scalarNames.add(name.value as string)
    return { kind: 'let-scalar', name: name.value as string, expr, pos: this.pos(letTok) }
  }

  private isTabularName(name: string): boolean {
    return this.tables.has(name) || this.tabularNames.has(name)
  }

  /** Does a tabular expression start here? */
  private looksTabular(): boolean {
    const t = this.peek()
    if (t.kind === 'ident') {
      if (['union', 'print', 'datatable', 'range', '_GetWatchlist'].includes(t.text)) return true
      if (this.isTabularName(t.text)) {
        const n = this.peek(1)
        return (
          n.kind === 'pipe' ||
          n.kind === 'eof' ||
          (n.kind === 'op' && (n.text === ';' || n.text === ')' || n.text === ','))
        )
      }
      return false
    }
    if (t.kind === 'op' && t.text === '(') {
      // ( Table | ... ) or ( union ... )
      const n = this.peek(1)
      return (
        n.kind === 'ident' &&
        (this.isTabularName(n.text) ||
          ['union', 'print', 'datatable', 'range', '_GetWatchlist'].includes(n.text))
      )
    }
    return false
  }

  parseTabular(): TabularExpr {
    const startTok = this.peek()
    const source = this.parseSource()
    const operators: Operator[] = []
    while (this.accept('pipe')) operators.push(this.parseOperator())
    const endTok = this.toks[this.i - 1]
    return { source, operators, text: this.src.slice(startTok.start, endTok.end) }
  }

  private parseSource(): Source {
    const t = this.peek()
    if (t.kind === 'op' && t.text === '(') {
      this.next()
      const query = this.parseTabular()
      this.expect('op', ')', "')'")
      return { kind: 'paren', query, pos: this.pos(t) }
    }
    if (t.kind !== 'ident') this.fail('a table name')
    if (t.text === 'union') {
      this.next()
      return { ...this.parseUnionBody(this.pos(t)), kind: 'union', pos: this.pos(t) }
    }
    if (t.text === 'print') {
      this.next()
      return { kind: 'print', columns: this.parseNamedExprList(), pos: this.pos(t) }
    }
    if (t.text === 'datatable') {
      this.next()
      this.expect('op', '(')
      const columns: { name: string; type: string }[] = []
      while (!this.at('op', ')')) {
        const name = this.expectIdent()
        this.expect('op', ':')
        const type = this.expectIdent('a type')
        columns.push({ name: name.value as string, type: type.text })
        if (!this.accept('op', ',')) break
      }
      this.expect('op', ')')
      this.expect('op', '[')
      const values: Expr[] = []
      while (!this.at('op', ']')) {
        values.push(this.parseExpr())
        if (!this.accept('op', ',')) break
      }
      this.expect('op', ']')
      return { kind: 'datatable', columns, values, pos: this.pos(t) }
    }
    if (t.text === 'range') {
      this.next()
      const name = this.expectIdent()
      this.expectKeyword('from')
      const from = this.parseExpr()
      this.expectKeyword('to')
      const to = this.parseExpr()
      this.expectKeyword('step')
      const step = this.parseExpr()
      return { kind: 'range', name: name.value as string, from, to, step, pos: this.pos(t) }
    }
    if (t.text === '_GetWatchlist') {
      this.next()
      this.expect('op', '(', "'('")
      const alias = this.expect('string', undefined, "a watchlist alias such as 'Admins'")
      this.expect('op', ')', "')'")
      return { kind: 'watchlist', alias: alias.value as string, pos: this.pos(t) }
    }
    if (t.text in UNSUPPORTED_OPERATORS || t.text === 'search' || t.text === 'find') {
      if (t.text === 'search') {
        this.next()
        const text = this.parseExpr()
        return {
          kind: 'union',
          sources: [...this.tables].map((name) => ({
            source: { kind: 'table', name, pos: this.pos(t) } as Source,
            operators: [{ kind: 'search', text, pos: this.pos(t) } as Operator],
            text: name,
          })),
          withSource: '$table',
          pos: this.pos(t),
        }
      }
      throw semantic(
        UNSUPPORTED_OPERATORS[t.text] ?? `${t.text} is not in this subset`,
        t.line,
        t.column,
      )
    }
    this.next()
    return { kind: 'table', name: t.value as string, pos: this.pos(t) }
  }

  private expectKeyword(word: string): Token {
    if (this.atIdent(word)) return this.next()
    this.fail(`'${word}'`)
  }

  private parseUnionBody(pos: Pos): { sources: TabularExpr[]; withSource: string | null } {
    let withSource: string | null = null
    // Parameters: kind=outer|inner, withsource=Name, isfuzzy=true
    while (
      this.peek().kind === 'ident' &&
      this.peek(1).kind === 'op' &&
      this.peek(1).text === '=' &&
      ['kind', 'withsource', 'isfuzzy', 'hint'].some((k) => this.peek().text.startsWith(k))
    ) {
      const key = this.next().text
      this.next()
      const val = this.next()
      if (key === 'withsource') withSource = (val.value as string) ?? val.text
    }
    const sources: TabularExpr[] = []
    do {
      if (this.at('op', '(')) {
        this.next()
        sources.push(this.parseTabular())
        this.expect('op', ')', "')'")
      } else if (this.at('op', '*')) {
        // union * : every table in the workspace
        this.next()
        for (const tname of this.tables)
          sources.push({ source: { kind: 'table', name: tname, pos }, operators: [], text: tname })
      } else {
        const name = this.expectIdent('a table name')
        // Wildcard union: union Device*
        if (this.at('op', '*')) {
          this.next()
          const prefix = name.value as string
          for (const tname of this.tables)
            if (tname.startsWith(prefix))
              sources.push({
                source: { kind: 'table', name: tname, pos },
                operators: [],
                text: tname,
              })
        } else {
          sources.push({
            source: { kind: 'table', name: name.value as string, pos: this.pos(name) },
            operators: [],
            text: name.text,
          })
        }
      }
    } while (this.accept('op', ','))
    return { sources, withSource }
  }

  private parseOperator(): Operator {
    const t = this.peek()
    if (t.kind !== 'ident') this.fail('an operator such as where, project or summarize')
    const pos = this.pos(t)
    const name = t.text
    if (name in UNSUPPORTED_OPERATORS) throw semantic(UNSUPPORTED_OPERATORS[name], t.line, t.column)
    this.next()
    switch (name) {
      case 'where':
      case 'filter':
        // where * has "x": every string column, the same as search
        if (
          this.at('op', '*') &&
          this.peek(1).kind === 'ident' &&
          ['has', 'contains'].includes(this.peek(1).text)
        ) {
          this.next()
          this.next()
          return { kind: 'search', text: this.parseExpr(), pos }
        }
        return { kind: 'where', expr: this.parseExpr(), pos }
      case 'project':
        return { kind: 'project', columns: this.parseNamedExprList(), pos }
      case 'project-away':
        return { kind: 'project-away', names: this.parseNameList(), pos }
      case 'project-keep':
        return { kind: 'project-keep', names: this.parseNameList(), pos }
      case 'project-reorder':
        return { kind: 'project-reorder', names: this.parseNameList(), pos }
      case 'project-rename': {
        const renames: { from: string; to: string }[] = []
        do {
          const to = this.expectIdent('a new column name')
          this.expect('op', '=', "'='")
          const from = this.expectIdent('an existing column name')
          renames.push({ from: from.value as string, to: to.value as string })
        } while (this.accept('op', ','))
        return { kind: 'project-rename', renames, pos }
      }
      case 'extend':
        return { kind: 'extend', columns: this.parseNamedExprList(), pos }
      case 'summarize':
        return this.parseSummarize(pos)
      case 'sort':
      case 'order': {
        this.expectKeyword('by')
        return { kind: 'sort', keys: this.parseSortKeys(), pos }
      }
      case 'take':
      case 'limit':
        return { kind: 'take', count: this.parseExpr(), pos }
      case 'top': {
        const count = this.parseExpr()
        this.expectKeyword('by')
        const keys = this.parseSortKeys()
        if (keys.length !== 1)
          throw semantic("'top' operator: expected exactly one sort key", pos.line, pos.column)
        return { kind: 'top', count, key: keys[0], pos }
      }
      case 'distinct': {
        if (this.accept('op', '*')) return { kind: 'distinct', columns: 'all', pos }
        const columns: Expr[] = []
        do columns.push(this.parseExpr())
        while (this.accept('op', ','))
        return { kind: 'distinct', columns, pos }
      }
      case 'count':
        return { kind: 'count', pos }
      case 'join':
        return this.parseJoin(pos)
      case 'union':
        return { ...this.parseUnionBody(pos), kind: 'union', pos }
      case 'serialize':
        return {
          kind: 'serialize',
          columns:
            this.at('pipe') || this.at('eof') || this.at('op', ')') || this.at('op', ';')
              ? []
              : this.parseNamedExprList(),
          pos,
        }
      case 'mv-expand':
        return this.parseMvExpand(pos)
      case 'parse':
      case 'parse-where':
        return this.parseParse(pos)
      case 'render': {
        const chart = this.expectIdent('a chart type').text
        // Swallow "with (...)" and anything else up to the next pipe.
        while (!this.at('pipe') && !this.at('eof') && !this.at('op', ')') && !this.at('op', ';'))
          this.next()
        return { kind: 'render', chart, pos }
      }
      case 'getschema':
        return { kind: 'getschema', pos }
      case 'search':
        return { kind: 'search', text: this.parseExpr(), pos }
      default:
        throw syntaxError(name, t.line, t.column, 'an operator such as where, project or summarize')
    }
  }

  private parseNameList(): string[] {
    const names: string[] = []
    do {
      // A name with wildcards glued to it: Device*, *Time*, *Id
      let t = this.next()
      if (t.kind !== 'ident' && !(t.kind === 'op' && t.text === '*'))
        throw syntaxError(t.text, t.line, t.column, 'a column name')
      let name = t.kind === 'ident' ? (t.value as string) : '*'
      for (;;) {
        const n = this.peek()
        if (n.start !== t.end) break
        if (n.kind === 'ident' || (n.kind === 'op' && n.text === '*')) {
          name += n.kind === 'ident' ? (n.value as string) : '*'
          t = this.next()
        } else break
      }
      names.push(name)
    } while (this.accept('op', ','))
    return names
  }

  private parseNamedExprList(): NamedExpr[] {
    const out: NamedExpr[] = []
    do out.push(this.parseNamedExpr())
    while (this.accept('op', ','))
    return out
  }

  private parseNamedExpr(): NamedExpr {
    const t = this.peek()
    if (t.kind === 'ident' && this.peek(1).kind === 'op' && this.peek(1).text === '=') {
      this.next()
      this.next()
      return { name: t.value as string, expr: this.parseExpr(), pos: this.pos(t) }
    }
    return { name: null, expr: this.parseExpr(), pos: this.pos(t) }
  }

  private parseSortKeys(): SortKey[] {
    const keys: SortKey[] = []
    do {
      const expr = this.parseExpr()
      let asc = false
      let nullsFirst: boolean | null = null
      if (this.acceptIdent('asc')) asc = true
      else if (this.acceptIdent('desc')) asc = false
      if (this.acceptIdent('nulls')) {
        if (this.acceptIdent('first')) nullsFirst = true
        else if (this.acceptIdent('last')) nullsFirst = false
        else this.fail("'first' or 'last'")
      }
      keys.push({ expr, asc, nullsFirst })
    } while (this.accept('op', ','))
    return keys
  }

  private parseSummarize(pos: Pos): Operator {
    // hint.* parameters are accepted and ignored.
    while (this.peek().kind === 'ident' && this.peek().text.startsWith('hint')) {
      this.next()
      if (this.accept('op', '.')) this.next()
      this.expect('op', '=')
      this.next()
    }
    // Aggregates are expressions: count(), Failures = countif(...), or max(X) - min(X).
    const aggregates: NamedExpr[] = this.atIdent('by') ? [] : this.parseNamedExprList()
    const by: NamedExpr[] = []
    if (this.acceptIdent('by')) {
      do by.push(this.parseNamedExpr())
      while (this.accept('op', ','))
    }
    return { kind: 'summarize', aggregates, by, pos }
  }

  private parseJoin(pos: Pos): Operator {
    let joinKind = 'innerunique'
    while (
      this.peek().kind === 'ident' &&
      this.peek(1).kind === 'op' &&
      this.peek(1).text === '=' &&
      (this.peek().text === 'kind' || this.peek().text.startsWith('hint'))
    ) {
      const key = this.next().text
      this.next()
      const val = this.next()
      if (key === 'kind') {
        if (!JOIN_KINDS.has(val.text))
          throw semantic(`'join' operator: unknown join kind '${val.text}'`, val.line, val.column)
        joinKind =
          val.text === 'anti' || val.text === 'leftantisemi'
            ? 'leftanti'
            : val.text === 'rightantisemi'
              ? 'rightanti'
              : val.text
      }
    }
    let right: TabularExpr
    if (this.accept('op', '(')) {
      right = this.parseTabular()
      this.expect('op', ')', "')'")
    } else {
      const name = this.expectIdent('a table or (query) on the right side of join')
      right = {
        source: { kind: 'table', name: name.value as string, pos: this.pos(name) },
        operators: [],
        text: name.text,
      }
    }
    this.expectKeyword('on')
    const on: { left: Expr; right: Expr }[] = []
    do {
      const e = this.parseExpr()
      if (e.kind === 'column')
        on.push({ left: e, right: { kind: 'column', name: e.name, pos: e.pos } })
      else if (
        e.kind === 'binary' &&
        e.op === '==' &&
        e.left.kind === 'qualified' &&
        e.right.kind === 'qualified' &&
        e.left.side !== e.right.side
      ) {
        on.push(
          e.left.side === 'left'
            ? { left: e.left, right: e.right }
            : { left: e.right, right: e.left },
        )
      } else
        throw semantic(
          "'join' operator: the 'on' clause needs a column name or $left.X == $right.Y",
          e.pos.line,
          e.pos.column,
        )
    } while (this.accept('op', ','))
    return { kind: 'join', joinKind, right, on, pos }
  }

  private parseMvExpand(pos: Pos): Operator {
    while (
      this.peek().kind === 'ident' &&
      this.peek(1).kind === 'op' &&
      this.peek(1).text === '=' &&
      ['bagexpansion', 'with_itemindex', 'kind'].includes(this.peek().text)
    ) {
      this.next()
      this.next()
      this.next()
    }
    const columns: { name: string | null; expr: Expr; toType: string | null }[] = []
    do {
      const ne = this.parseNamedExpr()
      let toType: string | null = null
      if (this.acceptIdent('to')) {
        this.expectKeyword('typeof')
        this.expect('op', '(')
        toType = this.expectIdent('a type').text
        this.expect('op', ')')
      }
      columns.push({ name: ne.name, expr: ne.expr, toType })
    } while (this.accept('op', ','))
    let limit: number | null = null
    if (this.acceptIdent('limit')) limit = Number(this.expect('number').value)
    return { kind: 'mv-expand', columns, limit, pos }
  }

  private parseParse(pos: Pos): Operator {
    let mode: 'simple' | 'regex' | 'relaxed' = 'simple'
    if (this.atIdent('kind')) {
      this.next()
      this.expect('op', '=')
      const m = this.expectIdent().text
      if (m !== 'simple' && m !== 'regex' && m !== 'relaxed')
        throw semantic(`'parse' operator: unknown kind '${m}'`, pos.line, pos.column)
      mode = m
      if (this.acceptIdent('flags')) {
        this.expect('op', '=')
        this.next()
      }
    }
    const source = this.parseExpr()
    this.expectKeyword('with')
    const parts: (
      | { kind: 'text'; text: string }
      | { kind: 'column'; name: string; type: string | null }
      | { kind: 'star' }
    )[] = []
    while (!this.at('pipe') && !this.at('eof') && !this.at('op', ')') && !this.at('op', ';')) {
      const t = this.next()
      if (t.kind === 'op' && t.text === '*') parts.push({ kind: 'star' })
      else if (t.kind === 'string') parts.push({ kind: 'text', text: t.value as string })
      else if (t.kind === 'ident') {
        let type: string | null = null
        if (this.accept('op', ':')) type = this.expectIdent('a type').text
        parts.push({ kind: 'column', name: t.value as string, type })
      } else throw syntaxError(t.text, t.line, t.column, "a string, a column name or '*'")
    }
    return { kind: 'parse', source, parts, mode, pos }
  }

  // Expressions.
  parseExpr(): Expr {
    return this.parseOr()
  }

  private parseOr(): Expr {
    let left = this.parseAnd()
    while (this.atIdent('or')) {
      const t = this.next()
      left = { kind: 'binary', op: 'or', left, right: this.parseAnd(), pos: this.pos(t) }
    }
    return left
  }

  private parseAnd(): Expr {
    let left = this.parseNot()
    while (this.atIdent('and')) {
      const t = this.next()
      left = { kind: 'binary', op: 'and', left, right: this.parseNot(), pos: this.pos(t) }
    }
    return left
  }

  private parseNot(): Expr {
    if (this.atIdent('not')) {
      const t = this.next()
      // not(expr) is the function form; bare "not expr" is also accepted.
      return { kind: 'unary', op: 'not', operand: this.parseNot(), pos: this.pos(t) }
    }
    return this.parseComparison()
  }

  private parseComparison(): Expr {
    const left = this.parseAdditive()
    const t = this.peek()
    if (t.kind === 'op' && ['==', '!=', '=~', '!~', '<', '>', '<=', '>='].includes(t.text)) {
      this.next()
      return { kind: 'binary', op: t.text, left, right: this.parseAdditive(), pos: this.pos(t) }
    }
    if (t.kind === 'ident') {
      if (STRING_OPS.has(t.text)) {
        this.next()
        if (t.text === 'has_any' || t.text === 'has_all') {
          const items = this.parseParenList()
          return { kind: 'call', name: t.text, args: [left, ...items], pos: this.pos(t) }
        }
        return { kind: 'binary', op: t.text, left, right: this.parseAdditive(), pos: this.pos(t) }
      }
      if (IN_OPS.has(t.text)) {
        this.next()
        this.expect('op', '(', "'(' after in")
        if (this.looksTabular()) {
          const sub = this.parseTabular()
          this.expect('op', ')', "')'")
          return {
            kind: 'in',
            op: t.text as 'in',
            left,
            items: null,
            subquery: sub,
            pos: this.pos(t),
          }
        }
        const items: Expr[] = []
        if (!this.at('op', ')')) {
          do items.push(this.parseExpr())
          while (this.accept('op', ','))
        }
        this.expect('op', ')', "')'")
        return { kind: 'in', op: t.text as 'in', left, items, subquery: null, pos: this.pos(t) }
      }
      if (t.text === 'between' || t.text === '!between') {
        this.next()
        this.expect('op', '(', "'(' after between")
        const low = this.parseAdditive()
        this.expect('op', '..', "'..'")
        const high = this.parseAdditive()
        this.expect('op', ')', "')'")
        return {
          kind: 'between',
          negate: t.text === '!between',
          value: left,
          low,
          high,
          pos: this.pos(t),
        }
      }
      if (t.text === 'matches' && this.peek(1).kind === 'ident' && this.peek(1).text === 'regex') {
        this.next()
        this.next()
        return {
          kind: 'binary',
          op: 'matches regex',
          left,
          right: this.parseAdditive(),
          pos: this.pos(t),
        }
      }
    }
    return left
  }

  private parseParenList(): Expr[] {
    this.expect('op', '(', "'('")
    const items: Expr[] = []
    if (!this.at('op', ')')) {
      do items.push(this.parseExpr())
      while (this.accept('op', ','))
    }
    this.expect('op', ')', "')'")
    return items
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative()
    for (;;) {
      const t = this.peek()
      if (t.kind === 'op' && (t.text === '+' || t.text === '-')) {
        this.next()
        left = {
          kind: 'binary',
          op: t.text,
          left,
          right: this.parseMultiplicative(),
          pos: this.pos(t),
        }
      } else return left
    }
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary()
    for (;;) {
      const t = this.peek()
      if (t.kind === 'op' && (t.text === '*' || t.text === '/' || t.text === '%')) {
        this.next()
        left = { kind: 'binary', op: t.text, left, right: this.parseUnary(), pos: this.pos(t) }
      } else return left
    }
  }

  private parseUnary(): Expr {
    const t = this.peek()
    if (t.kind === 'op' && t.text === '-') {
      this.next()
      const operand = this.parseUnary()
      if (
        operand.kind === 'literal' &&
        (operand.type === 'long' || operand.type === 'real' || operand.type === 'timespan')
      ) {
        return { ...operand, value: -(operand.value as number) }
      }
      return { kind: 'unary', op: '-', operand, pos: this.pos(t) }
    }
    if (t.kind === 'op' && t.text === '+') {
      this.next()
      return this.parseUnary()
    }
    return this.parsePostfix()
  }

  private parsePostfix(): Expr {
    let e = this.parsePrimary()
    for (;;) {
      const t = this.peek()
      if (t.kind === 'op' && t.text === '.' && this.peek(1).kind === 'ident') {
        this.next()
        const name = this.next()
        e = { kind: 'member', target: e, name: name.value as string, pos: this.pos(name) }
      } else if (t.kind === 'op' && t.text === '[' && t.start === this.toks[this.i - 1].end) {
        this.next()
        const index = this.parseExpr()
        this.expect('op', ']', "']'")
        e = { kind: 'index', target: e, index, pos: this.pos(t) }
      } else return e
    }
  }

  /** Raw text between the parenthesis after a call like datetime( and its closing parenthesis. */
  private rawArgument(): string {
    this.expect('op', '(', "'('")
    const raw = this.expect('raw', undefined, 'a literal')
    this.expect('op', ')', "')'")
    return raw.value as string
  }

  private parsePrimary(): Expr {
    const t = this.peek()
    const pos = this.pos(t)
    if (t.kind === 'number') {
      this.next()
      return { kind: 'literal', type: t.real ? 'real' : 'long', value: t.value, pos }
    }
    if (t.kind === 'string') {
      this.next()
      return { kind: 'literal', type: 'string', value: t.value, pos }
    }
    if (t.kind === 'timespan') {
      this.next()
      return { kind: 'literal', type: 'timespan', value: t.value, pos }
    }
    if (t.kind === 'op' && t.text === '(') {
      this.next()
      const e = this.parseExpr()
      this.expect('op', ')', "')'")
      return e
    }
    if (t.kind === 'op' && t.text === '*') {
      this.next()
      return { kind: 'star', pos }
    }
    if (t.kind !== 'ident') this.fail('an expression')
    const name = t.text
    if (name === 'true' || name === 'false') {
      this.next()
      return { kind: 'literal', type: 'bool', value: name === 'true', pos }
    }
    if (name === '$left' || name === '$right') {
      this.next()
      this.expect('op', '.', "'.'")
      const col = this.expectIdent('a column name')
      return {
        kind: 'qualified',
        side: name === '$left' ? 'left' : 'right',
        name: col.value as string,
        pos,
      }
    }
    // Typed literals with raw arguments.
    if (this.peek(1).kind === 'op' && this.peek(1).text === '(') {
      if (name === 'datetime' || name === 'date') {
        this.next()
        const raw = this.rawArgument()
        const text = raw.replace(/^["']|["']$/g, '')
        if (text === 'null') return { kind: 'literal', type: 'datetime', value: null, pos }
        const ms = parseDatetime(text)
        if (ms === null)
          throw semantic(`datetime literal '${raw}' is not a valid date`, t.line, t.column)
        return { kind: 'literal', type: 'datetime', value: ms, pos }
      }
      if (name === 'timespan' || name === 'time') {
        this.next()
        const raw = this.rawArgument().replace(/^["']|["']$/g, '')
        if (raw === 'null') return { kind: 'literal', type: 'timespan', value: null, pos }
        const ms = parseTimespan(raw)
        if (ms === null) throw semantic(`timespan literal '${raw}' is not valid`, t.line, t.column)
        return { kind: 'literal', type: 'timespan', value: ms, pos }
      }
      if (name === 'dynamic') {
        this.next()
        const raw = this.rawArgument()
        try {
          return { kind: 'literal', type: 'dynamic', value: parseDynamicLiteral(raw), pos }
        } catch (e) {
          throw semantic(`dynamic literal is not valid: ${(e as Error).message}`, t.line, t.column)
        }
      }
      if (
        name === 'long' ||
        name === 'int' ||
        name === 'real' ||
        name === 'double' ||
        name === 'bool' ||
        name === 'string' ||
        name === 'guid' ||
        name === 'decimal'
      ) {
        this.next()
        const raw = this.rawArgument()
        if (raw === 'null')
          return {
            kind: 'literal',
            type:
              name === 'real' || name === 'double' || name === 'decimal'
                ? 'real'
                : name === 'bool'
                  ? 'bool'
                  : name === 'string' || name === 'guid'
                    ? 'string'
                    : 'long',
            value: null,
            pos,
          }
        if (name === 'bool') return { kind: 'literal', type: 'bool', value: raw === 'true', pos }
        if (name === 'string' || name === 'guid')
          return { kind: 'literal', type: 'string', value: raw.replace(/^["']|["']$/g, ''), pos }
        const num = Number(raw)
        if (Number.isNaN(num))
          throw semantic(`${name} literal '${raw}' is not a number`, t.line, t.column)
        return {
          kind: 'literal',
          type: name === 'real' || name === 'double' || name === 'decimal' ? 'real' : 'long',
          value: name === 'long' || name === 'int' ? Math.trunc(num) : num,
          pos,
        }
      }
      // toscalar(tabular)
      if (name === 'toscalar') {
        this.next()
        this.expect('op', '(')
        if (!this.looksTabular()) {
          const e = this.parseExpr()
          this.expect('op', ')')
          return e
        }
        const sub = this.parseTabular()
        this.expect('op', ')', "')'")
        return { kind: 'toscalar', query: sub, pos }
      }
      // Ordinary call.
      this.next()
      this.next()
      const args: Expr[] = []
      if (!this.at('op', ')')) {
        do args.push(this.parseExpr())
        while (this.accept('op', ','))
      }
      this.expect('op', ')', "')'")
      return { kind: 'call', name, args, pos }
    }
    this.next()
    return { kind: 'column', name: t.value as string, pos }
  }
}

/** ISO-ish datetime text to UTC ms; null when it does not parse. */
export function parseDatetime(text: string): number | null {
  const s = text.trim()
  if (!s) return null
  // 2026-12-08, 2026-12-08 10:00, 2026-12-08T10:00:00Z, 2026-12-08T10:00:00.123+01:00, 12/08/2026
  let m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      s,
    )
  if (m) {
    if (
      +m[2] < 1 ||
      +m[2] > 12 ||
      +m[3] < 1 ||
      +m[3] > 31 ||
      +(m[4] ?? 0) > 23 ||
      +(m[5] ?? 0) > 59 ||
      +(m[6] ?? 0) > 59
    )
      return null
    const ms = Date.UTC(
      +m[1],
      +m[2] - 1,
      +m[3],
      +(m[4] ?? 0),
      +(m[5] ?? 0),
      +(m[6] ?? 0),
      m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0,
    )
    if (m[8] && m[8].toUpperCase() !== 'Z') {
      const sign = m[8][0] === '-' ? -1 : 1
      const hh = Number(m[8].slice(1, 3))
      const mm = Number(m[8].slice(-2))
      return ms - sign * (hh * 60 + mm) * 60_000
    }
    return ms
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31)
    return Date.UTC(+m[3], +m[1] - 1, +m[2], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  const parsed = Date.parse(s)
  return Number.isNaN(parsed) ? null : parsed
}

/** Timespan text to ms: 1h, 30m, 1.5d, 01:30:00, 1.02:03:04.500 */
export function parseTimespan(text: string): number | null {
  const s = text.trim()
  let m =
    /^(-?)(\d+(?:\.\d+)?)\s*(d|day|days|h|hr|hrs|hour|hours|m|min|minute|minutes|s|sec|second|seconds|ms|millisecond|milliseconds|tick|ticks)$/i.exec(
      s,
    )
  if (m) {
    const unit = m[3].toLowerCase()
    const mult = unit.startsWith('d')
      ? 86_400_000
      : unit.startsWith('h')
        ? 3_600_000
        : unit === 'ms' || unit.startsWith('milli')
          ? 1
          : unit.startsWith('m')
            ? 60_000
            : unit.startsWith('s')
              ? 1000
              : 0.0001
    return (m[1] ? -1 : 1) * Number(m[2]) * mult
  }
  m = /^(-?)(?:(\d+)\.)?(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?$/.exec(s)
  if (m) {
    const days = Number(m[2] ?? 0)
    const ms =
      ((days * 24 + Number(m[3])) * 60 + Number(m[4])) * 60_000 +
      Number(m[5] ?? 0) * 1000 +
      (m[6] ? Math.round(Number(`0.${m[6]}`) * 1000) : 0)
    return (m[1] ? -1 : 1) * ms
  }
  return null
}

/** JSON with single quotes allowed: the dynamic literal syntax. */
export function parseDynamicLiteral(text: string): unknown {
  let i = 0
  const s = text
  const ws = () => {
    while (i < s.length && /\s/.test(s[i])) i++
  }
  const fail = (what: string): never => {
    throw new Error(`${what} at position ${i + 1}`)
  }
  const str = (): string => {
    const q = s[i++]
    let out = ''
    while (i < s.length && s[i] !== q) {
      if (s[i] === '\\') {
        const e = s[i + 1]
        const map: Record<string, string> = {
          n: '\n',
          t: '\t',
          r: '\r',
          '\\': '\\',
          '"': '"',
          "'": "'",
          '/': '/',
        }
        if (e === 'u') {
          out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16))
          i += 6
          continue
        }
        out += map[e] ?? e
        i += 2
        continue
      }
      out += s[i++]
    }
    if (s[i] !== q) fail('unterminated string')
    i++
    return out
  }
  const value = (): unknown => {
    ws()
    const c = s[i]
    if (c === '{') {
      i++
      const obj: Record<string, unknown> = {}
      ws()
      if (s[i] === '}') {
        i++
        return obj
      }
      for (;;) {
        ws()
        if (s[i] !== '"' && s[i] !== "'") fail('expected a key')
        const k = str()
        ws()
        if (s[i] !== ':') fail("expected ':'")
        i++
        obj[k] = value()
        ws()
        if (s[i] === ',') {
          i++
          continue
        }
        if (s[i] === '}') {
          i++
          return obj
        }
        fail("expected ',' or '}'")
      }
    }
    if (c === '[') {
      i++
      const arr: unknown[] = []
      ws()
      if (s[i] === ']') {
        i++
        return arr
      }
      for (;;) {
        arr.push(value())
        ws()
        if (s[i] === ',') {
          i++
          continue
        }
        if (s[i] === ']') {
          i++
          return arr
        }
        fail("expected ',' or ']'")
      }
    }
    if (c === '"' || c === "'") return str()
    const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i))
    if (m) {
      i += m[0].length
      return Number(m[0])
    }
    if (s.startsWith('true', i)) {
      i += 4
      return true
    }
    if (s.startsWith('false', i)) {
      i += 5
      return false
    }
    if (s.startsWith('null', i)) {
      i += 4
      return null
    }
    const dt = /^datetime\(([^)]*)\)/.exec(s.slice(i))
    if (dt) {
      i += dt[0].length
      return parseDatetime(dt[1].replace(/^["']|["']$/g, ''))
    }
    return fail('unexpected character')
  }
  const v = value()
  ws()
  if (i < s.length) fail('unexpected trailing text')
  return v
}

export function parse(src: string, options: ParseOptions): Query {
  try {
    return new Parser(src, options.tables).parseQuery()
  } catch (e) {
    if (e instanceof KqlError) throw e
    throw new KqlError('syntax', 'SYN0001', `Query could not be parsed: ${(e as Error).message}`)
  }
}
