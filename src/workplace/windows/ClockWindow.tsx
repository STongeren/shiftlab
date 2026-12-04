// The clock: sim time large, factor, shift progress, SLA timers per open
// incident, Cbw and AVG timers once the moment of awareness is set.
import { useMemo } from 'react'
import { duration, localClock, localDate, utcIso } from '../../engine/clock'
import { currentIncidents, slaOf } from '../incidents'
import { useNow, useSession, useWorkplace } from '../store'
import { Sev } from '../ui'

const HOUR = 3_600_000

export function ClockWindow() {
  const session = useSession()
  const now = useNow()
  const clock = useWorkplace((s) => s.clock)
  const n = useWorkplace((s) => s.notifications)
  const version = useWorkplace((s) => s.incidentsVersion)
  const focusIncident = useWorkplace((s) => s.focusIncident)
  const open = useWorkplace((s) => s.open)
  const incidents = useMemo(
    () =>
      currentIncidents(session.dataset, now)
        .filter((i) => i.status !== 'Closed')
        .map((i) => ({ i, s: slaOf(i, now) }))
        .sort((a, b) => a.s.left - b.s.left),
    [session, now, version],
  )
  const start = session.options.shiftStart
  const end = session.dataset.shiftEnd
  const progress = Math.min(1, Math.max(0, (now - start) / (end - start)))
  const timers: { label: string; due: number; sub: string }[] = []
  if (n.cbwEarly.awareAt) {
    timers.push({
      label: 'Cbw vroegtijdige waarschuwing',
      due: n.cbwEarly.awareAt + 24 * HOUR,
      sub: n.cbwEarly.submittedAt
        ? `ingediend ${localClock(n.cbwEarly.submittedAt, false)}`
        : 'Cbw art. 26 lid 1, 24 uur na kennisneming',
    })
    timers.push({
      label: 'Cbw melding',
      due: n.cbwEarly.awareAt + 72 * HOUR,
      sub: n.cbw72.submittedAt
        ? `ingediend ${localClock(n.cbw72.submittedAt, false)}`
        : 'Cbw art. 27 lid 1, 72 uur na kennisneming',
    })
  }
  if (n.avg.awareAt)
    timers.push({
      label: 'AVG-datalekmelding',
      due: n.avg.awareAt + 72 * HOUR,
      sub: n.avg.submittedAt
        ? `ingediend ${localClock(n.avg.submittedAt, false)}`
        : 'AVG art. 33 lid 1, 72 uur na kennisneming',
    })

  return (
    <>
      <div className="h">
        <h1>Klok</h1>
        <span className="sub">simulatietijd. Logs tonen UTC, de klok Amsterdam.</span>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '360px 1fr' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
          <div className="tile" style={{ textAlign: 'center', padding: '18px 12px' }}>
            <div
              style={{ fontSize: 56, fontWeight: 600, letterSpacing: 1, lineHeight: 1 }}
              className="tnum"
            >
              {localClock(now)}
            </div>
            <div className="muted" style={{ marginTop: 6 }}>
              {localDate(now)}
            </div>
            <div className="small faint" style={{ marginTop: 2 }}>
              {utcIso(now)} UTC
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
              <span className={`wp-factor${clock.paused ? ' paused' : ''}`}>
                {clock.paused
                  ? 'gepauzeerd door trainer'
                  : `${clock.factor}x zo snel als de wandklok`}
              </span>
            </div>
          </div>
          <div className="timer">
            <span>Dienst</span>
            <span className="tnum">
              {localClock(start, false)} tot {localClock(end, false)}
            </span>
            <span className="big">{Math.round(progress * 100)}%</span>
            <span className="muted small" style={{ alignSelf: 'end' }}>
              nog {duration(Math.max(0, end - now))}
            </span>
            <div className="bar">
              <i style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
          {timers.map((t) => {
            const left = t.due - now
            return (
              <div
                key={t.label}
                className={`timer${left < 0 ? ' late' : left < 2 * HOUR ? ' soon' : ''}`}
              >
                <span>{t.label}</span>
                <span className="muted small">{t.sub}</span>
                <span className="big">
                  {left < 0 ? `${duration(-left)} te laat` : duration(left)}
                </span>
                <span className="muted small" style={{ alignSelf: 'end' }}>
                  uiterlijk {localClock(t.due, false)}
                </span>
              </div>
            )
          })}
          {timers.length === 0 && (
            <div className="muted small">
              Cbw- en AVG-timers verschijnen hier zodra je in Meldingen een tijdstip van
              kennisneming zet.
            </div>
          )}
        </div>
        <section className="pane">
          <div className="pane-h">
            <span>SLA per open incident</span>
            <span className="muted small">
              oppakken: High 15 min, Medium 30, Low 60, Informational 4 uur. Afronden: 4, 8, 24, 72
              uur.
            </span>
          </div>
          <div className="pane-b scroll">
            {incidents.length === 0 && <div className="muted">Niets open.</div>}
            {incidents.map(({ i, s }) => (
              <div
                key={i.number}
                className={`timer${s.breached ? ' late' : s.left < 10 * 60_000 ? ' soon' : ''}`}
                style={{ marginBottom: 8, cursor: 'pointer' }}
                onClick={() => {
                  focusIncident(i.number)
                  open('incidents')
                }}
              >
                <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
                  <Sev value={i.severity} />
                  <span className="tnum muted">{i.number}</span>
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {i.title}
                  </span>
                </span>
                <span className="muted small">
                  {s.phase === 'triage' ? 'nog oppakken' : 'afronden'}
                </span>
                <span className="big">
                  {s.breached ? `${duration(-s.left)} te laat` : duration(s.left)}
                </span>
                <span className="muted small" style={{ alignSelf: 'end' }}>
                  {i.owner || 'niemand'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
