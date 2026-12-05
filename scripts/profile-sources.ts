// Rows and milliseconds per source for a full load at density 1: where generation time goes.
// Usage: npx tsx scripts/profile-sources.ts
import { DEFAULT_SOURCES, Dataset, type Source } from '../src/engine/generator'

const shiftStart = Date.UTC(2026, 11, 10, 7, 0)
const timing = new Map<string, number>()
const wrapped: Source[] = DEFAULT_SOURCES.map((src) => ({
  name: src.name,
  run(ctx) {
    const t = performance.now()
    src.run(ctx)
    timing.set(src.name, (timing.get(src.name) ?? 0) + performance.now() - t)
  },
}))
const ds = new Dataset({ seed: 'perf', shiftStart, sources: wrapped })
const t0 = performance.now()
ds.ensure(ds.shiftStart + 3_600_000)
const total = performance.now() - t0
const rows = ds.stats().rows
console.log(`total ${Math.round(total)} ms, ${ds.stats().total} rows`)
for (const [name, ms] of [...timing].sort((a, b) => b[1] - a[1]))
  console.log(`${name.padEnd(12)} ${String(Math.round(ms)).padStart(6)} ms`)
console.log(
  Object.entries(rows)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t} ${n}`)
    .join('\n'),
)
