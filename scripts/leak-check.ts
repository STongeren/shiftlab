// After end() or a new start(), the old session and its dataset must be collectable.
// Usage: node --expose-gc --import tsx scripts/leak-check.ts
// With SNAP=<file> a heap snapshot is written when a session is still reachable.
import { writeHeapSnapshot } from 'node:v8'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'

const gc = (globalThis as { gc?: () => void }).gc
if (!gc) throw new Error('run with node --expose-gc')
const START = Date.UTC(2026, 11, 8, 22, 0)
const st = () => useWorkplace.getState()

function make(seed: string): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 3,
      factor: 6,
      playerName: 'Sam',
      density: 0.5,
      shift: 'rustige-nacht',
      level: '1',
    },
    { world: { employees: 300, customers: 2000 }, fullHistoryHours: 4, thinHistoryDays: 1 },
  )
  while (s.loadStep(20_000) < 1) {
    /* generate */
  }
  return s
}

const refs: WeakRef<Session>[] = []

// Each cycle in its own function, so no local variable of the check keeps a session alive.
function cycle(i: number): void {
  const s = make(`leak-${i}`)
  refs.push(new WeakRef(s))
  st().start(s)
  // play an hour so chat, mail and incidents fill the store
  for (let min = 1; min <= 60; min += 3) {
    s.clock.set(START + min * 60_000)
    st().tick(s.clock.state())
  }
  // half the switches go through end(), half straight into a new start()
  if (i % 2 === 1) st().end()
}

for (let i = 0; i < 4; i++) cycle(i)
st().end()
for (let i = 0; i < 4; i++) {
  await new Promise((r) => setTimeout(r, 50))
  gc()
}
const alive = refs.filter((r) => r.deref()).length
console.log(refs.map((r, i) => `#${i} ${r.deref() ? 'alive' : 'freed'}`).join(', '))
const heap = Math.round(process.memoryUsage().heapUsed / 1e6)
console.log(`${alive} of ${refs.length} old sessions still reachable, heap ${heap} MB`)
if (alive && process.env.SNAP) console.log('snapshot', writeHeapSnapshot(process.env.SNAP))
process.exit(alive ? 1 : 0)
