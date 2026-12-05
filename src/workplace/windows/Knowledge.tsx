// Knowledge base: playbooks, escalation matrix, contacts, Cbw and AVG cheat
// sheet with sources, KQL cheat sheet with Open in Logs, and the CMDB.
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { KB_DOCS, KB_GROUPS } from '../knowledge'
import { KQL_CHEATSHEET } from '../kqlCheatsheet'
import { useSession, useWorkplace } from '../store'
import { Grid, fitRows, type GridColumn } from '../ui'
import type { Host } from '../../engine/generator'

function renderBody(body: string): ReactNode {
  const lines = body.split('\n')
  const out: ReactNode[] = []
  let i = 0
  let key = 0
  while (i < lines.length) {
    const l = lines[i]
    if (l.startsWith('```')) {
      const code: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++])
      i++
      out.push(<pre key={key++}>{code.join('\n')}</pre>)
      continue
    }
    if (l.startsWith('# ')) {
      out.push(<h3 key={key++}>{l.slice(2)}</h3>)
      i++
      continue
    }
    if (l.startsWith('> ')) {
      out.push(
        <p key={key++} className="src">
          Bron: {l.slice(2)}
        </p>,
      )
      i++
      continue
    }
    if (l.startsWith('| ')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('| '))
        rows.push(
          lines[i++]
            .slice(2)
            .split(' | ')
            .map((c) => c.replace(/ \|$/, '')),
        )
      const [head, ...rest] = rows
      out.push(
        <table key={key++}>
          <thead>
            <tr>
              {head.map((h, k) => (
                <th key={k}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rest.map((r, k) => (
              <tr key={k}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }
    if (/^\d+\. /.test(l)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\. /.test(lines[i]))
        items.push(lines[i++].replace(/^\d+\. /, ''))
      out.push(
        <ol key={key++}>
          {items.map((it, k) => (
            <li key={k}>{it}</li>
          ))}
        </ol>,
      )
      continue
    }
    if (l.startsWith('- ')) {
      const items: string[] = []
      while (i < lines.length && lines[i].startsWith('- ')) items.push(lines[i++].slice(2))
      out.push(
        <ul key={key++}>
          {items.map((it, k) => (
            <li key={k}>{it}</li>
          ))}
        </ul>,
      )
      continue
    }
    if (l.trim() === '') {
      i++
      continue
    }
    const para: string[] = [l]
    i++
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(# |- |\d+\. |\| |> |```)/.test(lines[i])
    )
      para.push(lines[i++])
    out.push(<p key={key++}>{para.join(' ')}</p>)
  }
  return out
}

export function Knowledge() {
  const [doc, setDoc] = useState('start')
  const [search, setSearch] = useState('')
  const openInLogs = useWorkplace((s) => s.openInLogs)
  const act = useWorkplace((s) => s.act)
  const current = KB_DOCS.find((d) => d.id === doc)
  const hits = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return null
    return KB_DOCS.filter(
      (d) => d.title.toLowerCase().includes(s) || d.body.toLowerCase().includes(s),
    ).map((d) => d.id)
  }, [search])

  const pick = (id: string) => {
    setDoc(id)
    const d = KB_DOCS.find((x) => x.id === id)
    act('kb.open', `Kennisbank: ${d?.title ?? id}`, { doc: id })
  }

  return (
    <>
      <div className="h">
        <h1>Kennisbank</h1>
        <span className="sub">playbooks, escalatie, contacten, wet, KQL, CMDB</span>
        <span className="grow" />
        <input
          className="input"
          style={{ width: 240 }}
          placeholder="Zoeken in de kennisbank"
          aria-label="Zoeken in de kennisbank"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="cols" style={{ gridTemplateColumns: '240px 1fr' }}>
        <section className="pane">
          <div className="kb-nav" style={{ padding: '4px 0', overflow: 'auto' }}>
            {KB_GROUPS.map((g) => (
              <Fragment key={g}>
                <div className="grp">{g}</div>
                {g === 'CMDB' ? (
                  <button className={doc === 'cmdb' ? 'on' : ''} onClick={() => pick('cmdb')}>
                    Hosts en eigenaren
                  </button>
                ) : (
                  KB_DOCS.filter((d) => d.group === g && (!hits || hits.includes(d.id))).map(
                    (d) => (
                      <button
                        key={d.id}
                        className={doc === d.id ? 'on' : ''}
                        onClick={() => pick(d.id)}
                      >
                        {d.title}
                      </button>
                    ),
                  )
                )}
              </Fragment>
            ))}
          </div>
        </section>
        {doc === 'cmdb' ? (
          <Cmdb />
        ) : (
          <section className="pane">
            <div className="pane-h">
              <span className="muted small">{current?.group}</span>
              <span>{current?.title}</span>
            </div>
            <div className="pane-b scroll doc">
              {current && renderBody(current.body)}
              {doc === 'kql' && (
                <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                  {KQL_CHEATSHEET.map((q) => (
                    <div
                      key={q.title}
                      style={{
                        border: '1px solid var(--line)',
                        borderRadius: 2,
                        padding: '8px 10px',
                      }}
                    >
                      <div
                        style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}
                      >
                        <span className="chip static">{q.table}</span>
                        <b style={{ fontWeight: 500 }}>{q.title}</b>
                        <span className="grow" />
                        <button className="btn sm" onClick={() => openInLogs(q.query, '24h')}>
                          <Icon.logs size={12} /> Open in Logs
                        </button>
                      </div>
                      <pre style={{ margin: 0 }}>{q.query}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  )
}

function Cmdb() {
  const session = useSession()
  const openEntity = useWorkplace((s) => s.openEntity)
  const [search, setSearch] = useState('')
  const hosts = useMemo(() => {
    const s = search.trim().toLowerCase()
    return session.dataset.world.hosts
      .filter((h) => h.cmdbPresent)
      .filter(
        (h) =>
          !s ||
          h.name.toLowerCase().includes(s) ||
          h.role.includes(s) ||
          h.ip.includes(s) ||
          h.owner.toLowerCase().includes(s) ||
          h.site.toLowerCase().includes(s),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [session, search])
  const columns: GridColumn<Host>[] = [
    {
      key: 'name',
      title: 'Host',
      width: 170,
      render: (h) => <span className="mono">{h.name}</span>,
      sort: (a, b) => a.name.localeCompare(b.name),
    },
    {
      key: 'role',
      title: 'Rol',
      width: 110,
      render: (h) => h.role,
      sort: (a, b) => a.role.localeCompare(b.role),
    },
    { key: 'ip', title: 'IP', width: 130, render: (h) => <span className="mono">{h.ip}</span> },
    { key: 'os', title: 'OS', render: (h) => h.os },
    { key: 'site', title: 'Locatie', width: 110, render: (h) => h.site },
    {
      key: 'owner',
      title: 'Eigenaar',
      width: 180,
      render: (h) => h.owner,
      sort: (a, b) => a.owner.localeCompare(b.owner),
    },
    {
      key: 'edr',
      title: 'EDR',
      width: 56,
      render: (h) => (h.edrAgent ? 'ja' : <span className="muted">nee</span>),
    },
    {
      key: 'sysmon',
      title: 'Sysmon',
      width: 70,
      render: (h) => (h.sysmon ? 'ja' : <span className="muted">nee</span>),
    },
  ]
  const missing = session.dataset.world.hosts.filter((h) => !h.cmdbPresent).length
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div className="toolbar">
        <input
          className="input"
          style={{ width: 280 }}
          placeholder="Host, rol, IP, eigenaar"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="muted small">
          {hosts.length} geregistreerd.{' '}
          {missing > 0 &&
            `Let op: hosts die loggen maar niet in de CMDB staan, komen hier niet voor. Wie er niet in staat, is daarmee niet onschuldig.`}
        </span>
      </div>
      <Grid
        rows={hosts}
        columns={columns}
        rowKey={(h) => h.name}
        pageSize={fitRows(236)}
        onRow={(h) => openEntity({ kind: 'host', value: h.name })}
      />
    </div>
  )
}
