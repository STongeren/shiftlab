// KQL subset: parse and run queries against a Dataset.
import type { Dataset } from '../generator/dataset'
import { SCHEMA_BY_NAME } from '../generator/schemas'
import {
  type EngineOptions,
  type QueryResult,
  type TableProvider,
  DEFAULT_MAX_ROWS,
  execute,
} from './engine'
import type { Column, KRow, KType } from './values'

export { KqlError } from './errors'
export type { KqlErrorKind } from './errors'
export { parse, parseDatetime, parseTimespan, parseDynamicLiteral } from './parser'
export { tokenize } from './lexer'
export type { Token, TokenKind } from './lexer'
export type { Query, TabularExpr, Operator, Expr, Source, Statement } from './ast'
export { formatDatetime, formatTimespan, toStringValue } from './values'
export type { Column, KRow, KType, KValue, Relation } from './values'
export { FUNCTIONS } from './functions'
export { AGGREGATES } from './aggregates'
export { execute, DEFAULT_MAX_ROWS, Engine } from './engine'
export type { QueryResult, QueryStats, RenderSpec, TableProvider, EngineOptions } from './engine'

export interface RunOptions {
  dataset: Dataset
  /** Simulation time, UTC ms. Rows ingested after this instant are invisible; now() returns it. */
  now?: number
  /** Time picker of the portal: only rows with TimeGenerated in [from, to] are read. */
  timeRange?: { from: number; to: number }
  maxRows?: number
}

function kqlType(t: string): KType {
  return t === 'int' ? 'long' : (t as KType)
}

/** A table provider over a Dataset: schema columns, time range and ingestion visibility. */
export function datasetTables(
  dataset: Dataset,
  now: number,
  timeRange?: { from: number; to: number },
): TableProvider {
  const from = timeRange?.from ?? dataset.rangeStart
  const to = Math.min(timeRange?.to ?? now, now)
  return {
    names: () => Object.keys(SCHEMA_BY_NAME),
    columns: (name) => {
      const schema = SCHEMA_BY_NAME[name]
      if (!schema) return null
      return Object.entries(schema.columns).map(([n, t]) => ({ name: n, type: kqlType(t) }))
    },
    rows: (name) => dataset.rows(name, from, to + 1, now) as KRow[],
    allRows: (name) => dataset.rows(name, dataset.rangeStart, now + 1, now) as KRow[],
  }
}

/** Run a query the way the portal would: sim time, time picker, ingestion visibility, 30,000-row cap. */
export function runQuery(text: string, options: RunOptions): QueryResult {
  const now = options.now ?? options.dataset.rangeEnd
  const engineOptions: EngineOptions = {
    now,
    maxRows: options.maxRows ?? DEFAULT_MAX_ROWS,
    tables: datasetTables(options.dataset, now, options.timeRange),
  }
  return execute(text, engineOptions)
}

/** A provider over in-memory relations, for tests and fixtures. */
export function memoryTables(
  tables: Record<string, { columns: Column[]; rows: KRow[] }>,
): TableProvider {
  return {
    names: () => Object.keys(tables),
    columns: (name) => tables[name]?.columns ?? null,
    rows: (name) => tables[name]?.rows ?? [],
  }
}
