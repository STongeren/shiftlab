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
  /** rows[0..sortedLength) are in time order; anything after was pushed since. */
  private sortedLength = 0
  private valueIndex = new Map<string, Map<Value, number[]>>()

  constructor(schema: TableSchema) {
    this.name = schema.name
    this.schema = schema
  }

  push(row: Row): void {
    this.rows.push(row)
    this.valueIndex.clear()
  }

  pushAll(rows: Row[]): void {
    for (const r of rows) this.push(r)
  }

  /** Take out the rows that match; the rest keeps its order, so the sorted part stays sorted. */
  remove(match: (r: Row) => boolean): Row[] {
    const gone: Row[] = []
    const keep: Row[] = []
    let goneSorted = 0
    this.rows.forEach((r, i) => {
      if (!match(r)) return void keep.push(r)
      gone.push(r)
      if (i < this.sortedLength) goneSorted++
    })
    if (!gone.length) return gone
    this.rows = keep
    this.sortedLength -= goneSorted
    this.valueIndex.clear()
    return gone
  }

  /**
   * Bring the rows in time order, stable on insertion order for equal times.
   * The generator appends an hour at a time, so only the new tail is sorted and
   * merged into the sorted part from the first row it overlaps; re-sorting the
   * whole table every hour made loading quadratic.
   */
  sort(): void {
    const n = this.rows.length
    if (this.sortedLength === n) return
    const time = (r: Row) => r[TIME_COLUMN] as number
    const tail = this.rows.slice(this.sortedLength).sort((a, b) => time(a) - time(b))
    // first row of the sorted part that must come after the tail's first row
    let lo = 0
    let hi = this.sortedLength
    const first = time(tail[0])
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (time(this.rows[mid]) <= first) lo = mid + 1
      else hi = mid
    }
    const head = this.rows.slice(lo, this.sortedLength)
    let i = 0
    let j = 0
    let k = lo
    while (i < head.length && j < tail.length)
      this.rows[k++] = time(head[i]) <= time(tail[j]) ? head[i++] : tail[j++]
    while (i < head.length) this.rows[k++] = head[i++]
    while (j < tail.length) this.rows[k++] = tail[j++]
    this.sortedLength = n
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
