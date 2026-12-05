// Chat with channels. Free text gets a short confirmation; the structured
// actions (escalate, ask help, give status, request to fraud desk or NOC) are
// what the colleagues and the grader read.
import { useEffect, useMemo, useRef, useState } from 'react'
import { localClock } from '../../engine/clock'
import { currentIncidents, focusedOpen } from '../incidents'
import { CHANNELS, type ActionKind, type StructuredAction } from '../model'
import { useNow, useSession, useWorkplace } from '../store'

const ACTIONS: {
  kind: ActionKind
  label: string
  channels: string[]
  subtypes?: [string, string][]
  targetLabel?: string
}[] = [
  { kind: 'escalate', label: 'Escaleren', channels: ['soc', 'cert'] },
  { kind: 'help', label: 'Hulp vragen', channels: ['soc'] },
  { kind: 'status', label: 'Status geven', channels: ['soc', 'cert'] },
  {
    kind: 'fraud-request',
    label: 'Verzoek fraudedesk',
    channels: ['fraudedesk'],
    subtypes: [
      ['crm', 'CRM-detail'],
      ['sim', 'SIM-historie'],
      ['block', 'Nummer blokkeren voor wijzigingen'],
    ],
    targetLabel: 'Msisdn of klantnummer',
  },
  {
    kind: 'noc-request',
    label: 'Verzoek NOC',
    channels: ['noc', 'noc-change'],
    subtypes: [
      ['block-ip', 'IP blokkeren op de firewall'],
      ['isolate', 'Host isoleren'],
      ['change', 'Change opvragen'],
    ],
    targetLabel: 'IP, host of changenummer',
  },
  {
    kind: 'it-request',
    label: 'Verzoek IT-beheer',
    channels: ['servicedesk'],
    subtypes: [
      ['revoke', 'Sessies intrekken en wachtwoord resetten'],
      ['inbox-rule', 'Postvakregel verwijderen'],
      ['purge', 'Mail uit alle postvakken halen'],
      ['block-sender', 'Afzender of domein blokkeren'],
      ['app-consent', 'App-toestemming intrekken en app uitschakelen'],
    ],
    targetLabel: 'Account, afzender, domein of app',
  },
]

