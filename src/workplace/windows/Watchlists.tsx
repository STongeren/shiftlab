// Watchlists: readable here, queryable with _GetWatchlist('Alias') in Logs.
import { useMemo, useState } from 'react'
import { Icon } from '../icons'
import { useNow, useSession, useWorkplace } from '../store'
import { Grid, Utc, fitRows, type GridColumn } from '../ui'

interface Item {
  key: string
  updated: number
  fields: Record<string, string>
}

export function Watchlists() {
  const session = useSession()
  const now = useNow()
  const openInLogs = useWorkplace((s) => s.openInLogs)
  const openEntity = useWorkplace((s) => s.openEntity)
  const [alias, setAlias] = useState('Admins')
  const [search, setSearch] = useState('')

  const lists = useMemo(() => {
    const rows = session.dataset.table('Watchlist').window(session.dataset.rangeStart, now + 1, now)
    const by = new Map<string, { name: string; items: Item[] }>()
    for (const r of rows) {
      const a = String(r.WatchlistAlias)
      let l = by.get(a)
      if (!l) by.set(a, (l = { name: String(r.WatchlistName), items: [] }))
      const item = (r.WatchlistItem ?? {}) as Record<string, unknown>
      l.items.push({
        key: String(r.SearchKey),
        updated: Number(r.LastUpdatedTimeUTC),
        fields: Object.fromEntries(
          Object.entries(item).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]),
        ),
      })
    }
    return by
  }, [session, now])

  const current = lists.get(alias)
  const fields = useMemo(() => {
    const f: string[] = []
    for (const it of current?.items ?? [])
      for (const k of Object.keys(it.fields)) if (!f.includes(k)) f.push(k)
    return f
  }, [current])
  const items = useMemo(() => {
    const s = search.trim().toLowerCase()
    const all = current?.items ?? []
    return s
      ? all.filter(
          (it) =>
            it.key.toLowerCase().includes(s) ||
            Object.values(it.fields).some((v) => v.toLowerCase().includes(s)),
        )
      : all
  }, [current, search])

  const kindFor = (a: string) => (a === 'Scanners' ? 'ip' : 'account') as 'ip' | 'account'
  const columns: GridColumn<Item>[] = [
    {
      key: 'SearchKey',
      title: 'SearchKey',
      width: 240,
      render: (r) => <span className="mono">{r.key}</span>,
      sort: (a, b) => a.key.localeCompare(b.key),
    },
    ...fields.map((f) => ({
      key: f,
      title: f,
      render: (r: Item) => r.fields[f] ?? '',
      sort: (a: Item, b: Item) => (a.fields[f] ?? '').localeCompare(b.fields[f] ?? ''),
    })),
    {
      key: 'LastUpdatedTimeUTC',
      title: 'LastUpdatedTimeUTC',
      width: 170,
      render: (r) => <Utc ms={r.updated} />,
      sort: (a, b) => a.updated - b.updated,
    },
  ]

  return (
    <>
      <div className="h">
        <h1>Watchlists</h1>
        <span className="sub">In een query: _GetWatchlist('{alias}') of de tabel Watchlist</span>
      </div>
      <div className="cols" style={{ gridTemplateColumns: '240px 1fr' }}>
        <section className="pane">
          <div className="pane-h">Lijsten</div>
          <div className="kb-nav" style={{ padding: '4px 0' }}>
            {[...lists.entries()].map(([a, l]) => (
              <button
                key={a}
                className={a === alias ? 'on' : ''}
                onClick={() => setAlias(a)}
                style={{ display: 'flex', gap: 8 }}
              >
                <span style={{ flex: 1 }}>
                  {a}
                  <div className="faint small">{l.name}</div>
                </span>
                <span className="muted tnum">{l.items.length}</span>
              </button>
            ))}
          </div>
        </section>
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div className="toolbar">
            <input
              className="input"
              style={{ width: 280 }}
              placeholder="Zoeken in deze lijst"
              aria-label="Zoeken in deze lijst"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <span className="grow" />
            <button
              className="btn"
              onClick={() =>
                openInLogs(
                  `_GetWatchlist('${alias}')\n| project SearchKey, ${fields.join(', ')}, LastUpdatedTimeUTC`,
                  '7d',
                )
              }
            >
              <Icon.logs size={12} /> Open in Logs
            </button>
            <button
              className="btn"
              onClick={() =>
                openInLogs(
                  alias === 'Scanners'
                    ? `SecurityEvent\n| where TimeGenerated > ago(24h) and EventID == 4625\n| where IpAddress in (_GetWatchlist('Scanners') | project SearchKey)\n| summarize Attempts = count() by IpAddress, Computer`
                    : alias === 'VIP'
                      ? `SigninLogs\n| where TimeGenerated > ago(24h)\n| where UserPrincipalName in (_GetWatchlist('VIP') | project SearchKey)\n| summarize Signins = count(), Failures = countif(ResultType != "0"), Countries = make_set(Location) by UserPrincipalName`
                      : `SecurityEvent\n| where TimeGenerated > ago(24h) and EventID == 4624\n| where TargetUserName in (_GetWatchlist('${alias}') | project SearchKey)\n| summarize Logons = count(), Hosts = make_set(Computer, 10) by TargetUserName, LogonType`,
                  '24h',
                )
              }
            >
              Voorbeeldquery met deze lijst
            </button>
          </div>
          <Grid
            rows={items}
            columns={columns}
            rowKey={(r) => r.key}
            pageSize={fitRows(236)}
            onRow={(r) => openEntity({ kind: kindFor(alias), value: r.key })}
            empty="Geen items"
          />
        </div>
      </div>
    </>
  )
}
