// Entity page for an account, host or IP: facts, first and last activity,
// related alerts and incidents, and two tables with an Open in Logs link.
import { useMemo, useState } from 'react'
import { formatDatetime, formatTimespan, type KValue } from '../../engine/kql'
import { entitySummary, guessKind } from '../entities'
import { Icon } from '../icons'
import { alertsMentioning, incidentsForAlerts } from '../incidents'
import type { EntityKind } from '../model'
import { useNow, useSession, useWorkplace } from '../store'
import { KV, Pane, Sev, Status, Tile, Utc } from '../ui'

export function EntityPage() {
  const session = useSession()
  const now = useNow()
  const focus = useWorkplace((s) => s.entityFocus)
  const history = useWorkplace((s) => s.entityHistory)
  const openEntity = useWorkplace((s) => s.openEntity)
  const openInLogs = useWorkplace((s) => s.openInLogs)
  const focusIncident = useWorkplace((s) => s.focusIncident)
  const open = useWorkplace((s) => s.open)
  const version = useWorkplace((s) => s.incidentsVersion)
  const [kind, setKind] = useState<EntityKind>('account')
  const [value, setValue] = useState('')

  const summary = useMemo(
    () => (focus ? entitySummary(session.dataset, focus, now) : null),
    [session, focus, Math.floor(now / 60_000)],
  )
  const alerts = useMemo(
    () => (focus ? alertsMentioning(session.dataset, focus.value.split('@')[0], now) : []),
    [session, focus, now, version],
  )
  const incidents = useMemo(
    () =>
      incidentsForAlerts(session.dataset, new Set(alerts.map((a) => String(a.SystemAlertId))), now),
    [session, alerts, now],
  )

  const submit = () => {
    const v = value.trim()
    if (!v) return
    openEntity({ kind, value: v })
    setValue('')
  }

  return (
    <>
      <div className="h">
        <h1>Entities</h1>
        <span className="sub">
          account, host of IP. Alles hier komt uit dezelfde tabellen als in Logs.
        </span>
      </div>
      <div className="toolbar">
        <select
          className="select"
          value={kind}
          onChange={(e) => setKind(e.target.value as EntityKind)}
        >
          <option value="account">Account</option>
          <option value="host">Host</option>
          <option value="ip">IP</option>
        </select>
        <input
          className="input"
          style={{ width: 320 }}
          placeholder="upn, adm-naam, hostnaam of IP"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setKind(guessKind(e.target.value))
          }}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <button className="btn primary" onClick={submit} disabled={!value.trim()}>
          <Icon.search size={12} /> Open
        </button>
        <span className="sep" />
        {history.slice(0, 8).map((h) => (
          <button
            key={`${h.kind}:${h.value}`}
            className="chip"
            onClick={() => openEntity(h)}
            title={h.kind}
          >
            {h.value}
          </button>
        ))}
      </div>
      {!summary || !focus ? (
        <div className="grid">
          <div className="empty">
            Kies een entiteit, of klik op een entiteit in een incident of alert.
          </div>
        </div>
      ) : (
        <>
          <div className="h" style={{ marginBottom: 6 }}>
            <span className="muted small">{focus.kind}</span>
            <h1 style={{ fontSize: 16 }} className="mono">
              {focus.value}
            </h1>
            {summary.watchlists.map((w) => (
              <span key={w} className="chip static" title="Staat op deze watchlist">
                <Icon.watchlist size={11} style={{ marginRight: 4 }} /> {w}
              </span>
            ))}
            <span className="grow" />
            <button
              className="btn sm"
              onClick={() =>
                openInLogs(
                  focus.kind === 'account'
                    ? `SigninLogs\n| where UserPrincipalName =~ "${focus.value.includes('@') ? focus.value : focus.value + '@noordkabel.example'}"\n| sort by TimeGenerated desc`
                    : focus.kind === 'host'
                      ? `SecurityEvent\n| where Computer startswith "${focus.value.split('.')[0]}"\n| sort by TimeGenerated desc`
                      : `union SigninLogs, CommonSecurityLog, SecurityEvent, DnsEvents\n| where IPAddress == "${focus.value}" or SourceIP == "${focus.value}" or DestinationIP == "${focus.value}" or IpAddress == "${focus.value}" or ClientIP == "${focus.value}"\n| sort by TimeGenerated desc`,
                  '24h',
                )
              }
            >
              <Icon.logs size={12} /> Alles in Logs
            </button>
          </div>
          <div className="tiles">
            <Tile
              value={summary.first ? <Utc ms={summary.first} /> : '-'}
              label="Eerste activiteit (bereik)"
            />
            <Tile
              value={summary.last ? <Utc ms={summary.last} /> : '-'}
              label="Laatste activiteit"
            />
            <Tile value={summary.events.toLocaleString('nl-NL')} label="Gebeurtenissen" />
            <Tile value={alerts.length} label="Alerts met deze entiteit" />
            <Tile
              value={incidents.filter((i) => i.status !== 'Closed').length}
              label="Open incidenten"
            />
          </div>
          <div className="cols" style={{ gridTemplateColumns: '300px 1fr 1fr' }}>
            <Pane
              title={
                focus.kind === 'account'
                  ? 'Entra ID en HR'
                  : focus.kind === 'host'
                    ? 'CMDB'
                    : 'Netwerk'
              }
              scroll
            >
              <KV items={summary.facts} wrap />
              {incidents.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="muted small" style={{ marginBottom: 4 }}>
                    Incidenten
                  </div>
                  {incidents.slice(0, 8).map((i) => (
                    <div
                      key={i.number}
                      style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0' }}
                    >
                      <Sev value={i.severity} />
                      <button
                        className="link tnum"
                        onClick={() => {
                          focusIncident(i.number)
                          open('incidents')
                        }}
                      >
                        {i.number}
                      </button>
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {i.title}
                      </span>
                      <Status value={i.status} />
                    </div>
                  ))}
                </div>
              )}
            </Pane>
            {summary.tables.map((t) => (
              <Pane
                key={t.title}
                title={t.title}
                right={
                  <button className="btn ghost sm" onClick={() => openInLogs(t.query, '7d')}>
                    <Icon.logs size={12} /> Logs
                  </button>
                }
              >
                <MiniTable columns={t.result.columns} rows={t.result.rows} />
              </Pane>
            ))}
          </div>
        </>
      )}
    </>
  )
}

function MiniTable({
  columns,
  rows,
}: {
  columns: { name: string; type: string }[]
  rows: Record<string, KValue>[]
}) {
  if (!rows.length) return <div className="muted small">Niets in het bereik.</div>
  const fmt = (v: KValue, type: string) =>
    v === null || v === undefined
      ? ''
      : type === 'datetime' && typeof v === 'number'
        ? formatDatetime(v).slice(0, 19).replace('T', ' ')
        : type === 'timespan' && typeof v === 'number'
          ? formatTimespan(v)
          : typeof v === 'object'
            ? JSON.stringify(v)
            : String(v)
  return (
    <div className="grid" style={{ border: 0, background: 'transparent' }}>
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.name}>{c.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ cursor: 'default' }}>
              {columns.map((c) => (
                <td
                  key={c.name}
                  title={fmt(r[c.name], c.type)}
                  className={c.type === 'long' ? 'num' : undefined}
                >
                  {fmt(r[c.name], c.type)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
