// How long a union over every table takes on a full load (block H: under 3 s).
// Usage: npx tsx scripts/union-timing.ts
import { Dataset } from '../src/engine/generator'
import { runQuery } from '../src/engine/kql'

const shiftStart = Date.UTC(2026, 11, 10, 7, 0)
const ds = new Dataset({ seed: 'perf', shiftStart })
const now = shiftStart + 3_600_000
ds.ensure(now)
const queries: Record<string, string> = {
  'union * per table per hour, 24h': `union withsource=Tbl *\n| where TimeGenerated > ago(24h)\n| summarize Rows = count() by Tbl, bin(TimeGenerated, 1h)`,
  'union * per table, 7d': `union withsource=Tbl *\n| where TimeGenerated > ago(7d)\n| summarize Rows = count() by Tbl`,
  'union * where * has an IP, 4h': `union withsource=Tbl *\n| where TimeGenerated > ago(4h)\n| where * has "198.51.100.10"\n| summarize count() by Tbl`,
  'search an IP, all time': `search "198.51.100.10"\n| summarize count() by $table`,
}
for (let round = 0; round < 2; round++)
  for (const [name, q] of Object.entries(queries)) {
    const t = performance.now()
    const r = runQuery(q, { dataset: ds, now })
    console.log(
      `${String(Math.round(performance.now() - t)).padStart(6)} ms  ${r.rows.length} rows  ${name}`,
    )
  }
