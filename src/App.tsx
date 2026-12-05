// Start screen, loading screen, workplace. The generator runs in slices on the
// main thread so the bar moves; nothing else is needed before the shift starts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { VERSION } from './engine/version'
import { Rng } from './engine/generator'
import { localFields } from './engine/clock'
import { LEVELS, SHIFTS, briefingFor, defaultStart, seedsOf, type LevelId } from './shifts'
import { Session, type SessionOptions } from './workplace/session'
import { useWorkplace } from './workplace/store'
import { Workplace } from './workplace/Workplace'
import { TrainerScreen } from './workplace/trainer/TrainerScreen'
import './workplace/theme.css'
import { savedTheme, saveTheme, THEMES, type Theme } from './theme'

const WORDS = [
  'noord',
  'kabel',
  'mast',
  'glas',
  'koper',
  'ether',
  'route',
  'poort',
  'sleutel',
  'anker',
  'baken',
  'kompas',
]

function randomSeed(): string {
  const r = new Rng(String(Date.now()))
  return `${r.pick(WORDS)}-${r.pick(WORDS)}-${r.int(10, 99)}`
}

/** Value for a datetime-local input, in Amsterdam time. */
function toLocalInput(ms: number): string {
  const f = localFields(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${f.year}-${pad(f.month)}-${pad(f.day)}T${pad(f.hour)}:${pad(f.minute)}`
}

function Start({ onStart }: { onStart: (o: SessionOptions) => void }) {
  // the name stays on this machine, so a second shift does not ask for it again
  const [name, setName] = useState(() => savedName())
  // the last choice comes back, with the next seed: a second run is a different afternoon
  const [last] = useState(() => savedChoice())
  const [shiftId, setShiftId] = useState(last.shift)
  const shift = SHIFTS.find((s) => s.meta.id === shiftId) ?? SHIFTS[0]
  const [level, setLevel] = useState<LevelId>(last.level)
  const seeds = useMemo(() => seedsOf(shift.meta), [shift])
  const [seedIndex, setSeedIndex] = useState(() => last.nextSeed % seeds.length)
  const [seed, setSeed] = useState(() => seeds[last.nextSeed % seeds.length])
  const [start, setStart] = useState(() => toLocalInput(defaultStart(shift.meta)))
  const [factor, setFactor] = useState(LEVELS[last.level].factor)
  const [density, setDensity] = useState(shift.meta.density ?? 1)
  const [theme, setTheme] = useState<Theme>(() => savedTheme())

  const pickShift = (id: string) => {
    const s = SHIFTS.find((x) => x.meta.id === id) ?? SHIFTS[0]
    setShiftId(s.meta.id)
    const l = s.meta.levels[0]
    setLevel(l)
    setFactor(LEVELS[l].factor)
    setSeedIndex(0)
    setSeed(seedsOf(s.meta)[0])
    setStart(toLocalInput(defaultStart(s.meta)))
    setDensity(s.meta.density ?? 1)
  }
  const pickLevel = (l: LevelId) => {
    setLevel(l)
    setFactor(LEVELS[l].factor)
  }
  const nextSeed = () => {
    const i = (seedIndex + 1) % seeds.length
    setSeedIndex(i)
    setSeed(seeds[i])
  }
  const spec = LEVELS[level]

  return (
    <div className="start">
      <div className="start-card">
        <h1>Shiftlab</h1>
        <p className="lead">Een dienst in een SOC, offline. Versie {VERSION}.</p>
        <div className="start-grid">
          <label className="wide">
            Jouw naam, zoals in de logs en het ticket
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Voornaam Achternaam"
              autoFocus
            />
          </label>
          <label>
            Dienst
            <select className="select" value={shiftId} onChange={(e) => pickShift(e.target.value)}>
              {SHIFTS.map((s) => (
                <option key={s.meta.id} value={s.meta.id}>
                  {s.meta.name} ({s.meta.hours} uur, {s.meta.day} {s.meta.startLocal})
                </option>
              ))}
            </select>
          </label>
          <label>
            Niveau
            <select
              className="select"
              value={level}
              onChange={(e) => pickLevel(e.target.value as LevelId)}
            >
              {shift.meta.levels.map((l) => (
                <option key={l} value={l}>
                  {l}: {LEVELS[l].name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Start van de dienst (Amsterdam)
            <input
              className="input"
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Kloksnelheid (niveau {level}: {spec.factor}x)
            <select
              className="select"
              value={factor}
              onChange={(e) => setFactor(Number(e.target.value))}
            >
              <option value={1}>1x, echte tijd</option>
              <option value={2}>2x</option>
              <option value={4}>4x</option>
              <option value={6}>6x</option>
            </select>
          </label>
          <label>
            Seed
            <span style={{ display: 'flex', gap: 6 }}>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
              <button className="btn" onClick={nextSeed}>
                Volgende
              </button>
            </span>
          </label>
          <label>
            Volume
            <select
              className="select"
              value={density}
              onChange={(e) => setDensity(Number(e.target.value))}
            >
              <option value={0.5}>Klein SOC (sneller laden)</option>
              <option value={1}>Normaal</option>
              <option value={1.5}>Druk</option>
            </select>
          </label>
          <label>
            Kleuren
            <select
              className="select"
              value={theme}
              onChange={(e) => {
                const t = e.target.value as Theme
                setTheme(t)
                saveTheme(t)
              }}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="brief">
          <div>
            <b>{spec.name}.</b> {spec.description}
          </div>
          <div className="brief-text">{briefingFor(shift, level)}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className="btn primary"
            style={{ height: 34, padding: '0 18px' }}
            disabled={!name.trim()}
            onClick={() => {
              saveName(name.trim())
              saveChoice({ shift: shift.meta.id, level, nextSeed: seedIndex + 1 })
              onStart({
                seed: seed.trim() || randomSeed(),
                shiftStart: new Date(start).getTime(),
                shiftHours: shift.meta.hours,
                factor,
                playerName: name.trim(),
                density,
                shift: shift.meta.id,
                level,
              })
            }}
          >
            Dienst starten
          </button>
          <span className="muted small">
            Dezelfde seed geeft dezelfde dienst. Alles draait lokaal in deze pagina.
          </span>
        </div>
      </div>
    </div>
  )
}

function Loading({ session, onDone }: { session: Session; onDone: () => void }) {
  const [progress, setProgress] = useState(0)
  const [stats, setStats] = useState(session.dataset.stats())
  const done = useRef(false)
  useEffect(() => {
    // A MessageChannel yields to the browser between steps without the
    // throttling that requestAnimationFrame gets in a background tab, so the
    // load keeps going when the player looks at another tab meanwhile.
    const channel = new MessageChannel()
    let stopped = false
    let lastPaint = 0
    const step = () => {
      if (stopped) return
      const p = session.loadStep(50)
      const now = performance.now()
      if (p >= 1 || now - lastPaint > 100) {
        lastPaint = now
        setProgress(p)
        setStats(session.dataset.stats())
      }
      if (p >= 1) {
        if (!done.current) {
          done.current = true
          setTimeout(onDone, 250)
        }
        return
      }
      channel.port2.postMessage(0)
    }
    channel.port1.onmessage = step
    channel.port2.postMessage(0)
    return () => {
      stopped = true
      channel.port1.close()
    }
  }, [session, onDone])
  const tables = Object.entries(stats.rows)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
  return (
    <div className="start">
      <div className="start-card">
        <h1>Dienst voorbereiden</h1>
        <p className="lead">
          Zeven dagen historie (de laatste twaalf uur volledig) en het eerste uur van de dienst
          worden gegenereerd. Seed {session.options.seed}.
        </p>
        <div className="load-bar">
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <div className="muted small" style={{ marginBottom: 10 }}>
          {Math.round(progress * 100)}%, {stats.total.toLocaleString('nl-NL')} rijen,{' '}
          {stats.hoursGenerated} uur
        </div>
        <div className="load-tables">
          {tables.map(([t, n]) => (
            <div key={t}>
              {t}
              <b>{n.toLocaleString('nl-NL')}</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [hash, setHash] = useState(() => location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  if (hash === '#trainer') return <TrainerScreen />
  return <Shift />
}

function Shift() {
  const [phase, setPhase] = useState<'start' | 'loading' | 'shift'>('start')
  const [session, setSession] = useState<Session | null>(null)
  const start = useWorkplace((s) => s.start)
  const end = useWorkplace((s) => s.end)
  const live = useWorkplace((s) => s.session)
  useEffect(() => () => end(), [end])
  // Dienst afsluiten ends the store session: the start screen comes back, and the next
  // start replaces the old session and its data.
  if (phase === 'start' || !session || (phase === 'shift' && !live))
    return (
      <Start
        onStart={(o) => {
          setSession(new Session(o))
          setPhase('loading')
        }}
      />
    )
  if (phase === 'loading')
    return (
      <Loading
        session={session}
        onDone={() => {
          start(session)
          setPhase('shift')
        }}
      />
    )
  return <Workplace />
}

const NAME_KEY = 'shiftlab.name'

function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

function saveName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name)
  } catch {
    /* private mode: the name is simply asked again */
  }
}

const CHOICE_KEY = 'shiftlab.choice'

interface Choice {
  shift: string
  level: LevelId
  /** Index of the seed to offer next time on this shift. */
  nextSeed: number
}

function savedChoice(): Choice {
  const first: Choice = { shift: SHIFTS[0].meta.id, level: SHIFTS[0].meta.levels[0], nextSeed: 0 }
  try {
    const c = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? 'null') as Partial<Choice> | null
    const s = SHIFTS.find((x) => x.meta.id === c?.shift)
    if (!c || !s) return first
    const level = s.meta.levels.includes(c.level as LevelId)
      ? (c.level as LevelId)
      : s.meta.levels[0]
    const nextSeed = Number.isInteger(c.nextSeed) && c.nextSeed! >= 0 ? c.nextSeed! : 0
    return { shift: s.meta.id, level, nextSeed }
  } catch {
    return first
  }
}

function saveChoice(c: Choice) {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(c))
  } catch {
    /* private mode: the first shift is offered again */
  }
}
