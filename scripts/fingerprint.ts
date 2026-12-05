// Hash of every generated row for a fixed seed: proves a speedup changes no data.
// Usage: npx tsx scripts/fingerprint.ts
import { createHash } from 'node:crypto'
import { Dataset } from '../src/engine/generator'

const shiftStart = Date.UTC(2026, 11, 10, 7, 0)
const ds = new Dataset({ seed: 'perf', shiftStart })
const t0 = performance.now()
ds.ensure(ds.shiftStart + 3_600_000)
const ms = Math.round(performance.now() - t0)
const h = createHash('sha256')
for (const name of Object.keys(ds.stats().rows).sort()) {
  const rows = ds.table(name).rows
  h.update(name)
  for (const r of rows) h.update(JSON.stringify(r))
}
console.log(`${ms} ms ${ds.stats().total} rows ${h.digest('hex').slice(0, 16)}`)
