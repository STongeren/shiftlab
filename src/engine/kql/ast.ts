// Syntax tree of the KQL subset.
export interface Pos {
  line: number
  column: number
}

export type Expr =
  | {
      kind: 'literal'
      type: 'string' | 'long' | 'real' | 'bool' | 'timespan' | 'datetime' | 'dynamic' | 'null'
      value: unknown
      pos: Pos
    }
  | { kind: 'column'; name: string; pos: Pos }
  | { kind: 'star'; pos: Pos }
  | { kind: 'binary'; op: string; left: Expr; right: Expr; pos: Pos }
  | { kind: 'unary'; op: '-' | 'not'; operand: Expr; pos: Pos }
  | { kind: 'call'; name: string; args: Expr[]; pos: Pos }
  | {
      kind: 'in'
      op: 'in' | '!in' | 'in~' | '!in~'
      left: Expr
      items: Expr[] | null
      subquery: TabularExpr | null
      pos: Pos
    }
  | { kind: 'between'; negate: boolean; value: Expr; low: Expr; high: Expr; pos: Pos }
  | { kind: 'member'; target: Expr; name: string; pos: Pos }
  | { kind: 'index'; target: Expr; index: Expr; pos: Pos }
  | { kind: 'qualified'; side: 'left' | 'right'; name: string; pos: Pos }
  | { kind: 'toscalar'; query: TabularExpr; pos: Pos }

export interface NamedExpr {
  name: string | null
  expr: Expr
  pos: Pos
}

export interface SortKey {
  expr: Expr
  asc: boolean
  nullsFirst: boolean | null
}

export type Operator =
  | { kind: 'where'; expr: Expr; pos: Pos }
  | { kind: 'project'; columns: NamedExpr[]; pos: Pos }
  | { kind: 'project-away'; names: string[]; pos: Pos }
  | { kind: 'project-keep'; names: string[]; pos: Pos }
  | { kind: 'project-rename'; renames: { from: string; to: string }[]; pos: Pos }
  | { kind: 'project-reorder'; names: string[]; pos: Pos }
  | { kind: 'extend'; columns: NamedExpr[]; pos: Pos }
  | { kind: 'summarize'; aggregates: NamedExpr[]; by: NamedExpr[]; pos: Pos }
  | { kind: 'sort'; keys: SortKey[]; pos: Pos }
  | { kind: 'take'; count: Expr; pos: Pos }
  | { kind: 'top'; count: Expr; key: SortKey; pos: Pos }
  | { kind: 'distinct'; columns: Expr[] | 'all'; pos: Pos }
  | { kind: 'count'; pos: Pos }
  | {
      kind: 'join'
      joinKind: string
      right: TabularExpr
      on: { left: Expr; right: Expr }[]
      pos: Pos
    }
  | { kind: 'union'; sources: TabularExpr[]; withSource: string | null; pos: Pos }
  | { kind: 'serialize'; columns: NamedExpr[]; pos: Pos }
  | {
      kind: 'mv-expand'
      columns: { name: string | null; expr: Expr; toType: string | null }[]
      limit: number | null
      pos: Pos
    }
  | {
      kind: 'parse'
      source: Expr
      parts: (
        | { kind: 'text'; text: string }
        | { kind: 'column'; name: string; type: string | null }
        | { kind: 'star' }
      )[]
      mode: 'simple' | 'regex' | 'relaxed'
      pos: Pos
    }
  | { kind: 'render'; chart: string; pos: Pos }
  | { kind: 'getschema'; pos: Pos }
  | { kind: 'search'; text: Expr; pos: Pos }

export type Source =
  | { kind: 'table'; name: string; pos: Pos }
  | { kind: 'paren'; query: TabularExpr; pos: Pos }
  | { kind: 'union'; sources: TabularExpr[]; withSource: string | null; pos: Pos }
  | { kind: 'print'; columns: NamedExpr[]; pos: Pos }
  | { kind: 'datatable'; columns: { name: string; type: string }[]; values: Expr[]; pos: Pos }
  | { kind: 'range'; name: string; from: Expr; to: Expr; step: Expr; pos: Pos }
  | { kind: 'watchlist'; alias: string; pos: Pos }

export interface TabularExpr {
  source: Source
  operators: Operator[]
  /** Original text, for error messages and the debrief. */
  text: string
}

export type Statement =
  | { kind: 'let-scalar'; name: string; expr: Expr; pos: Pos }
  | { kind: 'let-tabular'; name: string; query: TabularExpr; pos: Pos }

export interface Query {
  statements: Statement[]
  body: TabularExpr
}
