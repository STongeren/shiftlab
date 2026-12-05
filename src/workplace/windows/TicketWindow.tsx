// The ticket: fixed fields, each free text. Evidence is the list of bookmarks.
// "Beperkte kring" marks an insider case: no names in the ordinary ticket.
import { useEffect, useMemo } from 'react'
import { localClock } from '../../engine/clock'
import { formatDatetime } from '../../engine/kql'
import { Icon } from '../icons'
import { currentIncidents, focusedOpen } from '../incidents'
import type { Classification, Priority, TicketStatus } from '../model'
import { useNow, useSession, useWorkplace } from '../store'

const FIELDS: {
  key: 'who' | 'what' | 'when' | 'where' | 'impact' | 'nextStep'
  label: string
  hint: string
  rows: number
}[] = [
  {
    key: 'who',
    label: 'Wie',
    hint: 'Accounts, hosts, IP-adressen, klantnummers. Bij een insider geen naam hier.',
    rows: 2,
  },
  { key: 'what', label: 'Wat', hint: 'Wat er technisch gebeurde, in volgorde.', rows: 4 },
  {
    key: 'when',
    label: 'Wanneer',
    hint: 'Eerste en laatste gebeurtenis in UTC, en het moment van kennisneming.',
    rows: 2,
  },
  { key: 'where', label: 'Waar', hint: 'Systemen, locaties, kanalen.', rows: 2 },
  {
    key: 'impact',
    label: 'Impact',
    hint: 'Nu en verwacht: accounts, klanten, diensten, gegevens.',
    rows: 3,
  },
  { key: 'nextStep', label: 'Volgende stap', hint: 'Wie doet wat, wanneer.', rows: 2 },
]

