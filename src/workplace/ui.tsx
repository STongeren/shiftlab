// Small shared pieces: paged grid, key/value list, severity mark, time cells.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { duration, localClock, localShort, utcIso } from '../engine/clock'
import { Icon } from './icons'

export function Sev({ value }: { value: string }) {
  return <span className={`sev ${value}`}>{value}</span>
}

export function Status({ value }: { value: string }) {
  return <span className={`status-${value}`}>{value}</span>
}

/** UTC the way the grid shows it, with Amsterdam time in the title. */
export function Utc({ ms, millis = false }: { ms: number; millis?: boolean }) {
  if (!ms) return <span className="faint">-</span>
  return (
    <span className="tnum" title={`${localClock(ms)} Amsterdam`}>
      {utcIso(ms, millis)}
    </span>
  )
}

export function Local({ ms }: { ms: number }) {
  if (!ms) return <span className="faint">-</span>
  return (
    <span className="tnum" title={`${utcIso(ms)} UTC`}>
      {localShort(ms)}
    </span>
  )
}

/** Time left on a service level: red and negative when over, orange in the last ten minutes. */
export function Left({ ms, late, words }: { ms: number; late?: boolean; words?: boolean }) {
  const over = ms < 0
  return (
    <span
      className="tnum"
      title={over ? 'over de SLA' : 'tot de SLA'}
      style={{
        color: over || late ? 'var(--high-text)' : ms < 10 * 60_000 ? 'var(--medium)' : undefined,
      }}
    >
      {over ? (words ? `${duration(-ms)} te laat` : duration(ms)) : duration(ms)}
    </span>
  )
}

export function KV({ items, wrap }: { items: [string, ReactNode][]; wrap?: boolean }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd className={wrap ? 'wrap' : undefined} title={typeof v === 'string' ? v : undefined}>
            {v === '' || v === null || v === undefined ? <span className="faint">-</span> : v}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export interface GridColumn<T> {
  key: string
  title: string
  width?: number | string
  render: (row: T, index: number) => ReactNode
  sort?: (a: T, b: T) => number
  align?: 'left' | 'right'
}

interface GridProps<T> {
  rows: T[]
  columns: GridColumn<T>[]
  rowKey: (row: T, i: number) => string
  pageSize?: number
  page?: number
  onPage?: (p: number) => void
  onRow?: (row: T, i: number) => void
  selected?: (row: T) => boolean
  rowClass?: (row: T) => string
  empty?: ReactNode
  footer?: ReactNode
  defaultSort?: { key: string; dir: 1 | -1 }
}

/** Rows that fit a grid body of this height: header row off, whole 30 px rows only. */
function rowsThatFit(bodyHeight: number, headHeight: number, rowHeight = 30): number {
  return Math.floor((bodyHeight - headHeight) / rowHeight)
}

/** A grid that never scrolls: it shows one page and a pager, like the portal's grids.
 * The page size the caller asks for is a ceiling: the grid measures its own body and
 * never shows a row it would have to cut off (1280x720 and other short screens). */
export function Grid<T>({
  rows,
  columns,
  rowKey,
  pageSize: askedPageSize = 14,
  page: pageProp,
  onPage,
  onRow,
  selected,
  rowClass,
  empty,
  footer,
  defaultSort,
}: GridProps<T>) {
  const [pageState, setPageState] = useState(0)
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(defaultSort ?? null)
  const page = pageProp ?? pageState
  const setPage = onPage ?? setPageState
  const bodyRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => {
      const head = el.querySelector('thead')?.getBoundingClientRect().height ?? 30
      setFit(el.clientHeight > 0 ? rowsThatFit(el.clientHeight, head) : 0)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const pageSize = fit > 0 ? Math.max(3, Math.min(askedPageSize, fit)) : askedPageSize
  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    if (!col?.sort) return rows
    const s = col.sort
    return [...rows].sort((a, b) => s(a, b) * sort.dir)
  }, [rows, sort, columns])
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const p = Math.min(page, pages - 1)
  const slice = sorted.slice(p * pageSize, (p + 1) * pageSize)
  return (
    <div className="grid">
      <div ref={bodyRef} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <table>
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={c.align === 'right' ? 'num' : undefined}
                  onClick={() =>
                    c.sort &&
                    setSort((s) =>
                      s?.key === c.key
                        ? { key: c.key, dir: s.dir === 1 ? -1 : 1 }
                        : { key: c.key, dir: 1 },
                    )
                  }
                >
                  {c.title}
                  {sort?.key === c.key ? (sort.dir === 1 ? ' ▴' : ' ▾') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((r, i) => {
              const idx = p * pageSize + i
              return (
                <tr
                  key={rowKey(r, idx)}
                  className={
                    [selected?.(r) ? 'sel' : '', rowClass?.(r) ?? ''].join(' ').trim() || undefined
                  }
                  onClick={() => onRow?.(r, idx)}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={c.align === 'right' ? 'num' : undefined}>
                      {c.render(r, idx)}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
        {sorted.length === 0 && <div className="empty">{empty ?? 'Geen rijen'}</div>}
      </div>
      <div className="grid-foot">
        {footer ?? <span>{sorted.length.toLocaleString('nl-NL')} rijen</span>}
        {pages > 1 && (
          <div className="pager">
            <button className="btn ghost sm" disabled={p === 0} onClick={() => setPage(p - 1)}>
              Vorige
            </button>
            <span className="tnum">
              {p + 1} / {pages}
            </span>
            <button
              className="btn ghost sm"
              disabled={p >= pages - 1}
              onClick={() => setPage(p + 1)}
            >
              Volgende
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export function Pane({
  title,
  right,
  children,
  scroll,
  style,
}: {
  title: ReactNode
  right?: ReactNode
  children: ReactNode
  scroll?: boolean
  style?: React.CSSProperties
}) {
  return (
    <section className="pane" style={style}>
      <div className="pane-h">
        <span>{title}</span>
        <span className="grow" />
        {right}
      </div>
      <div className={`pane-b${scroll ? ' scroll' : ''}`}>{children}</div>
    </section>
  )
}

export function Tile({ value, label, main }: { value: ReactNode; label: string; main?: boolean }) {
  return (
    <div className={main ? 'tile main' : 'tile'}>
      <div className="v">{value}</div>
      <div className="l">{label}</div>
    </div>
  )
}

export function Check() {
  return <Icon.check size={14} style={{ color: 'var(--ok)' }} />
}

/** Rows that fit the pane: measured once from the viewport, enough for 1366x768. */
export function fitRows(reserve: number, rowHeight = 30): number {
  const h = typeof window === 'undefined' ? 768 : window.innerHeight
  return Math.max(5, Math.floor((h - reserve) / rowHeight))
}
