// Times the load of a full shift the way the app does it: history plus the first shift hour.
import { Session } from '../src/workplace/session'

const start = Date.UTC(2026, 11, 10, 7, 0)
const t0 = performance.now()
const s = new Session({
  seed: 'phish-01',
  shiftStart: start,
  shiftHours: 4,
  factor: 4,
  playerName: 'Sam',
  density: 1,
  shift: 'dienst-b',
  level: '1',
})
const t1 = performance.now()
let steps = 0
while (s.loadStep(1_000_000) < 1) steps++
const t2 = performance.now()
const st = s.dataset.stats()
console.log(
  JSON.stringify({
    worldMs: Math.round(t1 - t0),
    loadMs: Math.round(t2 - t1),
    hours: st.hoursGenerated,
    rows: st.total,
  }),
)