export function TicketWindow() {
  const session = useSession()
  const now = useNow()
  const ticket = useWorkplace((s) => s.ticket)
  const setTicket = useWorkplace((s) => s.setTicket)
  const save = useWorkplace((s) => s.saveTicket)
  const bookmarks = useWorkplace((s) => s.bookmarks)
  const removeBookmark = useWorkplace((s) => s.removeBookmark)
  const openInLogs = useWorkplace((s) => s.openInLogs)
  const version = useWorkplace((s) => s.incidentsVersion)
  const pulse = useWorkplace((s) => s.pulse)
  const incidents = useMemo(() => currentIncidents(session.dataset, now), [session, now, version])
  const focus = useWorkplace((s) => s.incidentFocus)
  // a new ticket starts on the incident the analyst is looking at
  useEffect(() => {
    const n = focusedOpen(focus, incidents)
    if (useWorkplace.getState().ticket.incident === null && n !== '') setTicket({ incident: n })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])
  const evidence = ticket.evidence
    .map((id) => bookmarks.find((b) => b.id === id))
    .filter((b): b is NonNullable<typeof b> => !!b)
  const filled = FIELDS.filter((f) => ticket[f.key].trim()).length

  return (
    <>
      <div className="h">
        <h1>Ticket</h1>
        <span className="sub">
          {filled} van {FIELDS.length} velden, {evidence.length} bewijsstukken
          {ticket.savedAt
            ? `, opgeslagen ${localClock(ticket.savedAt, false)}`
            : ', nog niet opgeslagen'}
        </span>
        <span className="grow" />
        {ticket.restricted && (
          <span
            className="chip static"
            style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
          >
            <Icon.lock size={11} style={{ marginRight: 4 }} /> beperkte kring
          </span>
        )}
        {pulse['ticket-saved'] ? (
          <span key={pulse['ticket-saved']} className="saved-mark">
            Opgeslagen
          </span>
        ) : null}
        <button className="btn primary" onClick={save}>
          Opslaan
        </button>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '1.3fr 1fr' }}>
        <section className="pane">
          <div className="pane-b scroll">
            <div className="form">
              <div
                className="row"
                style={{ gridTemplateColumns: 'minmax(0, 1fr) 80px 130px 150px' }}
              >
                <label>
                  <span>Incident</span>
                  <select
                    className="select"
                    value={ticket.incident ?? ''}
                    onChange={(e) =>
                      setTicket({ incident: e.target.value === '' ? null : Number(e.target.value) })
                    }
                  >
                    <option value="">Geen incident (eigen waarneming)</option>
                    {incidents
                      .filter((i) => i.status !== 'Closed' || i.number === ticket.incident)
                      .map((i) => (
                        <option key={i.number} value={i.number}>
                          {i.number} {i.title}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  <span>Prioriteit</span>
                  <select
                    className="select"
                    value={ticket.priority}
                    onChange={(e) => setTicket({ priority: e.target.value as Priority })}
                  >
                    <option value="">-</option>
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                    <option value="P4">P4</option>
                  </select>
                </label>
                <label>
                  <span>Status</span>
                  <select
                    className="select"
                    value={ticket.status}
                    onChange={(e) => setTicket({ status: e.target.value as TicketStatus })}
                  >
                    {(['Open', 'In behandeling', 'Wacht op', 'Gesloten'] as TicketStatus[]).map(
                      (s) => (
                        <option key={s}>{s}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  <span>Classificatie</span>
                  <select
                    className="select"
                    value={ticket.classification}
                    onChange={(e) =>
                      setTicket({ classification: e.target.value as Classification })
                    }
                  >
                    <option value="">-</option>
                    <option value="TruePositive">True Positive</option>
                    <option value="BenignPositive">Benign Positive</option>
                    <option value="FalsePositive">False Positive</option>
                  </select>
                </label>
              </div>
              {FIELDS.map((f) => (
                <label key={f.key}>
                  <span>
                    <b>{f.label}</b> <span className="faint">{f.hint}</span>
                  </span>
                  <textarea
                    className="textarea"
                    rows={f.rows}
                    value={ticket[f.key]}
                    onChange={(e) => setTicket({ [f.key]: e.target.value })}
                  />
                </label>
              ))}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={ticket.restricted}
                  onChange={(e) => setTicket({ restricted: e.target.checked })}
                />
                <span>
                  <b>Beperkte kring</b>{' '}
                  <span className="faint">
                    insider of personeelszaak: geen naam in dit ticket, alleen rol en locatie. Naam
                    gaat naar fraudedesk en shift lead.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </section>
        <section className="pane">
          <div className="pane-h">
            <span>Bewijs</span>
            <span className="muted small">bookmarks uit Logs</span>
            <span className="grow" />
            <button
              className="btn ghost sm"
              onClick={() => openInLogs(useWorkplace.getState().logs.query)}
            >
              <Icon.logs size={12} /> Logs
            </button>
          </div>
          <div className="pane-b scroll">
            {evidence.length === 0 && (
              <div className="muted small">
                Nog geen bewijs. Draai een query in Logs en kies Bookmark row of Bookmark query.
                Elke bookmark komt hier.
              </div>
            )}
            {evidence.map((b, i) => (
              <div
                key={b.id}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 2,
                  padding: '6px 8px',
                  marginBottom: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className="muted small tnum">{i + 1}</span>
                  <span className="chip static">
                    {b.kind === 'row' ? `rij uit ${b.table ?? 'query'}` : 'query'}
                  </span>
                  <span className="small muted">{formatDatetime(b.at).slice(11, 19)} UTC</span>
                  <span className="grow" />
                  <button
                    className="btn ghost sm"
                    onClick={() => openInLogs(b.query)}
                    title="Query opnieuw openen"
                  >
                    Open
                  </button>
                  <button
                    className="wp-iconbtn"
                    onClick={() => removeBookmark(b.id)}
                    title="Verwijderen"
                  >
                    <Icon.close size={12} />
                  </button>
                </div>
                {b.note && <div style={{ marginTop: 4 }}>{b.note}</div>}
                {b.row ? (
                  <div
                    className="mono small"
                    style={{
                      marginTop: 4,
                      color: 'var(--text-2)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                      maxHeight: 72,
                      overflow: 'hidden',
                    }}
                  >
                    {Object.entries(b.row)
                      .filter(([k]) => k !== '_IngestionTime')
                      .slice(0, 8)
                      .map(
                        ([k, v]) =>
                          `${k}=${typeof v === 'object' ? JSON.stringify(v) : k === 'TimeGenerated' && typeof v === 'number' ? formatDatetime(v).slice(0, 19) : String(v)}`,
                      )
                      .join('  ')}
                  </div>
                ) : (
                  <pre
                    className="mono small"
                    style={{
                      marginTop: 4,
                      whiteSpace: 'pre-wrap',
                      color: 'var(--text-2)',
                      maxHeight: 72,
                      overflow: 'hidden',
                    }}
                  >
                    {b.query}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