export function ChatWindow() {
  const session = useSession()
  const now = useNow()
  const messages = useWorkplace((s) => s.messages)
  const channel = useWorkplace((s) => s.activeChannel)
  const setChannel = useWorkplace((s) => s.setChannel)
  const unread = useWorkplace((s) => s.unread)
  const send = useWorkplace((s) => s.sendChat)
  const version = useWorkplace((s) => s.incidentsVersion)
  const focus = useWorkplace((s) => s.incidentFocus)
  const [text, setText] = useState('')
  const [mode, setMode] = useState<ActionKind | null>(null)
  const [incident, setIncident] = useState<number | ''>('')
  const [subtype, setSubtype] = useState('')
  const [target, setTarget] = useState('')
  const logRef = useRef<HTMLDivElement>(null)

  const list = useMemo(
    () => messages.filter((m) => m.channel === channel).sort((a, b) => a.at - b.at),
    [messages, channel],
  )
  const open = useMemo(
    () => currentIncidents(session.dataset, now).filter((i) => i.status !== 'Closed'),
    [session, now, version],
  )
  const people = session.roster.byChannel[channel] ?? []
  const actions = ACTIONS.filter((a) => a.channels.includes(channel))
  const current = ACTIONS.find((a) => a.kind === mode)

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [list.length, channel])

  const submit = () => {
    if (mode && current) {
      const a: StructuredAction = {
        kind: mode,
        incident: incident === '' ? null : Number(incident),
        subtype: subtype || current.subtypes?.[0]?.[0] || '',
        target: target.trim(),
        text: text.trim(),
      }
      if (
        (current.targetLabel && !a.target) ||
        ((mode === 'escalate' || mode === 'status' || mode === 'help') && !a.text)
      )
        return
      send('', a)
    } else {
      if (!text.trim()) return
      send(text, null)
    }
    setText('')
    setTarget('')
  }

  return (
    <>
      <div className="h">
        <h1>Chat</h1>
        <span className="sub">
          #{CHANNELS.find((c) => c.id === channel)?.name}:{' '}
          {CHANNELS.find((c) => c.id === channel)?.topic}
        </span>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '200px 1fr' }}>
        <section className="pane">
          <div className="pane-h">Kanalen</div>
          <div className="kb-nav" style={{ padding: '4px 0' }}>
            {CHANNELS.map((c) => (
              <button
                key={c.id}
                className={c.id === channel ? 'on' : ''}
                onClick={() => setChannel(c.id)}
                style={{ display: 'flex', gap: 6 }}
              >
                <span style={{ flex: 1 }}>#{c.name}</span>
                {unread[c.id] ? (
                  <span
                    className="badge"
                    style={{
                      background: 'var(--accent-2)',
                      color: 'var(--on-accent)',
                      borderRadius: 9,
                      padding: '0 6px',
                      fontSize: 11,
                      minWidth: 18,
                      textAlign: 'center',
                    }}
                  >
                    {unread[c.id]}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div
            style={{ marginTop: 'auto', padding: '8px 12px', borderTop: '1px solid var(--line)' }}
          >
            <div className="faint small" style={{ marginBottom: 4 }}>
              In dit kanaal
            </div>
            {people.map((p) => (
              <div key={p.upn} className="small" style={{ padding: '2px 0' }}>
                <b style={{ fontWeight: 500 }}>{p.name}</b>
                <div className="muted">{p.role}</div>
              </div>
            ))}
          </div>
        </section>
        <section className="pane">
          <div className="chat-log" ref={logRef}>
            {list.map((m) => (
              <div key={m.id} className={`msg${m.me ? ' me' : ''}`}>
                <span className="t">{localClock(m.at, false)}</span>
                <div>
                  <span className="who">{m.from}</span>
                  {m.action ? (
                    <div className="act">{m.text}</div>
                  ) : (
                    <span className="body">{m.text}</span>
                  )}
                </div>
              </div>
            ))}
            {list.length === 0 && <div className="empty">Nog niets in dit kanaal.</div>}
          </div>
          <div
            style={{
              borderTop: '1px solid var(--line)',
              padding: '8px 12px',
              display: 'grid',
              gap: 6,
            }}
          >
            <div className="toolbar" style={{ margin: 0 }}>
              <span className="seg">
                <button className={mode === null ? 'on' : ''} onClick={() => setMode(null)}>
                  Bericht
                </button>
                {actions.map((a) => (
                  <button
                    key={a.kind}
                    className={mode === a.kind ? 'on' : ''}
                    onClick={() => {
                      setMode(a.kind)
                      setSubtype(a.subtypes?.[0]?.[0] ?? '')
                      // a request is usually about the incident on screen
                      if (incident === '') setIncident(focusedOpen(focus, open))
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </span>
              {mode && (
                <>
                  <select
                    className="select"
                    aria-label="Incident"
                    value={incident}
                    onChange={(e) =>
                      setIncident(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    style={{ flex: '0 1 240px', minWidth: 0 }}
                  >
                    <option value="">Zonder incident</option>
                    {open.map((i) => (
                      <option key={i.number} value={i.number}>
                        {i.number} {i.title}
                      </option>
                    ))}
                  </select>
                  {current?.subtypes && (
                    <select
                      className="select"
                      aria-label="Soort verzoek"
                      value={subtype}
                      onChange={(e) => setSubtype(e.target.value)}
                      style={{ flex: '0 1 auto', minWidth: 0 }}
                    >
                      {current.subtypes.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {/* the target sits on its own line: an address or a sender domain is long */}
              {current?.targetLabel && (
                <input
                  className="input"
                  style={{ flex: '1 1 260px', minWidth: 180 }}
                  placeholder={current.targetLabel}
                  aria-label={current.targetLabel}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submit()}
                />
              )}
              <input
                className="input"
                style={{ flex: '2 1 240px' }}
                placeholder={
                  mode === 'escalate'
                    ? 'Wat is er aan de hand en waarom escaleer je (wie, wat, wanneer, waar, impact)'
                    : mode === 'help'
                      ? 'Waar loop je op vast'
                      : mode === 'status'
                        ? 'Korte status'
                        : mode
                          ? 'Toelichting (optioneel)'
                          : `Bericht in #${CHANNELS.find((c) => c.id === channel)?.name}`
                }
                aria-label={mode ? 'Toelichting' : 'Bericht'}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
              <button className="btn primary" onClick={submit}>
                {mode ? ACTIONS.find((a) => a.kind === mode)?.label : 'Verstuur'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
