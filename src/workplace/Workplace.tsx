// The shell: top bar with the clock, left navigation, one window at a time with
// the others as tabs, and a status strip that names the last action.
import { useEffect, useMemo } from 'react'
import { localClock, localDate } from '../engine/clock'
import { Icon, type IconName } from './icons'
import { WINDOW_TITLES, type WindowId } from './model'
import { useSession, useWorkplace } from './store'
import { currentIncidents } from './incidents'
import { tourProgress } from '../shifts'
import { Incidents } from './windows/Incidents'
import { Logs } from './windows/Logs'
import { EntityPage } from './windows/EntityPage'
import { Watchlists } from './windows/Watchlists'
import { MailWindow } from './windows/MailWindow'
import { ChatWindow } from './windows/ChatWindow'
import { CustomerFile } from './windows/CustomerFile'
import { Knowledge } from './windows/Knowledge'
import { TicketWindow } from './windows/TicketWindow'
import { NotifyWindow } from './windows/NotifyWindow'
import { HandoverWindow } from './windows/HandoverWindow'
import { ClockWindow } from './windows/ClockWindow'
import { TrainerPanel } from './trainer/TrainerPanel'
import { Debrief } from './debrief/Debrief'
import './theme.css'

const NAV: { group: string; items: { id: WindowId; icon: IconName }[] }[] = [
  {
    group: 'SIEM',
    items: [
      { id: 'incidents', icon: 'incidents' },
      { id: 'logs', icon: 'logs' },
      { id: 'entity', icon: 'entity' },
      { id: 'watchlists', icon: 'watchlist' },
    ],
  },
  {
    group: 'Communicatie',
    items: [
      { id: 'mail', icon: 'mail' },
      { id: 'chat', icon: 'chat' },
    ],
  },
  {
    group: 'SOC',
    items: [
      { id: 'ticket', icon: 'ticket' },
      { id: 'customer', icon: 'customer' },
      { id: 'knowledge', icon: 'knowledge' },
      { id: 'notify', icon: 'notify' },
      { id: 'handover', icon: 'handover' },
      { id: 'clock', icon: 'clock' },
    ],
  },
]

function Window({ id }: { id: WindowId }) {
  switch (id) {
    case 'incidents':
      return <Incidents />
    case 'logs':
      return <Logs />
    case 'entity':
      return <EntityPage />
    case 'watchlists':
      return <Watchlists />
    case 'mail':
      return <MailWindow />
    case 'chat':
      return <ChatWindow />
    case 'customer':
      return <CustomerFile />
    case 'knowledge':
      return <Knowledge />
    case 'ticket':
      return <TicketWindow />
    case 'notify':
      return <NotifyWindow />
    case 'handover':
      return <HandoverWindow />
    case 'clock':
      return <ClockWindow />
    case 'trainer':
      return <TrainerPanel />
  }
}

