// Shift registry. A shift is content in the format of ./format.ts; see
// docs/DIENST-SCHRIJVEN.md. Public shifts only; shifts with non-public field
// names live outside this repository.
import type { Shift } from './format'
import { rustigeNacht } from './rustige-nacht'
import { dienstB } from './dienst-b'
import { vrijdagmiddag } from './vrijdagmiddag'
import { zondagavond } from './zondagavond'

export const SHIFTS: Shift[] = [rustigeNacht, dienstB, vrijdagmiddag, zondagavond]

export function shiftById(id: string): Shift | undefined {
  return SHIFTS.find((s) => s.meta.id === id)
}

export * from './format'
export { ShiftRun, defaultStart, speakerOf, type ResolvedInject } from './run'
