// What every source gets for one hour bucket. Sources never touch the tables
// directly: they emit (table, true event time, row) and the dataset stamps
// TimeGenerated and _IngestionTime per source timing.
import type { Rng } from './rng'
import type { Row } from './types'
import type { World } from './world'

export interface HourCtx {
  rng: Rng
  world: World
  /** Start of the hour bucket, UTC ms. */
  hourStart: number
  hourEnd: number
  /** Volume multiplier for this hour: density times history thinning. */
  density: number
  /** Add a row that truly happened at `eventMs`. Returns the stamped row. */
  emit(table: string, eventMs: number, row: Row): Row
}

export interface Source {
  name: string
  run(ctx: HourCtx): void
}

/** Something the debrief can show: what a row group really was. */
export interface TruthLabel {
  id: string
  kind: 'decoy' | 'incident' | 'rule-noise'
  title: string
  explanation: string
  /** Where to look: table and a column=value pair that finds the rows. */
  pointers: { table: string; column: string; value: string | number }[]
  /** True event time of the first row, UTC ms. */
  at: number
}
