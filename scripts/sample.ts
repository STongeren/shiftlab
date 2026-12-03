// Generate one shift and write a random sample of every table to tmp/samples,
// plus counts and timings. Usage: npm run sample [-- seed density]
import { mkdirSync, writeFileSync } from 'node:fs'
import { Dataset, Rng } from '../src/engine/generator'
import { HOUR, iso } from '../src/engine/generator/time'

const seed = process.argv[2] ?? 'sample'
const density = Number(process.argv[3] ?? '1')
const shiftStart = Date.UTC(2026, 11, 8, 6, 0, 0) // Tuesday 07:00 Amsterdam

const t0 = performance.now()
const ds = new Dataset({ seed, shiftStart, density })
const tBuild = performance.now()
ds.ensure(ds.shiftStart + HOUR)
const tFirstHour = performance.now()
ds.ensureAll()
const tAll = performance.now()

const stats = ds.stats()
const lines: string[] = []
lines.push(
  `seed=${seed} density=${density} shift ${iso(ds.shiftStart)} - ${iso(ds.shiftEnd)} range ${iso(ds.rangeStart)} - ${iso(ds.rangeEnd)}`,
)
lines.push(
  `world+decoys ${(tBuild - t0).toFixed(0)} ms, up to first shift hour ${(tFirstHour - tBuild).toFixed(0)} ms, rest ${(tAll - tFirstHour).toFixed(0)} ms, hours ${stats.hoursGenerated}`,
)
lines.push(`total rows ${stats.total}`)
for (const [name, n] of Object.entries(stats.rows).sort((a, b) => b[1] - a[1])) {
  const shiftRows = ds.table(name).window(ds.shiftStart, ds.shiftEnd).length
  lines.push(
    `${name.padEnd(22)} ${String(n).padStart(8)} total ${String(shiftRows).padStart(7)} in shift`,
  )
}
lines.push(`truth labels ${stats.truth}`)
for (const t of ds.truth) lines.push(`  [${t.kind}] ${iso(t.at)} ${t.title}`)
console.log(lines.join('\n'))

mkdirSync('tmp/samples', { recursive: true })
const rng = new Rng(`${seed}:sample`)
for (const [name, table] of ds.tables) {
  const rows = table.rows
  const picked = rng
    .shuffle(rows.map((_, i) => i))
    .slice(0, 100)
    .sort((a, b) => a - b)
    .map((i) => rows[i])
  const text = picked
    .map((r) =>
      JSON.stringify({
        ...r,
        TimeGenerated: iso(r.TimeGenerated as number),
        _IngestionTime: iso(r._IngestionTime as number),
      }),
    )
    .join('\n')
  writeFileSync(`tmp/samples/${name}.jsonl`, text)
}
writeFileSync('tmp/samples/_stats.txt', lines.join('\n'))
