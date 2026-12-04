// Start screen, loading screen, workplace. The generator runs in slices on the
// main thread so the bar moves; nothing else is needed before the shift starts.
import { useEffect, useRef, useState } from 'react'
import { VERSION } from './engine/version'
import { Rng } from './engine/generator'
import { Session, type SessionOptions } from './workplace/session'
import { useWorkplace } from './workplace/store'
import { Workplace } from './workplace/Workplace'
import './workplace/theme.css'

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

function nextTuesday0700(): string {
  const d = new Date()
  d.setDate(d.getDate() + ((9 - d.getDay()) % 7 || 7))
  d.setHours(7, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T07:00`
}

function Start({ onStart }: { onStart: (o: SessionOptions) => void }) {
  const [name, setName] = useState('')
  const [seed, setSeed] = useState(randomSeed)
  const [start, setStart] = useState(nextTuesday0700)
  const [hours, setHours] = useState(8)
  const [factor, setFactor] = useState(2)
  const [density, setDensity] = useState(1)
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
            <select className="select" disabled>
              <option>Rustige dienst (alleen ruis)</option>
            </select>
          </label>
          <label>
            Niveau
            <select className="select" disabled>
              <option>0: rondleiding</option>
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
            Duur
            <select
              className="select"
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
            >
              <option value={4}>4 uur</option>
              <option value={8}>8 uur</option>
            </select>
          </label>
          <label>
            Kloksnelheid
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
              <button className="btn" onClick={() => setSeed(randomSeed())}>
                Nieuw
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
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className="btn primary"
            style={{ height: 34, padding: '0 18px' }}
            disabled={!name.trim()}
            onClick={() =>
              onStart({
                seed: seed.trim() || randomSeed(),
                shiftStart: new Date(start).getTime(),
                shiftHours: hours,
                factor,
                playerName: name.trim(),
                density,
              })
            }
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
    let raf = 0
    const step = () => {
      const p = session.loadStep(90)
      setProgress(p)
      setStats(session.dataset.stats())
      if (p >= 1) {
        if (!done.current) {
          done.current = true
          setTimeout(onDone, 250)
        }
        return
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [session, onDone])
  const tables = Object.entries(stats.rows)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
  return (
    <div className="start">
      <div className="start-card">
        <h1>Dienst voorbereiden</h1>
        <p className="lead">
          Zes dagen historie en het eerste uur van de dienst worden gegenereerd. Seed{' '}
          {session.options.seed}.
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
  const [phase, setPhase] = useState<'start' | 'loading' | 'shift'>('start')
  const [session, setSession] = useState<Session | null>(null)
  const start = useWorkplace((s) => s.start)
  const end = useWorkplace((s) => s.end)
  useEffect(() => () => end(), [end])
  if (phase === 'start' || !session)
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
