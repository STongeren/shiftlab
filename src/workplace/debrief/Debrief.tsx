// The debrief: the attack timeline next to the player's, the first quarter
// apart, decoys named, expected actions with their why, every field next to
// the senior example, the prescribed consequences, the expert's doubt, what
// takes longer in reality, and "wat doe ik anders" with last time's number.
import { useEffect, useMemo, useRef, useState } from 'react'
import { localClock, localDate } from '../../engine/clock'
import { MINUTE } from '../../engine/generator'
import type { Grade } from '../../engine/grader'
import { Icon } from '../icons'
import { useSession, useWorkplace } from '../store'
import { Tile } from '../ui'
import { appendDossier, gradeFromStore, loadPrevious, saveLast, summaryOf } from './grade'

type Tab = 'tijdlijnen' | 'handelingen' | 'velden' | 'gevolgen' | 'anders'

const TABS: [Tab, string][] = [
  ['tijdlijnen', 'Twee tijdlijnen'],
  ['handelingen', 'Handelingen'],
  ['velden', 'Velden'],
  ['gevolgen', 'Gevolgen'],
  ['anders', 'Wat doe ik anders'],
]

function Mark({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="mark ok">
      <Icon.check size={13} />
    </span>
  ) : (
    <span className="mark miss">
      <Icon.close size={13} />
    </span>
  )
}

