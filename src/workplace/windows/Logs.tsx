// The Logs blade: editor, time picker, run, results grid with column chooser,
// a row panel for dynamic columns, and Bookmark into the ticket.
import { useMemo, useRef, useState } from 'react'
import { formatDatetime, formatTimespan, type KValue } from '../../engine/kql'
import type { Row } from '../../engine/generator'
import { Icon } from '../icons'
import { TIME_PRESETS, setInQuery, useSession, useWorkplace } from '../store'
import { Grid, KV, type GridColumn } from '../ui'

function cell(v: KValue, type: string): string {
  if (v === null || v === undefined) return ''
  if (type === 'datetime' && typeof v === 'number')
    return formatDatetime(v).slice(0, 23).replace('T', ' ')
  if (type === 'timespan' && typeof v === 'number') return formatTimespan(v)
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function Logs() {
  const logs = useWorkplace((s) => s.logs)
  const inQuery = setInQuery(logs.query)
  const setQuery = useWorkplace((s) => s.setQuery)
  const setPreset = useWorkplace((s) => s.setPreset)
  const run = useWorkplace((s) => s.runLogs)
  const toggleColumn = useWorkplace((s) => s.toggleColumn)
  const showAll = useWorkplace((s) => s.showAllColumns)
  const expandRow = useWorkplace((s) => s.expandRow)
  const bookmarkRow = useWorkplace((s) => s.bookmarkRow)
  const bookmarkQuery = useWorkplace((s) => s.bookmarkQuery)
  const session = useSession()
  // the tour's example queries: on level 0 they sit above the editor, one click loads one
  const examples = session.run?.tourSteps.length ? (session.run.shift.tour?.queries ?? []) : []
  const [chooser, setChooser] = useState(false)
  const [note, setNote] = useState('')
  const [page, setPage] = useState(0)
  const ta = useRef<HTMLTextAreaElement>(null)
  const gutter = useRef<HTMLDivElement>(null)

  const result = logs.result
  const visible = useMemo(
    () => (result ? result.columns.filter((c) => !logs.hiddenColumns.includes(c.name)) : []),
    [result, logs.hiddenColumns],
  )
  const columns: GridColumn<Record<string, KValue>>[] = visible.map((c) => ({
    key: c.name,
    title: c.name,
    width: c.type === 'datetime' ? 190 : c.type === 'dynamic' ? 260 : undefined,
    align: c.type === 'long' || c.type === 'real' ? 'right' : 'left',
    render: (r) => {
      const v = r[c.name]
      const text = cell(v, c.type)
      return (
        <span title={text} className={c.type === 'dynamic' ? 'mono' : undefined}>
          {text}
        </span>
      )
    },
    sort: (a, b) => {
      const x = a[c.name]
      const y = b[c.name]
      if (x === y) return 0
      if (x === null || x === undefined) return -1
      if (y === null || y === undefined) return 1
      return typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y))
    },
  }))
  const expanded = result && logs.expandedRow !== null ? result.rows[logs.expandedRow] : null
  const lines = logs.query.split('\n').length
  const table = result?.stats.tables[0] ?? null

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.shiftKey) && e.key === 'Enter') {
      e.preventDefault()
      setPage(0)
      run()
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const el = ta.current!
      const s = el.selectionStart
      const v = el.value
      setQuery(v.slice(0, s) + '    ' + v.slice(el.selectionEnd))
      requestAnimationFrame(() => el.setSelectionRange(s + 4, s + 4))
    }
  }

  return (
    <>
      <div className="h">
        <h1>Logs</h1>
        <span className="sub">law-noordkabel</span>
        <span className="grow" />
      </div>
      <div className="toolbar">
        <button
          className="btn primary"
          onClick={() => {
            setPage(0)
            run()
          }}
          disabled={logs.running}
        >
          <Icon.run size={12} /> Run
        </button>
        <span className="muted small">Shift+Enter</span>
        <span className="sep" />
        <label
          className="small muted"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          Time range
          <select
            className="select"
            value={inQuery ? 'query' : logs.preset}
            disabled={inQuery}
            title={inQuery ? 'De query filtert zelf op TimeGenerated' : undefined}
            onChange={(e) => setPreset(e.target.value)}
          >
            {TIME_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <span className="sep" />
        <button className="btn" disabled={!result} onClick={() => setChooser((v) => !v)}>
          Columns{' '}
          {result && logs.hiddenColumns.length
            ? `(${visible.length}/${result.columns.length})`
            : ''}
        </button>
        <button
          className="btn"
          disabled={!result && !logs.error}
          onClick={() => bookmarkQuery(note)}
          title="Deze query als bewijs in het ticket"
        >
          <Icon.bookmark size={12} /> Bookmark query
        </button>
        <input
          className="input"
          style={{ width: 240 }}
          placeholder="Notitie bij de bookmark"
          aria-label="Notitie bij de bookmark"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <span className="grow" />
        {result && (
          <span className="small muted tnum">
            {result.totalRows.toLocaleString('en-US')} rows in {result.stats.elapsedMs} ms, scanned{' '}
            {result.stats.rowsScanned.toLocaleString('en-US')} in{' '}
            {result.stats.tables.join(', ') || 'no table'}
          </span>
        )}
      </div>
      {examples.length > 0 && (
        <div className="examples">
          <span className="small muted">Voorbeelden van de rondleiding</span>
          {examples.map((q) => (
            <button
              key={q.title}
              className={`btn sm${logs.query === q.query ? ' on' : ''}`}
              title={`${q.table}: laadt de query in de editor; Run voert hem uit`}
              onClick={() => {
                setQuery(q.query)
                setPage(0)
              }}
            >
              {q.title}
            </button>
          ))}
        </div>
      )}
      <div
        className="editor"
        style={{ height: Math.min(Math.max(lines, 5), 12) * 18 + 18, flex: 'none' }}
      >
        <div className="gutter" ref={gutter}>
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={ta}
          aria-label="KQL-query"
          spellCheck={false}
          value={logs.query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          onScroll={(e) => {
            if (gutter.current)
              gutter.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop
          }}
          placeholder="SecurityEvent | where TimeGenerated > ago(1h) | take 10"
        />
      </div>
      {logs.error && (
        <div className="err" style={{ marginTop: 8 }}>
          {logs.error.code} [{logs.error.line},{logs.error.column}]: {logs.error.message}
        </div>
      )}
      {result && result.warnings.length > 0 && (
        <div className="warnbox" style={{ marginTop: 8 }}>
          {result.warnings.join(' ')}
        </div>
      )}
      <div
        className="cols"
        style={{
          marginTop: 8,
          gridTemplateColumns: chooser && result ? '1fr 220px' : '1fr',
          gridTemplateRows: expanded ? '1fr 200px' : '1fr',
        }}
      >
        {result ? (
          <Grid
            rows={result.rows}
            columns={columns}
            rowKey={(_, i) => String(i)}
            pageSize={Math.max(
              5,
              Math.floor(
                (window.innerHeight -
                  330 -
                  Math.min(Math.max(lines, 5), 12) * 18 -
                  (expanded ? 210 : 0)) /
                  30,
              ),
            )}
            page={page}
            onPage={setPage}
            onRow={(_, i) => expandRow(i)}
            selected={(_r) => result.rows[logs.expandedRow ?? -1] === _r}
            footer={
              <span>
                {result.rows.length.toLocaleString('en-US')} rows
                {result.truncated ? ' (truncated)' : ''}
                {logs.ranAt ? `, run at ${formatDatetime(logs.ranAt).slice(11, 19)} UTC` : ''}
              </span>
            }
            empty="No results. The query ran but no rows matched in this time range."
          />
        ) : (
          <div className="grid">
            <div className="empty">
              {logs.error
                ? 'Fix the query and run it again.'
                : 'Run a query to see results. The time range applies to TimeGenerated; now() is the simulation clock.'}
            </div>
          </div>
        )}
        {chooser && result && (
          <section className="pane">
            <div className="pane-h">
              <span>Columns</span>
              <span className="grow" />
              <button className="btn ghost sm" onClick={showAll}>
                All
              </button>
            </div>
            <div className="pane-b scroll" style={{ padding: '6px 8px' }}>
              {result.columns.map((c) => (
                <label
                  key={c.name}
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'center',
                    padding: '3px 4px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!logs.hiddenColumns.includes(c.name)}
                    onChange={() => toggleColumn(c.name)}
                  />
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {c.name}
                  </span>
                  <span className="faint small" style={{ marginLeft: 'auto' }}>
                    {c.type}
                  </span>
                </label>
              ))}
            </div>
          </section>
        )}
        {expanded && result && (
          <section className="pane" style={{ gridColumn: '1 / -1' }}>
            <div className="pane-h">
              <span>Row {(logs.expandedRow ?? 0) + 1}</span>
              <span className="grow" />
              <button
                className="btn sm primary"
                onClick={() => bookmarkRow(expanded as Row, table, note)}
              >
                <Icon.bookmark size={12} /> Bookmark row
              </button>
              <button className="wp-iconbtn" onClick={() => expandRow(null)}>
                <Icon.close size={13} />
              </button>
            </div>
            <div className="pane-b scroll">
              <KV
                items={result.columns.map((c) => {
                  const v = expanded[c.name]
                  const isObj = v !== null && typeof v === 'object'
                  return [
                    `${c.name} (${c.type})`,
                    isObj ? (
                      <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                        {JSON.stringify(v, null, 2)}
                      </pre>
                    ) : (
                      cell(v, c.type)
                    ),
                  ] as [string, React.ReactNode]
                })}
                wrap
              />
            </div>
          </section>
        )}
      </div>
    </>
  )
}
