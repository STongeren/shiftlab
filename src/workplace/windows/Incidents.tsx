// Incident queue and detail, like the portal: one row per incident, the detail
// beside it, every change a new row in SecurityIncident.
import { useMemo, useState } from 'react'
import type { Row } from '../../engine/generator'
import { Icon } from '../icons'
import {
  CLASSIFICATION_REASONS,
  RULE_NOTES,
  SEVERITY_ORDER,
  alertsOf,
  currentIncidents,
  incidentEntities,
  parseEntities,
  parseExtended,
  ruleForAlert,
  slaOf,
  type IncidentView,
} from '../incidents'
import { useNow, useSession, useWorkplace } from '../store'
import { Grid, KV, Left, Sev, Status, Utc, fitRows, type GridColumn } from '../ui'

const SEVERITIES = ['High', 'Medium', 'Low', 'Informational']

export function Incidents() {
  const session = useSession()
  const now = useNow()
  const version = useWorkplace((s) => s.incidentsVersion)
  const focus = useWorkplace((s) => s.incidentFocus)
  const focusIncident = useWorkplace((s) => s.focusIncident)
  const filter = useWorkplace((s) => s.incidentFilter)
  const setFilter = useWorkplace((s) => s.setIncidentFilter)
  const page = useWorkplace((s) => s.incidentPage)
  const setPage = useWorkplace((s) => s.setIncidentPage)
  const pulse = useWorkplace((s) => s.pulse)

  const all = useMemo(() => currentIncidents(session.dataset, now), [session, now, version])
  const rows = useMemo(() => {
    const me = session.player.upn
    const list =
      filter === 'open'
        ? all.filter((i) => i.status !== 'Closed')
        : filter === 'mine'
          ? all.filter((i) => i.ownerUpn === me)
          : all
    return [...list].sort((a, b) => {
      if (filter !== 'all') {
        const so = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
        if (so !== 0) return so
      }
      return b.created - a.created
    })
  }, [all, filter, session])

  const selected = focus !== null ? (all.find((i) => i.number === focus) ?? null) : null
  const counts = {
    open: all.filter((i) => i.status !== 'Closed').length,
    neu: all.filter((i) => i.status === 'New').length,
    high: all.filter((i) => i.status !== 'Closed' && i.severity === 'High').length,
    late: all.filter((i) => i.status !== 'Closed' && slaOf(i, now).breached).length,
  }

  const compact = selected !== null
  const columns: GridColumn<IncidentView>[] = [
    {
      key: 'sev',
      title: 'Severity',
      width: 104,
      render: (r) => <Sev value={r.severity} />,
      sort: (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
    },
    {
      key: 'n',
      title: 'ID',
      width: 60,
      render: (r) => <span className="tnum">{r.number}</span>,
      sort: (a, b) => a.number - b.number,
    },
    {
      key: 'title',
      title: 'Title',
      render: (r) => r.title,
      sort: (a, b) => a.title.localeCompare(b.title),
    },
    {
      key: 'status',
      title: 'Status',
      width: 76,
      render: (r) => <Status value={r.status} />,
      sort: (a, b) => a.status.localeCompare(b.status),
    },
    ...(compact
      ? []
      : ([
          {
            key: 'owner',
            title: 'Owner',
            width: 140,
            render: (r) => r.owner || <span className="faint">Unassigned</span>,
            sort: (a, b) => a.owner.localeCompare(b.owner),
          },
          {
            key: 'alerts',
            title: 'Alerts',
            width: 62,
            align: 'right',
            render: (r) => r.alertCount,
            sort: (a, b) => a.alertCount - b.alertCount,
          },
          { key: 'tactics', title: 'Tactics', width: 150, render: (r) => r.tactics.join(', ') },
          {
            key: 'first',
            title: 'First activity (UTC)',
            width: 150,
            render: (r) => <Utc ms={r.first} />,
            sort: (a, b) => a.first - b.first,
          },
          {
            key: 'last',
            title: 'Last activity (UTC)',
            width: 150,
            render: (r) => <Utc ms={r.last} />,
            sort: (a, b) => a.last - b.last,
          },
        ] as GridColumn<IncidentView>[])),
    {
      key: 'sla',
      title: 'SLA',
      width: 86,
      render: (r) => {
        const s = slaOf(r, now)
        return s.phase === 'done' ? <span className="faint">-</span> : <Left ms={s.left} />
      },
      sort: (a, b) => slaOf(a, now).left - slaOf(b, now).left,
    },
  ]

  return (
    <>
      <div className="h">
        <h1>Incidents</h1>
        <span className="sub">
          {counts.open} open, {counts.neu} new, {counts.high} high, {counts.late} over SLA
        </span>
        <span className="grow" />
        <span className="seg">
          <button className={filter === 'open' ? 'on' : ''} onClick={() => setFilter('open')}>
            Open
          </button>
          <button className={filter === 'mine' ? 'on' : ''} onClick={() => setFilter('mine')}>
            Mijn
          </button>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            Alle
          </button>
        </span>
      </div>
      <div
        className="cols"
        style={{ gridTemplateColumns: compact ? 'minmax(380px, 0.8fr) 1.2fr' : '1fr' }}
      >
        <Grid
          rows={rows}
          columns={columns}
          rowKey={(r) => `${r.number}-${pulse[`inc-${r.number}`] ?? 0}`}
          pageSize={fitRows(230)}
          page={page}
          onPage={setPage}
          onRow={(r) => focusIncident(r.number === focus ? null : r.number)}
          selected={(r) => r.number === focus}
          rowClass={(r) => (pulse[`inc-${r.number}`] ? 'flash' : '')}
          empty={
            filter === 'mine'
              ? 'Nog geen incidenten op jouw naam. Open er een en kies Toewijzen aan mij.'
              : 'Geen incidenten'
          }
        />
        {selected && <Detail inc={selected} onClose={() => focusIncident(null)} />}
      </div>
    </>
  )
}

function Detail({ inc, onClose }: { inc: IncidentView; onClose: () => void }) {
  const session = useSession()
  const now = useNow()
  const [tab, setTab] = useState<'overview' | 'alerts' | 'entities' | 'comments' | 'close'>(
    'overview',
  )
  const assign = useWorkplace((s) => s.assignToMe)
  const setSeverity = useWorkplace((s) => s.setIncidentSeverity)
  const setTicket = useWorkplace((s) => s.setTicket)
  const open = useWorkplace((s) => s.open)
  const openEntity = useWorkplace((s) => s.openEntity)
  const alerts = useMemo(() => alertsOf(session.dataset, inc, now), [session, inc, now])
  const entities = useMemo(() => incidentEntities(session.dataset, inc, now), [session, inc, now])
  const sla = slaOf(inc, now)
  const mine = inc.ownerUpn === session.player.upn

  return (
    <section className="pane">
      <div className="pane-h">
        <span className="tnum muted">Incident {inc.number}</span>
        <span
          style={{
            fontWeight: 600,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {inc.title}
        </span>
        <span className="grow" />
        {inc.status !== 'Closed' && !mine && (
          <button className="btn sm primary" onClick={() => assign(inc.number)}>
            Toewijzen aan mij
          </button>
        )}
        <button
          className="btn sm"
          onClick={() => {
            setTicket({ incident: inc.number })
            open('ticket')
          }}
        >
          <Icon.ticket size={13} /> Ticket
        </button>
        <button className="wp-iconbtn" onClick={onClose} title="Detail sluiten">
          <Icon.close size={13} />
        </button>
      </div>
      <div className="toolbar" style={{ padding: '6px 12px 0' }}>
        <span className="seg">
          {(
            [
              ['overview', 'Overzicht'],
              ['alerts', `Alerts (${alerts.length})`],
              ['entities', `Entiteiten (${entities.length})`],
              ['comments', `Opmerkingen (${inc.comments.length})`],
              ['close', inc.status === 'Closed' ? 'Gesloten' : 'Sluiten'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </span>
      </div>
      <div className="pane-b scroll">
        {tab === 'overview' && (
          <div style={{ display: 'grid', gap: 12 }}>
            <KV
              items={[
                [
                  'Severity',
                  inc.status === 'Closed' ? (
                    <Sev value={inc.severity} />
                  ) : (
                    <select
                      className="select"
                      aria-label="Severity"
                      style={{ height: 24 }}
                      value={inc.severity}
                      onChange={(e) => setSeverity(inc.number, e.target.value)}
                    >
                      {SEVERITIES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  ),
                ],
                ['Status', <Status value={inc.status} />],
                ['Owner', inc.owner || <span className="faint">Unassigned</span>],
                [
                  'SLA',
                  sla.phase === 'done' ? (
                    'afgerond'
                  ) : (
                    <>
                      <Left ms={sla.left} words />{' '}
                      <span className="muted">
                        ({sla.phase === 'triage' ? 'oppakken' : 'afronden'})
                      </span>
                    </>
                  ),
                ],
                ['Tactics', inc.tactics.join(', ') || '-'],
                ['Techniques', inc.techniques.join(', ') || '-'],
                ['First activity (UTC)', <Utc ms={inc.first} />],
                ['Last activity (UTC)', <Utc ms={inc.last} />],
                ['Created (UTC)', <Utc ms={inc.created} />],
                ['Last modified (UTC)', <Utc ms={inc.modified} />],
                ['Incident ID', <span className="mono small">{inc.id}</span>],
                ['Product', 'Azure Sentinel'],
              ]}
            />
            <div>
              <div className="muted small" style={{ marginBottom: 4 }}>
                Description
              </div>
              <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{inc.description}</div>
            </div>
            {inc.status === 'Closed' && (
              <KV
                items={[
                  ['Classification', inc.classification],
                  ['Reason', inc.reason],
                  ['Comment', inc.comment],
                  ['Closed (UTC)', <Utc ms={inc.closed ?? 0} />],
                ]}
                wrap
              />
            )}
            <div>
              <div className="muted small" style={{ marginBottom: 4 }}>
                Entities
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {entities.map((e) => (
                  <EntityChip
                    key={`${e.type}:${e.value}`}
                    type={e.type}
                    value={e.value}
                    onOpen={openEntity}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
        {tab === 'alerts' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {alerts.map((a) => (
              <AlertCard key={String(a.SystemAlertId)} alert={a} />
            ))}
            {alerts.length === 0 && (
              <span className="muted">De alerts zijn nog niet ingelezen.</span>
            )}
          </div>
        )}
        {tab === 'entities' && (
          <div className="grid" style={{ flex: 'none' }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 90 }}>Type</th>
                  <th>Value</th>
                  <th style={{ width: 120 }}>Watchlist</th>
                  <th style={{ width: 90 }} />
                </tr>
              </thead>
              <tbody>
                {entities.map((e) => {
                  const wl = Object.entries(session.dataset.world.watchlists)
                    .filter(([, items]) =>
                      items.some(
                        (i) =>
                          i.toLowerCase() === e.value.toLowerCase() ||
                          e.value.toLowerCase().startsWith(i.toLowerCase() + '@'),
                      ),
                    )
                    .map(([k]) => k)
                  const kind =
                    e.type === 'ip'
                      ? 'ip'
                      : e.type === 'host'
                        ? 'host'
                        : e.type === 'account' || e.type === 'mailbox'
                          ? 'account'
                          : null
                  return (
                    <tr
                      key={`${e.type}:${e.value}`}
                      onClick={() => kind && openEntity({ kind, value: e.value })}
                    >
                      <td>{e.label}</td>
                      <td className="mono">{e.value}</td>
                      <td>{wl.join(', ') || <span className="faint">-</span>}</td>
                      <td>{kind && <span className="link">Open</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {tab === 'comments' && <Comments inc={inc} />}
        {tab === 'close' && <CloseForm inc={inc} />}
      </div>
    </section>
  )
}

export function EntityChip({
  type,
  value,
  onOpen,
}: {
  type: string
  value: string
  onOpen: (r: { kind: 'account' | 'host' | 'ip'; value: string }) => void
}) {
  const kind =
    type === 'ip'
      ? 'ip'
      : type === 'host'
        ? 'host'
        : type === 'account' || type === 'mailbox'
          ? 'account'
          : null
  return (
    <button
      className={`chip${kind ? '' : ' static'}`}
      onClick={() => kind && onOpen({ kind, value })}
      title={kind ? 'Entity page openen' : type}
    >
      <span className="faint" style={{ marginRight: 5 }}>
        {type}
      </span>
      {value}
    </button>
  )
}

function AlertCard({ alert }: { alert: Row }) {
  const [showRule, setShowRule] = useState(false)
  const rule = ruleForAlert(alert)
  const openInLogs = useWorkplace((s) => s.openInLogs)
  const openEntity = useWorkplace((s) => s.openEntity)
  const ents = parseEntities(alert)
  const ext = parseExtended(alert)
  const notes = rule ? RULE_NOTES[rule.id] : undefined
  return (
    <div
      style={{
        border: '1px solid var(--line)',
        borderRadius: 2,
        padding: '8px 10px',
        background: 'var(--bg)',
      }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
        <Sev value={String(alert.AlertSeverity)} />
        <b>{String(alert.AlertName)}</b>
        <span className="grow" />
        <span className="muted small">
          <Utc ms={Number(alert.StartTime)} /> tot <Utc ms={Number(alert.EndTime)} />
        </span>
      </div>
      <div
        style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: 'var(--text-2)', marginBottom: 6 }}
      >
        {String(alert.Description ?? '')}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
        {ents.map((e) => (
          <EntityChip
            key={`${e.type}:${e.value}`}
            type={e.type}
            value={e.value}
            onOpen={openEntity}
          />
        ))}
      </div>
      {ext.length > 0 && <KV items={ext.map(([k, v]) => [k, v] as [string, string])} wrap />}
      <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
        {String(alert.ProductName ?? 'Azure Sentinel') === 'Azure Sentinel' && (
          <button className="btn sm" onClick={() => setShowRule((v) => !v)}>
            {showRule ? 'Regel verbergen' : 'Analytics rule'}
          </button>
        )}
        {rule && (
          <button className="btn sm" onClick={() => openInLogs(rule.query, '4h')}>
            <Icon.logs size={12} /> Open query in Logs
          </button>
        )}
        <span className="grow" />
        <span className="faint small mono">{String(alert.SystemAlertId).slice(0, 8)}</span>
      </div>
      {showRule && rule && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
          <KV
            items={[
              ['Rule', `${rule.name} (${rule.id})`],
              ['Severity', rule.severity],
              ['Tactics', rule.tactics.join(', ')],
              ['Threshold', notes?.threshold ?? '-'],
              ['Schedule', notes?.schedule ?? '-'],
              ['Description', rule.description],
            ]}
            wrap
          />
          <pre
            className="mono"
            style={{
              whiteSpace: 'pre-wrap',
              background: 'var(--bg-2)',
              border: '1px solid var(--line)',
              padding: '6px 8px',
              borderRadius: 2,
            }}
          >
            {rule.query}
          </pre>
        </div>
      )}
      {showRule && !rule && (
        <div className="muted small" style={{ marginTop: 6 }}>
          Deze alert komt niet van een geplande regel.
        </div>
      )}
    </div>
  )
}

function Comments({ inc }: { inc: IncidentView }) {
  const [text, setText] = useState('')
  const add = useWorkplace((s) => s.addIncidentComment)
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {inc.comments.length === 0 && <span className="muted">Nog geen opmerkingen.</span>}
      {inc.comments.map((c, i) => (
        <div key={i} style={{ borderLeft: '2px solid var(--line-2)', paddingLeft: 10 }}>
          <div className="small muted">
            <b style={{ color: 'var(--text-2)', fontWeight: 500 }}>{c.author}</b> <Utc ms={c.at} />
          </div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{c.text}</div>
        </div>
      ))}
      <div style={{ display: 'grid', gap: 6 }}>
        <textarea
          className="textarea"
          rows={3}
          placeholder="Opmerking bij het incident. Wat heb je gezien, wat heb je gedaan."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div>
          <button
            className="btn primary sm"
            disabled={!text.trim()}
            onClick={() => {
              add(inc.number, text)
              setText('')
            }}
          >
            Opmerking toevoegen
          </button>
        </div>
      </div>
    </div>
  )
}

function CloseForm({ inc }: { inc: IncidentView }) {
  const [cls, setCls] = useState('')
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const close = useWorkplace((s) => s.closeIncident)
  const reopen = useWorkplace((s) => s.reopenIncident)
  if (inc.status === 'Closed')
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <KV
          items={[
            ['Classification', inc.classification],
            ['Reason', inc.reason],
            ['Comment', inc.comment],
            ['Closed (UTC)', <Utc ms={inc.closed ?? 0} />],
            ['By', inc.ownerUpn || '-'],
          ]}
          wrap
        />
        <div>
          <button className="btn sm" onClick={() => reopen(inc.number)}>
            Heropenen
          </button>
        </div>
      </div>
    )
  const reasons = CLASSIFICATION_REASONS[cls] ?? []
  return (
    <div className="form">
      <label>
        <span className="req">Classification</span>
        <select
          className="select"
          value={cls}
          onChange={(e) => {
            setCls(e.target.value)
            setReason(CLASSIFICATION_REASONS[e.target.value]?.[0]?.value ?? '')
          }}
        >
          <option value="">Select classification</option>
          <option value="TruePositive">True Positive</option>
          <option value="BenignPositive">Benign Positive</option>
          <option value="FalsePositive">False Positive</option>
        </select>
      </label>
      <label>
        <span className="req">Reason</span>
        <select
          className="select"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={!cls}
        >
          {reasons.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="req">Comment</span>
        <textarea
          className="textarea"
          rows={4}
          placeholder="Waarom deze classificatie. Wat heb je gecontroleerd, met wie heb je afgestemd."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <div>
        <button
          className="btn primary"
          disabled={!cls || !comment.trim()}
          onClick={() => close(inc.number, cls, reason, comment)}
        >
          Close incident
        </button>
        <span className="muted small" style={{ marginLeft: 10 }}>
          Sluiten kan alleen met classificatie en reden.
        </span>
      </div>
    </div>
  )
}
