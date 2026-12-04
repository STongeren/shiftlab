// The second screen: a tab on #trainer that watches the shift and can pause,
// change the clock, write the note and bring in a chat message. Everything
// comes over a BroadcastChannel from the shift tab.
import { useEffect, useState } from 'react'
import { duration, localClock, localDate } from '../../engine/clock'
import { CHANNELS, type ChannelId } from '../model'
import { useTrainerFeed } from './sync'
import '../theme.css'

export function TrainerScreen() {
  const { snapshot, send, supported } = useTrainerFeed()
  const [note, setNote] = useState('')
  const [channel, setChannel] = useState<ChannelId>('soc')
  const [text, setText] = useState('')
  useEffect(() => {
    if (snapshot && note === '' && snapshot.trainerNote) setNote(snapshot.trainerNote)
    // only seed the note once from the shift tab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.trainerNote])

  if (!supported)
    return (
      <div className="start">
        <div className="start-card">
          <h1>Tweede scherm</h1>
          <p className="lead">
            Deze browser heeft geen BroadcastChannel. Gebruik het trainerpaneel in de dienst zelf.
          </p>
        </div>
      </div>
    )
  if (!snapshot)
    return (
      <div className="start">
        <div className="start-card">
          <h1>Tweede scherm</h1>
          <p className="lead">
            Wacht op een dienst in een andere tab van deze browser. Start daar de dienst; dit scherm
            volgt vanzelf.
          </p>
        </div>
      </div>
    )
  const s = snapshot
  const stale = Date.now() - s.at > 4000
  const left = s.shiftEnd - s.clock.now
  const progress = Math.min(
    1,
    Math.max(0, (s.clock.now - s.shiftStart) / (s.shiftEnd - s.shiftStart)),
  )
  return (
    <div className="trainer-screen">
      <header className="wp-top">
        <span className="wp-brand">Shiftlab</span>
        <span className="wp-crumb">
          <b>Trainer</b>
        </span>
        <span className="wp-top-spacer" />
        <div className="wp-clock">
          <span className="wp-clock-time">{localClock(s.clock.now)}</span>
          <span className="wp-clock-date">
            {localDate(s.clock.now)}
            <br />
            dienst {Math.round(progress * 100)}%, nog {duration(Math.max(0, left))}
          </span>
          <span className={`wp-factor${s.clock.paused ? ' paused' : ''}`}>
            {s.clock.paused ? 'pauze' : `${s.clock.factor}x`}
          </span>
        </div>
        <div className="wp-user">
          <b>{s.player}</b>
          {s.shift ?? 'geen dienst'} {s.level ? `niveau ${s.level}` : ''}, seed {s.seed}
        </div>
      </header>
      <div className="trainer-body">
        <section className="pane">
          <div className="pane-h">
            Klok{' '}
            {stale && (
              <span className="miss-txt">
                (geen verbinding sinds {Math.round((Date.now() - s.at) / 1000)} s)
              </span>
            )}
          </div>
          <div className="pane-b">
            <div className="row" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {s.clock.paused ? (
                <button className="btn primary" onClick={() => send({ type: 'resume' })}>
                  Verder
                </button>
              ) : (
                <button className="btn primary" onClick={() => send({ type: 'pause' })}>
                  Pauze
                </button>
              )}
              <span className="seg">
                {[1, 2, 4, 6].map((f) => (
                  <button
                    key={f}
                    className={s.clock.factor === f ? 'on' : ''}
                    onClick={() => send({ type: 'factor', factor: f })}
                  >
                    {f}x
                  </button>
                ))}
              </span>
              <label className="chk">
                <input
                  type="checkbox"
                  checked={s.answerKey}
                  onChange={(e) => send({ type: 'answerKey', on: e.target.checked })}
                />{' '}
                Antwoordsleutel in de dienst
              </label>
            </div>
            <div className="muted small" style={{ marginTop: 8 }}>
              {s.pendingInjects} injects nog te komen.{' '}
              {s.shiftClosed ? 'Dienst is overgedragen.' : ''}
            </div>
            <div className="pane-sub">Chatbericht inbrengen</div>
            <div className="form">
              <select
                className="select"
                value={channel}
                onChange={(e) => setChannel(e.target.value as ChannelId)}
              >
                {CHANNELS.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
              <textarea
                className="textarea"
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Als de shift lead"
              />
              <button
                className="btn"
                onClick={() => {
                  if (!text.trim()) return
                  send({
                    type: 'inject',
                    inject: {
                      id: `t${Date.now().toString(36)}`,
                      kind: 'chat',
                      atMin: 0,
                      channel,
                      from: { role: 'lead' },
                      text: text.trim(),
                    },
                  })
                  setText('')
                }}
              >
                Versturen
              </button>
            </div>
            <div className="pane-sub">Observatienotitie</div>
            <textarea
              className="textarea"
              rows={6}
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
                send({ type: 'note', text: e.target.value })
              }}
              placeholder="Los van de score."
            />
          </div>
        </section>
        <section className="pane">
          <div className="pane-h">Journaal, laatste handelingen</div>
          <div className="pane-b scroll">
            {[...s.journal]
              .reverse()
              .filter((a) => a.kind !== 'window.open')
              .map((a) => (
                <div key={a.id} className="tl-row">
                  <span className="tnum">{localClock(a.at, false)}</span>
                  <div>
                    <span className="faint small">{a.kind}</span> {a.label}
                  </div>
                </div>
              ))}
          </div>
        </section>
      </div>
    </div>
  )
}
