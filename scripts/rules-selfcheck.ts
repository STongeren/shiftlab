// Every analytics rule's own KQL, run against a generated shift: the text the
// player sees on an alert must parse and run in the engine. Prints the row
// count per rule. Usage: npx tsx scripts/rules-selfcheck.ts [seed]
import { ALL_RULES, Dataset } from '../src/engine/generator'
import { KQL_CHEATSHEET } from '../src/workplace/kqlCheatsheet'
import { runQuery } from '../src/engine/kql'

const shiftStart = Date.UTC(2026, 11, 13, 17, 0, 0) // Sunday 18:00 Amsterdam
const now = shiftStart + 3 * 3_600_000
const ds = new Dataset({ seed: process.argv[2] ?? 'selfcheck', shiftStart, shiftHours: 4 })
ds.ensure(now)

let failed = 0
const check = (title: string, query: string) => {
  try {
    const r = runQuery(query, { dataset: ds, now })
    console.log(`${String(r.rows.length).padStart(6)}  ${title}`)
  } catch (e) {
    failed++
    console.log(` ERROR  ${title}: ${(e as Error).message}`)
  }
}
for (const rule of ALL_RULES) check(`${rule.id} ${rule.name}`, rule.query)
for (const q of KQL_CHEATSHEET) check(`cheat: ${q.title}`, q.query)
if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
