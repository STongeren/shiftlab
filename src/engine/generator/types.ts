// Tables, rows and schemas. Column names follow Microsoft Sentinel literally.
// Datetime values are stored as epoch milliseconds (UTC); the schema says which
// columns are datetime so the KQL layer and the UI can format them.

export type Scalar = string | number | boolean | null
export type Dyn = { [key: string]: Value } | Value[]
export type Value = Scalar | Dyn
export type Row = Record<string, Value>

export type ColumnType =
  'datetime' | 'string' | 'int' | 'long' | 'real' | 'bool' | 'dynamic' | 'timespan'

export interface TableSchema {
  name: string
  columns: Record<string, ColumnType>
}

/** Every row carries these, whatever the table. */
export const TIME_COLUMN = 'TimeGenerated'
export const INGESTION_COLUMN = '_IngestionTime'

export class Table {
  readonly name: string
  readonly schema: TableSchema
  rows: Row[] = []
  private sorted = true
  private valueIndex = new Map<string, Map<Value, number[]>>()

  constructor(schema: TableSchema) {
    this.name = schema.name
    this.schema = schema
  }

  push(row: Row): void {
    const last = this.rows[this.rows.length - 1]
    if (last && (last[TIME_COLUMN] as number) > (row[TIME_COLUMN] as number)) this.sorted = false
    this.rows.push(row)
    this.valueIndex.clear()
  }

  pushAll(rows: Row[]): void {
    for (const r of rows) this.push(r)
  }

  /** Sort by TimeGenerated once; cheap to call repeatedly. */
  sort(): void {
    if (this.sorted) return
    this.rows.sort((a, b) => (a[TIME_COLUMN] as number) - (b[TIME_COLUMN] as number))
    this.sorted = true
    this.valueIndex.clear()
  }

  /** Index of the first row with TimeGenerated >= t (binary search on the sorted rows). */
  lowerBound(t: number): number {
    this.sort()
    let lo = 0
    let hi = this.rows.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((this.rows[mid][TIME_COLUMN] as number) < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** Rows in [from, to), visible at simulation time `now` (ingestion time has passed). */
  window(from: number, to: number, now = Infinity): Row[] {
    this.sort()
    const start = this.lowerBound(from)
    const out: Row[] = []
    for (let i = start; i < this.rows.length; i++) {
      const r = this.rows[i]
      const t = r[TIME_COLUMN] as number
      if (t >= to) break
      if ((r[INGESTION_COLUMN] as number) <= now) out.push(r)
    }
    return out
  }

  /** Rows where column equals value, built lazily, stays valid until the next push. */
  where(column: string, value: Value): Row[] {
    this.sort()
    let idx = this.valueIndex.get(column)
    if (!idx) {
      idx = new Map()
      this.rows.forEach((r, i) => {
        const v = r[column] ?? null
        const key = typeof v === 'object' && v !== null ? JSON.stringify(v) : (v as Value)
        let list = idx!.get(key)
        if (!list) idx!.set(key, (list = []))
        list.push(i)
      })
      this.valueIndex.set(column, idx)
    }
    const hits = idx.get(value) ?? []
    return hits.map((i) => this.rows[i])
  }

  get length(): number {
    return this.rows.length
  }
}