export function Debrief() {
  const session = useSession()
  const st = useWorkplace()
  const close = useWorkplace((s) => s.closeDebrief)
  const end = useWorkplace((s) => s.end)
  const setResolution = useWorkplace((s) => s.setResolution)
  const resolution = useWorkplace((s) => s.resolution)
  const [tab, setTab] = useState<Tab>('tijdlijnen')
  const run = session.run!
  const grade = useMemo(
    () => gradeFromStore(st),
    [st.journal, st.ticket, st.handover, st.notifications, st.clock.now],
  )
  const [previous] = useState(() => loadPrevious(run.shift.meta.id, run.level))
  // outages and late sources of this level, with the reason the shift gives for them
  const friction = run.injects.flatMap(({ inject }) =>
    (inject.kind === 'outage' || inject.kind === 'timing') && inject.reason ? [inject.reason] : [],
  )
  const saved = useRef(false)

  // the summary of this run replaces "vorige keer" the first time the debrief opens
  useEffect(() => {
    if (!grade || saved.current) return
    saveLast(summaryOf(st, grade))
    saved.current = true
  }, [grade, st])

  if (!grade) return null
  const g: Grade = grade
  const start = session.options.shiftStart
  const minute = (ms: number) => Math.round((ms - start) / MINUTE)
  const labelOf = (id: string) => g.correctness.items.find((i) => i.id === id)?.label ?? id

  const finish = () => {
    const summary = summaryOf(st, g)
    saveLast(summary)
    if (st.dossier) appendDossier({ ...summary, player: session.player.name, note: st.trainerNote })
    end()
  }

  return (
    <div className="debrief">
      <div className="h">
        <h1>Debrief</h1>
        <span className="sub">
          {run.shift.meta.name}
          {run.shift.meta.topic ? ` (${run.shift.meta.topic})` : ''}, niveau {run.level}, seed{' '}
          {session.options.seed}, {session.player.name}, {localDate(start)}
        </span>
        <span className="grow" />
        <button className="btn" onClick={close}>
          Terug naar de werkplek
        </button>
        <button className="btn primary" onClick={finish}>
          Dienst afsluiten
        </button>
      </div>
      <div className="tiles">
        <Tile main value={`${g.total}`} label="totaal, van 100" />
        <Tile value={`${g.correctness.score}`} label="juistheid, van 50" />
        <Tile value={`${g.order.score}`} label="volgorde, van 30" />
        <Tile value={`${g.speed.score}`} label="snelheid (SLA), van 10" />
        <Tile value={`${g.notifications.score}`} label="meldingen, van 10" />
        <Tile
          value={previous ? `${previous.total}` : 'geen'}
          label={previous ? `vorige keer, ${localDate(previous.at)}` : 'vorige keer op deze dienst'}
        />
      </div>
      <div className="toolbar">
        <span className="seg" role="tablist" aria-label="Onderdelen van de debrief">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </span>
      </div>

      {tab === 'tijdlijnen' && (
        <div className="cols" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <section className="pane">
            <div className="pane-h">Wat er echt gebeurde</div>
            <div className="pane-b scroll">
              {g.attack.length === 0 ? (
                <div className="muted">
                  Geen aanval in deze dienst. Alles wat afging was ruis, en de ruis had een reden:
                </div>
              ) : (
                <div className="tl">
                  {g.attack.map((s) => (
                    <div key={s.id} className="tl-row">
                      <span className="tnum">{localClock(start + s.atMin * MINUTE, false)}</span>
                      <div>
                        <b>
                          {s.technique.id} {s.technique.name}
                        </b>{' '}
                        <span className="faint">{s.tactic}</span>
                        <div className={s.prevented ? 'faint' : undefined}>{s.what}</div>
                        {s.prevented ? (
                          <div>
                            <b>Voorkomen.</b> {s.prevented.text}
                          </div>
                        ) : (
                          <div className="small muted">
                            {s.evidence
                              .map((e) => `${e.table} waar ${e.column} = ${e.value}`)
                              .join('; ')}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <h3 className="pane-sub">Ruis die verdacht oogt</h3>
              {g.decoys.map((d) => (
                <div key={d.id} className="tl-row">
                  <span className="tnum faint">ruis</span>
                  <div>
                    <b>{d.title}</b>
                    <div className="muted">{d.explanation}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="pane">
            <div className="pane-h">Wat jij deed</div>
            <div className="pane-b scroll">
              <h3 className="pane-sub">Het eerste kwartier</h3>
              <div className="muted" style={{ marginBottom: 6 }}>
                {run.shift.debrief.firstQuarter}
              </div>
              {g.firstQuarter.length === 0 && (
                <div className="faint">Geen handeling in het eerste kwartier.</div>
              )}
              {g.firstQuarter.map((a) => (
                <div key={a.id} className="tl-row">
                  <span className="tnum">+{minute(a.at)} min</span>
                  <div>{a.label}</div>
                </div>
              ))}
              <h3 className="pane-sub">De rest van de dienst</h3>
              {g.player
                .filter((a) => a.at >= start + 15 * MINUTE)
                .map((a) => (
                  <div key={a.id} className="tl-row">
                    <span className="tnum">{localClock(a.at, false)}</span>
                    <div>{a.label}</div>
                  </div>
                ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'handelingen' && (
        <div className="cols" style={{ gridTemplateColumns: '3fr 2fr' }}>
          <section className="pane">
            <div className="pane-h">
              Verwachte handelingen, juistheid {g.correctness.score} van 50
            </div>
            <div className="pane-b scroll">
              {g.correctness.items.map((i) => (
                <div key={i.id} className={`exp${i.ok ? '' : ' miss'}`}>
                  <Mark ok={i.ok} />
                  <div>
                    <b>{i.label}</b>
                    {i.forbidden && <span className="faint"> (niet doen)</span>}
                    {i.ok && i.at !== null && !i.forbidden && (
                      <span className="faint"> {localClock(i.at, false)}</span>
                    )}
                    {!i.ok && <div className="muted">{i.why}</div>}
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="pane">
            <div className="pane-h">Volgorde {g.order.score} van 30</div>
            <div className="pane-b scroll">
              <div className="muted" style={{ marginBottom: 6 }}>
                {g.order.note}
              </div>
              {g.order.items.map((o, i) => (
                <div key={i} className={`exp${o.applicable && !o.ok ? ' miss' : ''}`}>
                  {o.applicable ? <Mark ok={o.ok} /> : <span className="mark faint">-</span>}
                  <div>
                    <b>{labelOf(o.before)}</b> <span className="faint">en dan pas</span>{' '}
                    <b>{labelOf(o.after)}</b>
                    <div className="muted">{o.why}</div>
                  </div>
                </div>
              ))}
              <h3 className="pane-sub">Snelheid {g.speed.score} van 10</h3>
              <div className="muted">{g.speed.note}</div>
              {g.speed.items.map((s) => (
                <div key={s.incident} className={`exp${s.ok ? '' : ' miss'}`}>
                  <Mark ok={s.ok} />
                  <div>
                    {s.incident} {s.title}{' '}
                    <span className="faint">
                      oppakken voor {localClock(s.due, false)}
                      {s.assignedAt !== null
                        ? `, gedaan ${localClock(s.assignedAt, false)}`
                        : ', niet gedaan'}
                    </span>
                  </div>
                </div>
              ))}
              <h3 className="pane-sub">Meldingen {g.notifications.score} van 10</h3>
              <div className="muted">{g.notifications.note}</div>
            </div>
          </section>
        </div>
      )}

      {tab === 'velden' && (
        <section className="pane">
          <div className="pane-h">
            Per veld: jouw tekst, wat erin moest, en hoe een senior het schrijft
          </div>
          <div className="pane-b scroll fields">
            {g.fields.map((f) => (
              <div key={f.field} className={`field${f.ok ? '' : ' miss'}`}>
                <div className="field-h">
                  <Mark ok={f.ok} />
                  <b>{f.label}</b> <span className="faint">{f.field}</span>
                </div>
                <div className="field-cols">
                  <div>
                    <div className="faint small">Jij</div>
                    <div className="field-text">
                      {f.text.trim() || <span className="faint">leeg</span>}
                    </div>
                    {f.elements
                      .filter((e) => !e.ok)
                      .map((e) => (
                        <div key={e.name} className="small">
                          <span className="miss-txt">Mist: {e.name}.</span>{' '}
                          <span className="muted">{e.why}</span>
                        </div>
                      ))}
                  </div>
                  <div>
                    <div className="faint small">Een senior</div>
                    <div className="field-text senior">{f.senior}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'gevolgen' && (
        <div className="cols" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <section className="pane">
            <div className="pane-h">Wat er volgt</div>
            <div className="pane-b scroll">
              {g.consequences.length === 0 ? (
                <div className="muted">
                  Geen van de voorgeschreven gevolgen is van toepassing. De wereld draait morgen
                  gewoon door.
                </div>
              ) : (
                g.consequences.map((c) => (
                  <div key={c.id} className="cons">
                    {c.text}
                  </div>
                ))
              )}
            </div>
          </section>
          <section className="pane">
            <div className="pane-h">Waar de expert twijfelde</div>
            <div className="pane-b scroll">
              <div style={{ marginBottom: 12 }}>{run.shift.debrief.doubt}</div>
              <h3 className="pane-sub">Wat in het echt langer duurt</h3>
              <ul className="plain">
                {run.shift.debrief.slow.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
              {friction.length > 0 && (
                <>
                  <h3 className="pane-sub">Wat er deze dienst haperde</h3>
                  <ul className="plain">
                    {friction.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </>
              )}
              {run.shift.incidents.some((i) => i.later.length) && (
                <>
                  <h3 className="pane-sub">Wat pas dagen later komt</h3>
                  <ul className="plain">
                    {run.shift.incidents
                      .flatMap((i) => i.later)
                      .map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                  </ul>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'anders' && (
        <div className="cols" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <section className="pane">
            <div className="pane-h">Wat doe ik de volgende keer anders</div>
            <div className="pane-b">
              <textarea
                className="textarea"
                rows={10}
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                placeholder="In je eigen woorden. Dit blijft op deze machine en is van jou."
              />
              <div className="faint small" style={{ marginTop: 6 }}>
                Bewaard bij het afsluiten, naast de score van deze run, alleen in deze browser. Zie
                docs/PRIVACY.md.
              </div>
            </div>
          </section>
          <section className="pane">
            <div className="pane-h">Vorige keer op deze dienst en dit niveau</div>
            <div className="pane-b scroll">
              {!previous ? (
                <div className="muted">
                  Dit is je eerste run op {run.shift.meta.name}, niveau {run.level}.
                </div>
              ) : (
                <>
                  <div className="tiles small">
                    <Tile value={`${previous.total}`} label="toen" />
                    <Tile value={`${g.total}`} label="nu" />
                    <Tile
                      value={`${previous.correctness} / ${g.correctness.score}`}
                      label="juistheid"
                    />
                    <Tile value={`${previous.order} / ${g.order.score}`} label="volgorde" />
                  </div>
                  <div className="muted small" style={{ marginTop: 8 }}>
                    {localDate(previous.at)}, seed {previous.seed}
                  </div>
                  {previous.resolution && (
                    <>
                      <h3 className="pane-sub">Wat je toen zei anders te doen</h3>
                      <div className="field-text">{previous.resolution}</div>
                    </>
                  )}
                  {previous.missed.length > 0 && (
                    <>
                      <h3 className="pane-sub">Toen gemist</h3>
                      <ul className="plain">
                        {previous.missed.map((m) => {
                          const nowOk = g.correctness.items.find((i) => i.id === m)?.ok
                          return (
                            <li key={m}>
                              {labelOf(m)}{' '}
                              {nowOk ? (
                                <span className="ok-txt">nu wel</span>
                              ) : (
                                <span className="miss-txt">weer gemist</span>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
