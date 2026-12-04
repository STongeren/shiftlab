// End of shift: the handover. Open incidents are listed from the data; the
// four free fields are the player's.
import { useMemo } from 'react'
import { localClock } from '../../engine/clock'
import { currentIncidents, slaOf } from '../incidents'
import { useNow, useSession, useWorkplace } from '../store'
import { Left, Sev, Status } from '../ui'

export function HandoverWindow() {
  const session = useSession()
  const now = useNow()
  const h = useWorkplace((s) => s.handover)
  const setH = useWorkplace((s) => s.setHandover)
  const submit = useWorkplace((s) => s.submitHandover)
  const openDebrief = useWorkplace((s) => s.openDebrief)
  const closed = useWorkplace((s) => s.shiftClosed)
  const journal = useWorkplace((s) => s.journal)
  const version = useWorkplace((s) => s.incidentsVersion)
  const incidents = useMemo(() => currentIncidents(session.dataset, now), [session, now, version])
  const open = incidents.filter((i) => i.status !== 'Closed')
  const mine = incidents.filter((i) => i.ownerUpn === session.player.upn)
  const closedByMe = mine.filter((i) => i.status === 'Closed').length
  const left = session.dataset.shiftEnd - now

  return (
    <>
      <div className="h">
        <h1>Overdracht</h1>
        <span className="sub">
          {left > 0
            ? `dienst eindigt over ${Math.max(0, Math.round(left / 60000))} min`
            : 'dienst is voorbij'}
          ; {open.length} open, {closedByMe} door jou gesloten, {journal.length} handelingen
        </span>
        <span className="grow" />
        {closed ? (
          <>
            <span className="saved-mark">
              Overgedragen {h.submittedAt ? localClock(h.submittedAt, false) : ''}
            </span>
            <button className="btn primary" onClick={openDebrief}>
              Naar de debrief
            </button>
          </>
        ) : (
          <button className="btn primary" onClick={submit}>
            Dienst overdragen
          </button>
        )}
      </div>
      <div className="cols" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <section className="pane">
          <div className="pane-h">Open incidenten (uit de wachtrij)</div>
          <div className="pane-b scroll">
            {open.length === 0 && <div className="muted">Wachtrij leeg.</div>}
            {open.map((i) => {
              const s = slaOf(i, now)
              return (
                <div
                  key={i.number}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '100px 56px 1fr 70px 110px',
                    gap: 8,
                    alignItems: 'center',
                    padding: '4px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <Sev value={i.severity} />
                  <span className="tnum">{i.number}</span>
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {i.title}
                    {i.owner ? (
                      <span className="muted"> ({i.owner})</span>
                    ) : (
                      <span className="faint"> (niemand)</span>
                    )}
                  </span>
                  <Status value={i.status} />
                  <Left ms={s.left} words />
                </div>
              )
            })}
          </div>
        </section>
        <section className="pane">
          <div className="pane-b scroll">
            <div className="form">
              <label>
                <span>
                  <b>Open incidenten</b>{' '}
                  <span className="faint">wat er speelt, in jouw woorden, met nummers</span>
                </span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={h.open}
                  onChange={(e) => setH({ open: e.target.value })}
                  disabled={closed}
                />
              </label>
              <label>
                <span>
                  <b>Wat gedaan</b>{' '}
                  <span className="faint">gesloten, geëscaleerd, verzoeken uitgezet</span>
                </span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={h.done}
                  onChange={(e) => setH({ done: e.target.value })}
                  disabled={closed}
                />
              </label>
              <label>
                <span>
                  <b>Wat open</b> <span className="faint">waar je op wacht, van wie</span>
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={h.pending}
                  onChange={(e) => setH({ pending: e.target.value })}
                  disabled={closed}
                />
              </label>
              <label>
                <span className="req">
                  <b>Wat de volgende ploeg als eerste moet doen</b>
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={h.first}
                  onChange={(e) => setH({ first: e.target.value })}
                  disabled={closed}
                />
              </label>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
