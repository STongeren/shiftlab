// The queries an L1 or L2 types most often in Sentinel (src/workplace/kqlCheatsheet.ts), run against a
// generated shift. Prints the first rows of each, so a reviewer can judge the
// engine and the data at once. Usage: npm run kql
import { Dataset } from '../src/engine/generator'
import { KQL_CHEATSHEET } from '../src/workplace/kqlCheatsheet'
import {
  KqlError,
  formatDatetime,
  formatTimespan,
  runQuery,
  type QueryResult,
} from '../src/engine/kql'

const shiftStart = Date.UTC(2026, 11, 8, 6, 0, 0) // Tuesday 07:00 Amsterdam
const now = shiftStart + 3 * 3_600_000 // three hours into the shift
const ds = new Dataset({ seed: process.argv[2] ?? 'selfcheck', shiftStart })
const t0 = performance.now()
ds.ensure(now)
console.log(
  `dataset: ${ds.stats().total.toLocaleString('en-US')} rows in ${Math.round(performance.now() - t0)} ms, now = ${formatDatetime(now)}\n`,
)

const QUERIES: [string, string][] = KQL_CHEATSHEET.map((q, i) => [`${i + 1}. ${q.title}`, q.query])

function cell(r: QueryResult, row: Record<string, unknown>, name: string, type: string): string {
  const v = row[name]
  if (v === null || v === undefined) return ''
  if (type === 'datetime' && typeof v === 'number') return formatDatetime(v).slice(0, 19)
  if (type === 'timespan' && typeof v === 'number') return formatTimespan(v)
  if (typeof v === 'object') return JSON.stringify(v)
  void r
  return String(v)
}

let failed = 0
for (const [title, q] of QUERIES) {
  console.log(`=== ${title}`)
  console.log(
    q
      .split('\n')
      .map((l) => `    ${l}`)
      .join('\n'),
  )
  try {
    const r = runQuery(q, { dataset: ds, now })
    console.log(
      `    -> ${r.totalRows} rows, ${r.stats.elapsedMs} ms, scanned ${r.stats.rowsScanned.toLocaleString('en-US')} rows in ${r.stats.tables.join(', ')}${r.truncated ? ' (truncated)' : ''}`,
    )
    const widths = r.columns.map((c) =>
      Math.min(
        28,
        Math.max(
          c.name.length,
          ...r.rows.slice(0, 5).map((row) => cell(r, row, c.name, c.type).length),
        ),
      ),
    )
    console.log('    ' + r.columns.map((c, i) => c.name.padEnd(widths[i])).join('  '))
    for (const row of r.rows.slice(0, 5))
      console.log(
        '    ' +
          r.columns
            .map((c, i) => cell(r, row, c.name, c.type).slice(0, widths[i]).padEnd(widths[i]))
            .join('  '),
      )
  } catch (e) {
    failed++
    if (e instanceof KqlError)
      console.log(`    -> ${e.kind} ${e.code} [${e.line},${e.column}]: ${e.message}`)
    else throw e
  }
  console.log()
}
console.log(failed ? `${failed} queries failed` : 'all queries ran')
process.exit(failed ? 1 : 0)