export function Workplace() {
  const session = useSession()
  const clock = useWorkplace((s) => s.clock)
  const active = useWorkplace((s) => s.activeWindow)
  const tabs = useWorkplace((s) => s.openTabs)
  const open = useWorkplace((s) => s.open)
  const closeTab = useWorkplace((s) => s.closeTab)
  const feedback = useWorkplace((s) => s.feedback)
  const unread = useWorkplace((s) => s.unread)
  const mails = useWorkplace((s) => s.mails)
  const bookmarks = useWorkplace((s) => s.bookmarks)
  const pulse = useWorkplace((s) => s.pulse)
  const trainerOpen = useWorkplace((s) => s.trainerOpen)
  const setTrainerOpen = useWorkplace((s) => s.setTrainerOpen)
  const muted = useWorkplace((s) => s.muted)
  const setMuted = useWorkplace((s) => s.setMuted)
  const pause = useWorkplace((s) => s.pause)
  const resume = useWorkplace((s) => s.resume)
  const setFactor = useWorkplace((s) => s.setFactor)
  const version = useWorkplace((s) => s.incidentsVersion)
  const journal = useWorkplace((s) => s.journal)
  const debriefOpen = useWorkplace((s) => s.debriefOpen)
  const openDebrief = useWorkplace((s) => s.openDebrief)
  const shiftClosed = useWorkplace((s) => s.shiftClosed)

  const openCount = useMemo(
    () => currentIncidents(session.dataset, clock.now).filter((i) => i.status !== 'Closed').length,
    [session, clock.now, version],
  )
  const unreadMail = mails.filter((m) => m.folder === 'inbox' && !m.read).length
  const unreadChat = Object.values(unread).reduce((a, b) => a + (b ?? 0), 0)

  // keyboard: Ctrl+1..9 switches windows in nav order
  useEffect(() => {
    const flat = NAV.flatMap((g) => g.items.map((i) => i.id))
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const id = flat[Number(e.key) - 1]
        if (id) {
          e.preventDefault()
          open(id)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const badge = (id: WindowId) => {
    const n =
      id === 'incidents'
        ? openCount
        : id === 'mail'
          ? unreadMail
          : id === 'chat'
            ? unreadChat
            : id === 'ticket'
              ? bookmarks.length
              : 0
    if (!n) return null
    const key = id === 'ticket' ? 'ticket' : id
    const quiet = id === 'incidents' || id === 'ticket'
    return (
      <span
        key={pulse[key] ?? 0}
        className={`badge${quiet ? ' quiet' : ''}${pulse[key] ? ' pop' : ''}`}
      >
        {n}
      </span>
    )
  }

  const tourSteps = useMemo(() => session.run?.tourSteps ?? [], [session.run])
  const tourDone = useMemo(() => tourProgress(tourSteps, journal), [tourSteps, journal])
  // the step to show: the first open one in this window, else the first open one anywhere;
  // when everything here is done, the last done step of this window with its check
  const tourStep = (() => {
    const here = tourSteps.findIndex((s, i) => s.window === active && !tourDone[i])
    if (here >= 0) return here
    const next = tourDone.findIndex((d) => !d)
    if (next >= 0) return next
    return tourSteps.findLastIndex((s) => s.window === active)
  })()
  const tourElsewhere = tourStep >= 0 && tourSteps[tourStep].window !== active
  const shiftEnd = session.dataset.shiftEnd
  const progress = Math.min(
    1,
    Math.max(0, (clock.now - session.options.shiftStart) / (shiftEnd - session.options.shiftStart)),
  )

  if (debriefOpen) return <Debrief />
  return (
    <div className="wp">
      <header className="wp-top">
        <span className="wp-brand">Shiftlab</span>
        <span className="wp-crumb">
          <span>SIEM</span>
          <Icon.chevron size={12} />
          <b>law-noordkabel</b>
        </span>
        <span className="wp-top-spacer" />
        <div
          className="wp-clock"
          onClick={() => open('clock')}
          title="Simulatietijd, Amsterdam. Klik voor de klok en de timers."
        >
          <span className="wp-clock-time">{localClock(clock.now)}</span>
          <span className="wp-clock-date">
            {localDate(clock.now)}
            <br />
            dienst {Math.round(progress * 100)}%
          </span>
          <span className={`wp-factor${clock.paused ? ' paused' : ''}`}>
            {clock.paused ? 'pauze' : `${clock.factor}x`}
          </span>
        </div>
        <button
          className={`wp-iconbtn${muted ? '' : ' on'}`}
          title={muted ? 'Geluid aan' : 'Geluid uit'}
          aria-label={muted ? 'Geluid aan' : 'Geluid uit'}
          aria-pressed={!muted}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <Icon.mute /> : <Icon.sound />}
        </button>
        <button
          className={`wp-iconbtn${trainerOpen ? ' on' : ''}`}
          title="Trainer"
          aria-label="Trainer"
          aria-pressed={trainerOpen}
          onClick={() => setTrainerOpen(!trainerOpen)}
        >
          {clock.paused ? <Icon.play /> : <Icon.pause />}
        </button>
        <div className="wp-user">
          <b>{session.player.name}</b>
          {session.player.role}
        </div>
      </header>
      {trainerOpen && (
        <div className="wp-trainer">
          <span>Trainer</span>
          {clock.paused ? (
            <button className="btn sm" onClick={resume}>
              <Icon.play size={12} /> Verder
            </button>
          ) : (
            <button className="btn sm" onClick={pause}>
              <Icon.pause size={12} /> Pauze
            </button>
          )}
          <span className="seg">
            {[1, 2, 4, 6].map((f) => (
              <button
                key={f}
                className={clock.factor === f ? 'on' : ''}
                onClick={() => setFactor(f)}
              >
                {f}x
              </button>
            ))}
          </span>
          <span>
            {(() => {
              const n = journal.filter((a) => a.kind !== 'window.open').length
              return `${n} ${n === 1 ? 'handeling' : 'handelingen'} in het journaal`
            })()}
          </span>
          <span className="grow" />
          <button className="btn sm" onClick={() => open('trainer')}>
            Paneel
          </button>
          <button
            className="btn sm"
            onClick={() => window.open(`${location.pathname}#trainer`, '_blank', 'noopener')}
            title="Een tweede tab die meekijkt"
          >
            Tweede scherm
          </button>
          <button
            className="btn sm"
            onClick={openDebrief}
            title={shiftClosed ? '' : 'Ook zonder overdracht'}
          >
            Debrief
          </button>
        </div>
      )}
      <nav className="wp-nav">
        {NAV.map((g) => (
          <div key={g.group}>
            <div className="wp-nav-group">{g.group}</div>
            {g.items.map((it) => {
              const I = Icon[it.icon]
              return (
                <button
                  key={it.id}
                  className={active === it.id ? 'active' : ''}
                  onClick={() => open(it.id)}
                >
                  <I />
                  <span>{WINDOW_TITLES[it.id]}</span>
                  {badge(it.id)}
                </button>
              )
            })}
          </div>
        ))}
        <div className="wp-nav-foot">Ctrl+1 tot Ctrl+9 wisselt van venster</div>
      </nav>
      <main className="wp-main">
        <div className="wp-tabs">
          {tabs.map((t) => (
            <button
              key={t}
              className={`wp-tab${t === active ? ' active' : ''}`}
              title={WINDOW_TITLES[t]}
              onClick={() => open(t)}
            >
              <span>{WINDOW_TITLES[t]}</span>
              {t !== 'incidents' && (
                <span
                  className="x"
                  role="button"
                  tabIndex={0}
                  aria-label="Tab sluiten"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(t)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      closeTab(t)
                    }
                  }}
                  title="Tab sluiten"
                >
                  <Icon.close size={11} />
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="wp-window" key={active}>
          <Window id={active} />
        </div>
      </main>
      <footer className="wp-strip">
        {tourSteps.length > 0 && tourStep >= 0 && (
          <span className="tour" title={tourSteps[tourStep].task}>
            <b>
              Stap {tourStep + 1} van {tourSteps.length}
              {tourDone.every(Boolean) ? ', rondleiding af' : ''}
            </b>
            {tourDone[tourStep] ? (
              <span className="ok">
                <Icon.check size={12} /> {tourSteps[tourStep].task}
              </span>
            ) : (
              <span>
                {tourElsewhere && (
                  <i className="where">{WINDOW_TITLES[tourSteps[tourStep].window]}: </i>
                )}
                {tourSteps[tourStep].task}
              </span>
            )}
          </span>
        )}
        {feedback ? (
          <span key={feedback.id} className={`fb ${feedback.tone}`}>
            {localClock(feedback.at, false)} {feedback.text}
          </span>
        ) : (
          <span>Klaar</span>
        )}
        <span className="right">
          <span>seed {session.options.seed}</span>
          <span>{session.dataset.stats().total.toLocaleString('nl-NL')} rijen</span>
        </span>
      </footer>
    </div>
  )
}
