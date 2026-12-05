// Which seeds a playthrough runs. By default the few the test names, so the
// suite stays fast. With SWEEP=n in the environment every level runs on the
// first n seeds of the shift as well: a seed that breaks the careful run is a
// bug in the shift or the engine, not in the test.
//
//   SWEEP=8 npx vitest run tests/playthrough-
//
// The sweep is where cast collisions, a victim without a mailbox or an
// incident that falls outside the shift show up.

import { expect } from 'vitest'

export function sweepSize(): number {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
  const n = Number(env?.SWEEP ?? 0)
  return Number.isInteger(n) && n > 0 ? Math.min(n, 20) : 0
}

/** The seeds of a shift: `prefix-01` and on, as seedsOf() names them. */
export function seeds(prefix: string, base: readonly string[]): string[] {
  const n = sweepSize()
  if (!n) return [...base]
  const all = Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(2, '0')}`)
  return [...new Set([...base, ...all])]
}

/** Level and seed pairs: the named ones, or every level on every swept seed. */
export function runs<L extends string>(
  prefix: string,
  levels: readonly L[],
  base: readonly (readonly [L, string])[],
): [L, string][] {
  const n = sweepSize()
  if (!n) return base.map(([l, s]) => [l, s])
  const out: [L, string][] = []
  for (const l of levels) for (const s of seeds(prefix, [])) out.push([l, s])
  return out
}

/** With SCORES=1 in the environment, print the grade of each playthrough:
 *
 *   SCORES=1 SWEEP=8 npx vitest run tests/playthrough- --silent=false | grep "^SCORE"
 *
 * One line per bot run, so the spread over seeds is visible, not only the
 * bound the test checks. */
export function noteScore(total: number): void {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env
  if (!env?.SCORES) return
  const name = (expect.getState().currentTestName ?? '?').replace(/\s+/g, ' ')
  console.log(`SCORE\t${total}\t${name}`)
}
