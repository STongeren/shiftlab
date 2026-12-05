// The workplace state. Every player action goes through here: it is written to
// the journal (sim time), gets a short sound and a line in the status strip,
// and where the portal would write a row, a row is written.
import { useMemo } from 'react'
import { create } from 'zustand'
import { MINUTE, type Row } from '../engine/generator'
import { runQuery, KqlError, type QueryResult } from '../engine/kql'
import type { ClockState } from '../engine/clock'
import { ambientChat, certTakeover, describeAction, replyPlan } from './colleagues'
import {
  alertsOf,
  currentIncidents,
  incidentByNumber,
  incidentEntities,
  patchIncident,
  type IncidentPatch,
} from './incidents'
import { MAIL_REPLY_DELAY, composeSent, mailId, seedMailbox } from './mailbox'
import {
  EMPTY_NOTIFICATIONS,
  EMPTY_TICKET,
  type Action,
  type Bookmark,
  type ChannelId,
  type ChatMessage,
  type CrmRequest,
  type CrmRequestKind,
  type CustomerOpening,
  type EntityRef,
  type Feedback,
  type Handover,
  type Mail,
  type Notifications,
  type StructuredAction,
  type Ticket,
  type TimeRange,
  type WindowId,
} from './model'
import type { Session } from './session'
import { matchesExpected, type Inject, type ReplyInject, type ResolvedInject } from '../shifts'
import { certQuestions, deriveState, type InvestigationState } from '../engine/state'
import { startSync } from './trainer/sync'
import { sfx } from './sfx'

/** Who answers from a shared mailbox: the address book has no person for these. */
const FUNCTION_BOX: Record<string, string> = {
  cert: 'CERT',
  privacy: 'Privacy officer',
  servicedesk: 'Servicedesk',
  crediteuren: 'Crediteuren',
}

export interface TimePreset {
  id: string
  label: string
  ms: number | null
}

export const TIME_PRESETS: TimePreset[] = [
  { id: '30m', label: 'Last 30 minutes', ms: 30 * MINUTE },
  { id: '1h', label: 'Last hour', ms: 60 * MINUTE },
  { id: '4h', label: 'Last 4 hours', ms: 4 * 60 * MINUTE },
  { id: '12h', label: 'Last 12 hours', ms: 12 * 60 * MINUTE },
  { id: '24h', label: 'Last 24 hours', ms: 24 * 60 * MINUTE },
  { id: '48h', label: 'Last 48 hours', ms: 48 * 60 * MINUTE },
  { id: '3d', label: 'Last 3 days', ms: 3 * 24 * 60 * MINUTE },
  { id: '7d', label: 'Last 7 days', ms: 7 * 24 * 60 * MINUTE },
  { id: 'query', label: 'Set in query', ms: null },
]

export interface LogsState {
  query: string
  preset: string
  result: QueryResult | null
  error: { message: string; code: string; line: number; column: number } | null
  running: boolean
  hiddenColumns: string[]
  expandedRow: number | null
  ranAt: number | null
  history: string[]
}

interface PendingChat {
  due: number
  message: ChatMessage
  /** The shift's answer to a request, whose effect on the data starts when it arrives. */
  effect?: ReplyInject
}

interface PendingMail {
  due: number
  mail: Mail
}

interface PendingInject {
  due: number
  inject: ResolvedInject
}

export interface WorkplaceState {
  session: Session | null
  clock: ClockState
  activeWindow: WindowId
  openTabs: WindowId[]
  // incidents
  incidentFocus: number | null
  incidentFilter: 'open' | 'all' | 'mine'
  incidentPage: number
  incidentsVersion: number
  // logs
  logs: LogsState
  bookmarks: Bookmark[]
  // entity
  entityFocus: EntityRef | null
  entityHistory: EntityRef[]
  // mail
  mails: Mail[]
  mailFocus: string | null
  mailFolder: 'inbox' | 'sent'
  pendingMails: PendingMail[]
  /** Shift injects still to deliver. */
  pendingInjects: PendingInject[]
  // chat
  messages: ChatMessage[]
  activeChannel: ChannelId
  pendingChat: PendingChat[]
  /** An escalation CERT answered with questions; the ticket save that answers them gets a takeover. */
  certWaiting: { incident: number | null; key: string } | null
  unread: Partial<Record<ChannelId, number>>
  // customer file
  customerFocus: string | null
  customerOpenings: CustomerOpening[]
  crmRequests: CrmRequest[]
  customerAlertRaised: boolean
  // ticket, notifications, handover
  ticket: Ticket
  notifications: Notifications
  handover: Handover
  shiftClosed: boolean
  // journal and feedback
  journal: Action[]
  feedback: Feedback | null
  trainerOpen: boolean
  muted: boolean
  /** After the handover: the debrief screen. */
  debriefOpen: boolean
  /** The player's own "wat doe ik anders", kept with the local run summary. */
  resolution: string
  // trainer
  answerKey: boolean
  trainerNote: string
  /** Per-analyst dossier, off by default. See docs/PRIVACY.md. */
  dossier: boolean
  /** Bumped for list items that should animate in. */
  pulse: Record<string, number>

  // lifecycle
  start(session: Session): void
  tick(state: ClockState): void
  end(): void

  // navigation
  open(id: WindowId): void
  closeTab(id: WindowId): void
  setTrainerOpen(v: boolean): void
  setMuted(v: boolean): void
  pause(): void
  resume(): void
  setFactor(f: number): void

  // incidents
  focusIncident(n: number | null): void
  setIncidentFilter(f: 'open' | 'all' | 'mine'): void
  setIncidentPage(p: number): void
  assignToMe(n: number): void
  setIncidentSeverity(n: number, severity: string): void
  addIncidentComment(n: number, text: string): void
  closeIncident(n: number, classification: string, reason: string, comment: string): void
  reopenIncident(n: number): void

  // logs
  setQuery(q: string): void
  setPreset(p: string): void
  runLogs(): void
  toggleColumn(name: string): void
  showAllColumns(): void
  expandRow(i: number | null): void
  bookmarkRow(row: Row, table: string | null, note: string): void
  bookmarkQuery(note: string): void
  removeBookmark(id: string): void
  openInLogs(query: string, preset?: string): void

  // entity
  openEntity(ref: EntityRef): void

  // mail
  focusMail(id: string | null): void
  setMailFolder(f: 'inbox' | 'sent'): void
  sendMail(to: string[], subject: string, body: string, inReplyTo: string | null): void

  // chat
  setChannel(c: ChannelId): void
  sendChat(text: string, action: StructuredAction | null): void

  // customer file
  openCustomer(msisdn: string): void
  requestCrm(
    msisdn: string,
    kind: CrmRequestKind,
    incident: number | null,
    opts?: { quiet?: boolean },
  ): void

  // ticket, notifications, handover
  setTicket(patch: Partial<Ticket>): void
  saveTicket(): void
  setNotifications(patch: Partial<Notifications>): void
  submitNotification(kind: 'cbwEarly' | 'cbw72' | 'avg'): void
  setHandover(patch: Partial<Handover>): void
  submitHandover(): void

  // journal
  act(kind: string, label: string, detail?: Record<string, unknown>, tone?: Feedback['tone']): void
  /** Journal only, no feedback strip: for things the player did not do on purpose, like opening a window. */
  note(kind: string, label: string, detail?: Record<string, unknown>): void

  // debrief and trainer
  openDebrief(): void
  closeDebrief(): void
  setResolution(text: string): void
  setAnswerKey(v: boolean): void
  setTrainerNote(text: string): void
  setDossier(v: boolean): void
  /** An inject from the trainer, delivered now. */
  trainerInject(inject: Inject): void
}

let feedbackId = 0
let actionId = 0

const DEFAULT_QUERY = `SecurityIncident
| summarize arg_max(TimeGenerated, *) by IncidentNumber
| where Status != "Closed"
| project IncidentNumber, Title, Severity, Status, Owner = tostring(Owner.assignedTo), CreatedTime
| sort by CreatedTime desc`

function initialLogs(): LogsState {
  return {
    query: DEFAULT_QUERY,
    preset: '24h',
    result: null,
    error: null,
    running: false,
    hiddenColumns: [],
    expandedRow: null,
    ranAt: null,
    history: [],
  }
}

/**
 * Like the portal: a query that filters on TimeGenerated itself sets its own
 * range, and the picker shows "Set in query" instead of cutting it short.
 */
export function setInQuery(query: string): boolean {
  return /\bwhere\b[^|]*\bTimeGenerated\b/i.test(query)
}

/** The picker as it applies to this query. */
export function effectivePreset(preset: string, query: string): string {
  return setInQuery(query) ? 'query' : preset
}

export function timeRangeFor(preset: string, now: number): TimeRange | undefined {
  const p = TIME_PRESETS.find((x) => x.id === preset)
  if (!p || p.ms === null) return undefined
  return { from: now - p.ms, to: now }
}

export const useWorkplace = create<WorkplaceState>()((set, get) => {
  const now = () => get().clock.now
  const session = () => {
    const s = get().session
    if (!s) throw new Error('No session')
    return s
  }
  const pulse = (key: string) =>
    set((s) => ({ pulse: { ...s.pulse, [key]: (s.pulse[key] ?? 0) + 1 } }))

  const schedule = (message: ChatMessage, scripted = false) => {
    const s = session()
    const state = deriveState(get().journal)
    const plan = replyPlan(s.roster, message, now(), s.player.name, {
      state,
      hints: s.run?.spec.hints ?? true,
      scripted,
      ourAccount: (t) => {
        const w = s.dataset.world
        const name = t.includes('@') ? t : `${t}@noordkabel.example`
        // the account name without the domain also counts for admin and service accounts
        const bare = t.endsWith('@noordkabel.example') ? t.split('@')[0] : t
        return (
          w.employeeByUpn.has(name) ||
          w.serviceAccounts.some((a) => a.toLowerCase() === bare) ||
          w.employees.some(
            (e) =>
              e.email === t ||
              e.samAccountName.toLowerCase() === t ||
              e.adminAccount?.toLowerCase() === bare,
          )
        )
      },
      shiftAnswer: (m) => s.run?.answerFor(m.channel, m.text) ?? null,
      lookupTicket: (id) => {
        // what the colleague can see in the ITSM tool right now
        const t = now()
        const row = s.dataset
          .rows('ServiceDesk_CL', s.dataset.rangeStart, t + 1, t)
          .find((r) => String(r.TicketId).toUpperCase() === id.toUpperCase())
        return row ? { summary: String(row.Summary), transcript: String(row.Transcript) } : null
      },
    })
    const a = message.action
    if (message.channel === 'cert' && a?.kind === 'escalate') {
      // remember an escalation CERT could not take over yet, for when the ticket is saved
      const open = certQuestions(state, a.incident).some((q) => !q.answered)
      set({ certWaiting: open ? { incident: a.incident, key: message.id } : null })
    }
    const pending = plan.map((p, i) => ({
      due: now() + p.delayMs,
      message: {
        id: `${message.id}-r${i}`,
        at: 0,
        channel: message.channel,
        from: p.from.name,
        me: false,
        text: p.text,
        action: null,
      } as ChatMessage,
    }))
    set((st) => ({ pendingChat: [...st.pendingChat, ...pending] }))
  }

  return {
    session: null,
    clock: { now: 0, factor: 1, paused: false },
    activeWindow: 'incidents',
    openTabs: ['incidents'],
    incidentFocus: null,
    incidentFilter: 'open',
    incidentPage: 0,
    incidentsVersion: 0,
    logs: initialLogs(),
    bookmarks: [],
    entityFocus: null,
    entityHistory: [],
    mails: [],
    mailFocus: null,
    mailFolder: 'inbox',
    pendingMails: [],
    pendingInjects: [],
    messages: [],
    activeChannel: 'soc',
    pendingChat: [],
    certWaiting: null,
    unread: {},
    customerFocus: null,
    customerOpenings: [],
    crmRequests: [],
    customerAlertRaised: false,
    ticket: { ...EMPTY_TICKET },
    notifications: structuredClone(EMPTY_NOTIFICATIONS),
    handover: { open: '', done: '', pending: '', first: '', submittedAt: null },
    shiftClosed: false,
    journal: [],
    feedback: null,
    trainerOpen: false,
    debriefOpen: false,
    resolution: '',
    answerKey: false,
    trainerNote: '',
    dossier:
      typeof localStorage !== 'undefined' && localStorage.getItem('shiftlab.dossier') === 'on',
    muted: false,
    pulse: {},

    start(s) {
      // A new shift without end() first: the old clock and trainer sync must not keep running.
      const prev = get().session
      if (prev && prev !== s) prev.clock.stop()
      stopSync?.()
      stopSync = null
      const t = s.clock.now()
      const incidents = currentIncidents(s.dataset, t)
      const all = seedMailbox(
        s.dataset.world,
        s.roster,
        s.options.seed,
        s.options.shiftStart,
        incidents,
      )
      const past = all.filter((m) => m.at <= t)
      const future = all.filter((m) => m.at > t).map((m) => ({ due: m.at, mail: m }))
      const chatter = ambientChat(
        s.roster,
        s.options.seed,
        s.options.shiftStart,
        s.dataset.shiftEnd,
      )
      set({
        session: s,
        clock: s.clock.state(),
        activeWindow: 'incidents',
        openTabs: ['incidents'],
        incidentFocus: null,
        incidentFilter: 'open',
        incidentPage: 0,
        logs: initialLogs(),
        bookmarks: [],
        entityFocus: null,
        entityHistory: [],
        mails: past,
        mailFocus: null,
        pendingMails: future,
        pendingInjects: (s.run?.timed ?? []).map((inject) => ({ due: inject.at, inject })),
        messages: chatter.filter((m) => m.at <= t),
        pendingChat: chatter.filter((m) => m.at > t).map((m) => ({ due: m.at, message: m })),
        certWaiting: null,
        unread: {},
        customerFocus: null,
        customerOpenings: [],
        crmRequests: [],
        customerAlertRaised: false,
        ticket: { ...EMPTY_TICKET },
        notifications: structuredClone(EMPTY_NOTIFICATIONS),
        handover: { open: '', done: '', pending: '', first: '', submittedAt: null },
        shiftClosed: false,
        journal: [],
        feedback: null,
        pulse: {},
        debriefOpen: false,
        resolution: '',
        answerKey: false,
        trainerNote: '',
      })
      s.clock.subscribe((st) => get().tick(st))
      s.clock.start(250)
      stopSync = startSync(useWorkplace)
    },

    tick(clock) {
      const st = get()
      const s = st.session
      if (!s) return
      const t = clock.now
      const patch: Partial<WorkplaceState> = { clock }
      // deliver chat
      const dueChat = st.pendingChat.filter((p) => p.due <= t)
      if (dueChat.length) {
        const delivered = dueChat.map((p) => ({ ...p.message, at: p.due }))
        const unread = { ...st.unread }
        for (const m of delivered)
          if (m.channel !== st.activeChannel || st.activeWindow !== 'chat')
            unread[m.channel] = (unread[m.channel] ?? 0) + 1
        patch.messages = [...st.messages, ...delivered]
        patch.pendingChat = st.pendingChat.filter((p) => p.due > t)
        // what IT or the NOC did changes the data from that moment on
        for (const p of dueChat)
          if (p.effect && s.run) s.run.applyEffect(s.dataset, p.effect, p.due)
        patch.unread = unread
        sfx.arrive()
        pulse('chat')
      }
      // deliver mail
      const dueMail = st.pendingMails.filter((p) => p.due <= t)
      if (dueMail.length) {
        patch.mails = [...st.mails, ...dueMail.map((p) => p.mail)]
        patch.pendingMails = st.pendingMails.filter((p) => p.due > t)
        sfx.arrive()
        pulse('mail')
      }
      // shift injects
      const dueInj = st.pendingInjects.filter((p) => p.due <= t)
      if (dueInj.length && s.run) {
        const run = s.run
        const newMails: Mail[] = []
        const newMsgs: ChatMessage[] = []
        let alerts = 0
        for (const { inject: r } of dueInj) {
          const inj = r.inject
          if (inj.unlessDone) {
            const e = run.shift.expected.find((x) => x.id === inj.unlessDone)
            if (e && st.journal.some((a) => matchesExpected(a, e))) continue
          }
          if (inj.unlessFlag && run.flags.has(inj.unlessFlag)) continue
          if (inj.ifDone) {
            const e = run.shift.expected.find((x) => x.id === inj.ifDone)
            if (!e || !st.journal.some((a) => matchesExpected(a, e))) continue
          }
          if (inj.kind === 'mail') newMails.push(run.mail(inj, r.at, s.roster, s.player))
          else if (inj.kind === 'chat') newMsgs.push(run.chat(inj, r.at, s.roster))
          else if (inj.kind === 'phone') newMsgs.push(run.phone(inj, r.at, s.roster))
          else if (inj.kind === 'alert') {
            run.alert(s.dataset, inj, r.at)
            alerts++
          } else if (inj.kind === 'timing') run.applyTiming(s.dataset, inj)
        }
        patch.pendingInjects = st.pendingInjects.filter((p) => p.due > t)
        if (newMails.length) {
          patch.mails = [...(patch.mails ?? st.mails), ...newMails]
          pulse('mail')
        }
        if (newMsgs.length) {
          const unread = { ...(patch.unread ?? st.unread) }
          for (const m of newMsgs)
            if (m.channel !== st.activeChannel || st.activeWindow !== 'chat')
              unread[m.channel] = (unread[m.channel] ?? 0) + 1
          patch.messages = [...(patch.messages ?? st.messages), ...newMsgs]
          patch.unread = unread
          pulse('chat')
        }
        if (alerts) {
          patch.incidentsVersion = st.incidentsVersion + 1
          pulse('incidents')
        }
        if (newMails.length || newMsgs.length || alerts) sfx.arrive()
      }
      // fraud desk requests that complete
      const done = st.crmRequests.filter((r) => !r.done && r.due <= t)
      if (done.length) {
        patch.crmRequests = st.crmRequests.map((r) => (done.includes(r) ? { ...r, done: true } : r))
        const msgs: ChatMessage[] = done
          .filter((r) => !r.quiet)
          .map((r) => ({
            id: `crm-done-${r.id}`,
            at: t,
            channel: 'fraudedesk',
            from: s.roster.fraud[0].name,
            me: false,
            text:
              r.kind === 'sim'
                ? `SIM-historie van ${r.msisdn} staat klaar in het klantdossier.`
                : r.kind === 'block'
                  ? `${r.msisdn} is geblokkeerd voor wijzigingen. Staat genoteerd met jouw incidentnummer.`
                  : `CRM-detail van ${r.msisdn} staat klaar in het klantdossier.`,
            action: null,
          }))
        if (msgs.length) {
          patch.messages = [...(patch.messages ?? st.messages), ...msgs]
          const unread = { ...(patch.unread ?? st.unread) }
          if (st.activeChannel !== 'fraudedesk' || st.activeWindow !== 'chat')
            unread.fraudedesk = (unread.fraudedesk ?? 0) + msgs.length
          patch.unread = unread
          sfx.arrive()
        }
      }
      set(patch)
      // keep the data a little ahead of the clock, and let incident views refresh
      if (Math.floor(t / 5000) !== Math.floor(st.clock.now / 5000)) {
        s.catchUp()
        set({ incidentsVersion: st.incidentsVersion + 1 })
      }
    },

    end() {
      get().session?.clock.stop()
      stopSync?.()
      stopSync = null
      set({ session: null, debriefOpen: false })
    },

    open(id) {
      const st = get()
      if (st.activeWindow === id) return
      sfx.nav()
      const tabs = st.openTabs.includes(id) ? st.openTabs : [...st.openTabs, id]
      const unread = { ...st.unread }
      if (id === 'chat') delete unread[st.activeChannel]
      set({ activeWindow: id, openTabs: tabs, unread })
      get().note('window.open', `Venster ${id}`, { id })
    },

    closeTab(id) {
      const st = get()
      if (id === 'incidents') return
      const tabs = st.openTabs.filter((t) => t !== id)
      sfx.nav()
      set({
        openTabs: tabs,
        activeWindow: st.activeWindow === id ? tabs[tabs.length - 1] : st.activeWindow,
      })
    },

    setTrainerOpen(v) {
      set({ trainerOpen: v })
    },
    setMuted(v) {
      sfx.setMuted(v)
      set({ muted: v })
    },
    pause() {
      session().clock.pause()
      get().act('clock.pause', 'Klok gepauzeerd (trainer)')
    },
    resume() {
      session().clock.resume()
      get().act('clock.resume', 'Klok loopt weer')
    },
    setFactor(f) {
      session().clock.setFactor(f)
      get().act('clock.factor', `Kloksnelheid ${f}x`)
    },

    focusIncident(n) {
      if (n !== null) sfx.nav()
      set({ incidentFocus: n })
      if (n !== null) get().act('incident.open', `Incident ${n} geopend`, { incident: n })
    },
    setIncidentFilter(f) {
      sfx.click()
      set({ incidentFilter: f, incidentPage: 0 })
    },
    setIncidentPage(p) {
      sfx.click()
      set({ incidentPage: p })
    },
    assignToMe(n) {
      const s = session()
      const inc = incidentByNumber(s.dataset, now(), n)
      if (!inc) return
      const patch: IncidentPatch = { owner: s.player }
      if (inc.status === 'New') patch.status = 'Active'
      patchIncident(s.dataset, inc, now(), patch, s.player)
      sfx.click()
      pulse(`inc-${n}`)
      set((st) => ({ incidentsVersion: st.incidentsVersion + 1 }))
      get().act(
        'incident.assign',
        `Incident ${n} aan jezelf toegewezen${inc.status === 'New' ? ', status Active' : ''}`,
        {
          incident: n,
        },
      )
    },
    setIncidentSeverity(n, severity) {
      const s = session()
      const inc = incidentByNumber(s.dataset, now(), n)
      if (!inc || inc.severity === severity) return
      patchIncident(s.dataset, inc, now(), { severity }, s.player)
      sfx.click()
      pulse(`inc-${n}`)
      set((st) => ({ incidentsVersion: st.incidentsVersion + 1 }))
      get().act('incident.severity', `Incident ${n}: ernst ${inc.severity} naar ${severity}`, {
        incident: n,
        from: inc.severity,
        to: severity,
      })
    },
    addIncidentComment(n, text) {
      const s = session()
      const inc = incidentByNumber(s.dataset, now(), n)
      if (!inc || !text.trim()) return
      patchIncident(s.dataset, inc, now(), { addComment: text.trim() }, s.player)
      sfx.send()
      pulse(`inc-${n}`)
      set((st) => ({ incidentsVersion: st.incidentsVersion + 1 }))
      get().act('incident.comment', `Opmerking bij incident ${n}`, {
        incident: n,
        text: text.trim(),
      })
    },
    closeIncident(n, classification, reason, comment) {
      const s = session()
      const inc = incidentByNumber(s.dataset, now(), n)
      if (!inc) return
      if (!classification || !comment.trim()) {
        sfx.error()
        get().act(
          'incident.close.refused',
          'Sluiten kan alleen met classificatie en reden',
          { incident: n },
          'error',
        )
        return
      }
      patchIncident(
        s.dataset,
        inc,
        now(),
        {
          status: 'Closed',
          classification,
          reason,
          comment: comment.trim(),
          owner: inc.ownerUpn ? undefined : s.player,
        },
        s.player,
      )
      sfx.close()
      pulse(`inc-${n}`)
      set((st) => ({ incidentsVersion: st.incidentsVersion + 1 }))
      get().act('incident.close', `Incident ${n} gesloten als ${classification}`, {
        incident: n,
        classification,
        reason,
        comment: comment.trim(),
      })
    },
    reopenIncident(n) {
      const s = session()
      const inc = incidentByNumber(s.dataset, now(), n)
      if (!inc || inc.status !== 'Closed') return
      patchIncident(
        s.dataset,
        inc,
        now(),
        { status: 'Active', classification: '', reason: '', comment: '' },
        s.player,
      )
      sfx.click()
      pulse(`inc-${n}`)
      set((st) => ({ incidentsVersion: st.incidentsVersion + 1 }))
      get().act('incident.reopen', `Incident ${n} heropend`, { incident: n })
    },

    setQuery(q) {
      set((st) => ({ logs: { ...st.logs, query: q } }))
    },
    setPreset(p) {
      sfx.click()
      set((st) => ({ logs: { ...st.logs, preset: p } }))
    },
    runLogs() {
      const s = session()
      const st = get()
      const text = st.logs.query
      if (!text.trim()) return
      set({ logs: { ...st.logs, running: true, error: null, expandedRow: null } })
      const t = now()
      const timeRange = timeRangeFor(effectivePreset(st.logs.preset, text), t)
      try {
        const result = runQuery(text, { dataset: s.dataset, now: t, timeRange })
        sfx.done()
        set((cur) => ({
          logs: {
            ...cur.logs,
            running: false,
            result,
            error: null,
            ranAt: t,
            hiddenColumns: [],
            history: [text, ...cur.logs.history.filter((h) => h !== text)].slice(0, 20),
          },
        }))
        get().act(
          'logs.run',
          `Query gedraaid: ${result.totalRows} rijen in ${result.stats.elapsedMs} ms`,
          {
            query: text,
            preset: st.logs.preset,
            rows: result.totalRows,
            tables: result.stats.tables,
          },
        )
      } catch (e) {
        sfx.error()
        const err =
          e instanceof KqlError
            ? { message: e.message, code: e.code, line: e.line, column: e.column }
            : { message: String((e as Error).message ?? e), code: 'ERR', line: 0, column: 0 }
        set((cur) => ({
          logs: { ...cur.logs, running: false, result: null, error: err, ranAt: t },
        }))
        get().act(
          'logs.error',
          `Query mislukt: ${err.code}`,
          { query: text, error: err.message },
          'error',
        )
      }
    },
    toggleColumn(name) {
      sfx.click()
      set((st) => ({
        logs: {
          ...st.logs,
          hiddenColumns: st.logs.hiddenColumns.includes(name)
            ? st.logs.hiddenColumns.filter((c) => c !== name)
            : [...st.logs.hiddenColumns, name],
        },
      }))
    },
    showAllColumns() {
      sfx.click()
      set((st) => ({ logs: { ...st.logs, hiddenColumns: [] } }))
    },
    expandRow(i) {
      set((st) => ({ logs: { ...st.logs, expandedRow: st.logs.expandedRow === i ? null : i } }))
    },
    bookmarkRow(row, table, note) {
      const st = get()
      const b: Bookmark = {
        id: mailId('b'),
        at: now(),
        kind: 'row',
        query: st.logs.query,
        timeRange: timeRangeFor(effectivePreset(st.logs.preset, st.logs.query), now()) ?? null,
        table,
        row,
        note,
      }
      sfx.click()
      pulse('ticket')
      set({
        bookmarks: [...st.bookmarks, b],
        ticket: { ...st.ticket, evidence: [...st.ticket.evidence, b.id] },
      })
      get().act('logs.bookmark', `Rij als bewijs in het ticket gezet${note ? `: ${note}` : ''}`, {
        table,
        note,
      })
    },
    bookmarkQuery(note) {
      const st = get()
      const b: Bookmark = {
        id: mailId('b'),
        at: now(),
        kind: 'query',
        query: st.logs.query,
        timeRange: timeRangeFor(effectivePreset(st.logs.preset, st.logs.query), now()) ?? null,
        table: st.logs.result?.stats.tables[0] ?? null,
        row: null,
        note,
      }
      sfx.click()
      pulse('ticket')
      set({
        bookmarks: [...st.bookmarks, b],
        ticket: { ...st.ticket, evidence: [...st.ticket.evidence, b.id] },
      })
      get().act(
        'logs.bookmark.query',
        `Query als bewijs in het ticket gezet${note ? `: ${note}` : ''}`,
        { note },
      )
    },
    removeBookmark(id) {
      sfx.click()
      set((st) => ({
        bookmarks: st.bookmarks.filter((b) => b.id !== id),
        ticket: { ...st.ticket, evidence: st.ticket.evidence.filter((e) => e !== id) },
      }))
      get().act('ticket.evidence.remove', 'Bewijs uit het ticket gehaald', { id })
    },
    openInLogs(query, preset) {
      set((st) => ({ logs: { ...st.logs, query, preset: preset ?? st.logs.preset } }))
      get().open('logs')
    },

    openEntity(ref) {
      const st = get()
      const hist = [
        ref,
        ...st.entityHistory.filter((e) => !(e.kind === ref.kind && e.value === ref.value)),
      ].slice(0, 12)
      set({ entityFocus: ref, entityHistory: hist })
      get().open('entity')
      get().act('entity.open', `Entiteit geopend: ${ref.value}`, { ...ref })
    },

    focusMail(id) {
      const st = get()
      if (id) sfx.nav()
      set({ mailFocus: id, mails: st.mails.map((m) => (m.id === id ? { ...m, read: true } : m)) })
      if (id) {
        const m = st.mails.find((x) => x.id === id)
        if (m)
          get().act('mail.open', `Mail geopend: ${m.subject}`, {
            id,
            subject: m.subject,
            from: m.from,
          })
      }
    },
    setMailFolder(f) {
      sfx.click()
      set({ mailFolder: f, mailFocus: null })
    },
    sendMail(to, subject, body, inReplyTo) {
      const s = session()
      if (!to.length || !subject.trim()) {
        sfx.error()
        get().act('mail.refused', 'Mail heeft een ontvanger en onderwerp nodig', undefined, 'error')
        return
      }
      const mail = composeSent(
        { name: s.player.name, email: s.player.email },
        to,
        subject,
        body,
        now(),
        inReplyTo,
      )
      sfx.send()
      pulse('mail-sent')
      set((st) => ({ mails: [...st.mails, mail] }))
      get().act('mail.send', `Mail verzonden aan ${to.join(', ')}: ${subject}`, {
        to,
        subject,
        body,
        inReplyTo,
      })
      // internal recipients answer briefly; external ones do not in this shift
      const internal = to.filter((a) => a.endsWith('@noordkabel.example') && a !== s.player.email)
      if (internal.length) {
        const original = inReplyTo ? get().mails.find((m) => m.id === inReplyTo) : null
        // a shift may answer a mail to someone it cares about: crediteuren before the payment run
        let scripted: ReturnType<NonNullable<Session['run']>['replyFor']> = null
        let address = internal[0]
        for (const a of internal) {
          scripted = s.run?.replyFor('mail', 'send', a, now()) ?? null
          if (scripted) {
            address = a
            break
          }
        }
        const who = s.roster.all.find((c) => c.upn === address)
        const name =
          scripted?.fromName ??
          who?.name ??
          FUNCTION_BOX[address.split('@')[0]] ??
          original?.fromName ??
          address.split('@')[0]
        const reply: Mail = {
          ...composeSent(
            { name, email: address },
            [s.player.email],
            `RE: ${subject.replace(/^RE: /i, '')}`,
            `${scripted?.text ?? 'Dank, ontvangen. Ik kom erop terug als er meer is.'}\n\n${name}`,
            now() + (scripted ? scripted.delayMin * MINUTE : MAIL_REPLY_DELAY),
            mail.id,
          ),
          folder: 'inbox',
          kind: 'internal',
          read: false,
        }
        set((st) => ({ pendingMails: [...st.pendingMails, { due: reply.at, mail: reply }] }))
      }
    },

    setChannel(c) {
      sfx.nav()
      set((st) => {
        const unread = { ...st.unread }
        delete unread[c]
        return { activeChannel: c, unread }
      })
    },
    sendChat(text, action) {
      const s = session()
      const body = action ? describeAction(action) : text.trim()
      if (!body) return
      const msg: ChatMessage = {
        id: mailId('c'),
        at: now(),
        channel: get().activeChannel,
        from: s.player.name,
        me: true,
        text: body,
        action,
      }
      sfx.send()
      set((st) => ({ messages: [...st.messages, msg] }))
      get().act(
        action ? `chat.${action.kind}` : 'chat.message',
        `${action ? describeAction(action) : `Bericht in #${msg.channel}`}`,
        {
          channel: msg.channel,
          text: body,
          action,
        },
      )
      const reply =
        action &&
        (action.kind === 'fraud-request' ||
          action.kind === 'noc-request' ||
          action.kind === 'it-request') &&
        s.run
          ? s.run.replyFor(
              action.kind === 'fraud-request'
                ? 'fraud'
                : action.kind === 'it-request'
                  ? 'it'
                  : 'noc',
              action.subtype,
              action.target,
              now(),
            )
          : null
      schedule(msg, !!reply)
      if (action && reply) {
        const from =
          action.kind === 'fraud-request'
            ? s.roster.fraud[0]
            : action.kind === 'it-request'
              ? (s.roster.servicedesk[0] ?? s.roster.noc[0])
              : s.roster.noc[0]
        const due = now() + reply.delayMin * MINUTE
        set((st) => ({
          pendingChat: [
            ...st.pendingChat,
            {
              due,
              message: {
                id: `reply-${reply.id}-${msg.id}`,
                at: due,
                channel: msg.channel,
                from: from.name,
                me: false,
                text: reply.text,
                action: null,
              },
              effect: reply,
            },
          ],
        }))
      }
      if (action?.kind === 'fraud-request' && action.target)
        get().requestCrm(
          action.target,
          action.subtype === 'sim' ? 'sim' : action.subtype === 'block' ? 'block' : 'crm',
          action.incident,
          // the shift's own answer already says it is done
          { quiet: !!reply },
        )
    },

    openCustomer(msisdn) {
      const s = session()
      const st = get()
      const t = now()
      const clean = msisdn.replace(/\s+/g, '')
      // allowed context: the number appears in an open incident, the ticket or a bookmark
      const open = currentIncidents(s.dataset, t).filter((i) => i.status !== 'Closed')
      const inIncident =
        open.some((i) => {
          const ents = incidentEntities(s.dataset, i, t)
          if (ents.some((e) => e.value.includes(clean))) return true
          return alertsOf(s.dataset, i, t).some(
            (a) =>
              String(a.ExtendedProperties ?? '').includes(clean) ||
              String(a.Description ?? '').includes(clean),
          )
        }) ||
        Object.values(st.ticket).some((v) => typeof v === 'string' && v.includes(clean)) ||
        st.bookmarks.some((b) => JSON.stringify(b.row ?? '').includes(clean))
      sfx.click()
      const openings = [...st.customerOpenings, { at: t, msisdn: clean, inIncident }]
      set({ customerFocus: clean, customerOpenings: openings })
      s.dataset.injectRaw('CrmAudit_CL', {
        TimeGenerated: t,
        _IngestionTime: t + 30_000,
        AgentId: s.player.upn,
        AgentRole: 'SOC',
        Channel: 'soc-tool',
        StoreId: '',
        CustomerId: '',
        Msisdn: clean,
        Action: 'ViewCustomer',
        VerificationMethod: 'n/a',
        Override: false,
        OverrideReason: '',
        CaseId: inIncident ? 'incident' : '',
        SourceIp: '10.20.9.15',
      })
      get().act(
        'customer.open',
        `Klantdossier ${clean} geopend${inIncident ? '' : ' zonder incidentcontext'}`,
        { msisdn: clean, inIncident },
        inIncident ? 'ok' : 'warn',
      )
      const outside = openings.filter((o) => !o.inIncident).length
      if (outside > 5 && !st.customerAlertRaised) {
        const alertId = mailId('a')
        s.dataset.injectRaw('SecurityAlert', {
          TimeGenerated: t + MINUTE,
          _IngestionTime: t + MINUTE,
          AlertName: 'Excessive customer record access by SOC account',
          AlertSeverity: 'Medium',
          AlertType: 'NK-CRM-001',
          CompromisedEntity: s.player.upn,
          Description: `${s.player.upn} opened ${outside} customer records without an incident or ticket reference in this shift.`,
          DisplayName: 'Excessive customer record access by SOC account',
          Entities: JSON.stringify([
            {
              $id: '2',
              Type: 'account',
              Name: s.player.upn.split('@')[0],
              UPNSuffix: 'noordkabel.example',
            },
          ]),
          ExtendedProperties: JSON.stringify({
            Openings: String(outside),
            Window: 'shift',
            Source: 'CrmAudit_CL',
          }),
          ProductName: 'Azure Sentinel',
          ProviderName: 'ASI Scheduled Alerts',
          RemediationSteps:
            '["Confirm with the analyst and the shift lead why the records were opened.","Report to the privacy officer if no incident reference exists."]',
          StartTime: openings[0].at,
          EndTime: t,
          ProcessingEndTime: t + MINUTE,
          Status: 'New',
          SystemAlertId: alertId,
          Tactics: 'Collection',
          Techniques: 'T1213',
          VendorName: 'Microsoft',
          VendorOriginalId: alertId,
          IsIncident: false,
          ConfidenceLevel: 'Unknown',
          ConfidenceScore: null,
        })
        const n = 90000 + openings.length
        s.dataset.injectRaw('SecurityIncident', {
          TimeGenerated: t + MINUTE + 2000,
          _IngestionTime: t + MINUTE + 2000,
          IncidentName: mailId('i'),
          IncidentNumber: n,
          Title: 'Excessive customer record access by SOC account',
          Description: `${s.player.upn} opened ${outside} customer records without an incident or ticket reference.`,
          Severity: 'Medium',
          Status: 'New',
          Classification: '',
          ClassificationReason: '',
          ClassificationComment: '',
          Owner: { objectId: null, email: null, assignedTo: null, userPrincipalName: null },
          Labels: [],
          FirstActivityTime: openings[0].at,
          LastActivityTime: t,
          CreatedTime: t + MINUTE + 2000,
          LastModifiedTime: t + MINUTE + 2000,
          ClosedTime: null,
          AlertIds: [alertId],
          BookmarkIds: [],
          Comments: [],
          RelatedAnalyticRuleIds: [],
          AdditionalData: {
            alertsCount: 1,
            bookmarksCount: 0,
            commentsCount: 0,
            alertProductNames: ['Azure Sentinel'],
            tactics: ['Collection'],
            techniques: ['T1213'],
          },
          ProviderName: 'Azure Sentinel',
          ProviderIncidentId: String(n),
          ModifiedBy: 'Incident creation',
          Tasks: [],
        })
        set({ customerAlertRaised: true })
        get().act(
          'customer.alert',
          'Te veel dossiers zonder incident: er staat nu een alert op jouw account',
          { openings: outside },
          'warn',
        )
      }
    },
    requestCrm(msisdn, kind, incident, opts) {
      const t = now()
      const r: CrmRequest = {
        id: mailId('r'),
        at: t,
        due: t + (kind === 'block' ? 4 : kind === 'sim' ? 14 : 9) * MINUTE,
        msisdn: msisdn.replace(/\s+/g, ''),
        kind,
        done: false,
        quiet: opts?.quiet,
      }
      set((st) => ({ crmRequests: [...st.crmRequests, r] }))
      get().act(
        'customer.request',
        `Verzoek aan fraudedesk: ${kind === 'sim' ? 'SIM-historie' : kind === 'block' ? 'blokkade' : 'CRM-detail'} ${r.msisdn}`,
        { msisdn: r.msisdn, kind, incident },
      )
    },

    setTicket(patch) {
      set((st) => ({ ticket: { ...st.ticket, ...patch } }))
    },
    saveTicket() {
      const st = get()
      const t = now()
      const { versions: _v, ...snapshot } = st.ticket
      void _v
      sfx.click()
      pulse('ticket-saved')
      set({
        ticket: {
          ...st.ticket,
          savedAt: t,
          versions: [...st.ticket.versions, { at: t, snapshot: { ...snapshot, savedAt: t } }],
        },
      })
      get().act(
        'ticket.save',
        `Ticket opgeslagen${st.ticket.incident ? ` voor incident ${st.ticket.incident}` : ''}`,
        { ...snapshot },
      )
      const waiting = get().certWaiting
      const s = session()
      if (
        waiting &&
        certQuestions(deriveState(get().journal), waiting.incident).every((q) => q.answered)
      ) {
        const p = certTakeover(s.roster, waiting.incident, waiting.key)
        const due = t + p.delayMs
        set((cur) => ({
          certWaiting: null,
          pendingChat: [
            ...cur.pendingChat,
            {
              due,
              message: {
                id: `cert-takeover-${waiting.key}`,
                at: due,
                channel: 'cert',
                from: p.from.name,
                me: false,
                text: p.text,
                action: null,
              },
            },
          ],
        }))
      }
    },
    setNotifications(patch) {
      set((st) => ({ notifications: { ...st.notifications, ...patch } }))
    },
    submitNotification(kind) {
      const st = get()
      const t = now()
      const n = st.notifications
      if (kind === 'cbwEarly') {
        const e = n.cbwEarly
        const missing = [
          !e.awareAt && 'tijdstip van kennisneming',
          !e.unlawful && 'vermoeden van onrechtmatig of kwaadwillig handelen',
          !e.crossBorder && 'mogelijk grensoverschrijdend effect',
          !(e.contactName && (e.contactPhone || e.contactEmail)) &&
            'contactgegevens van de functionaris',
        ].filter(Boolean)
        if (missing.length) {
          sfx.error()
          get().act(
            'notify.refused',
            `Vroegtijdige waarschuwing mist: ${missing.join(', ')}`,
            { kind },
            'error',
          )
          return
        }
        set({ notifications: { ...n, cbwEarly: { ...e, submittedAt: t } } })
      } else if (kind === 'cbw72') {
        if (!n.cbwEarly.submittedAt) {
          sfx.error()
          get().act(
            'notify.refused',
            'De 72-uursmelding volgt op de vroegtijdige waarschuwing',
            { kind },
            'error',
          )
          return
        }
        set({ notifications: { ...n, cbw72: { ...n.cbw72, submittedAt: t } } })
      } else {
        const a = n.avg
        const missing = [
          !a.awareAt && 'tijdstip van kennisneming',
          !a.nature && 'aard van de inbreuk',
          !a.contact && 'contactgegevens FG of contactpunt',
          !a.consequences && 'waarschijnlijke gevolgen',
          !a.measures && 'maatregelen',
        ].filter(Boolean)
        if (missing.length) {
          sfx.error()
          get().act('notify.refused', `AVG-melding mist: ${missing.join(', ')}`, { kind }, 'error')
          return
        }
        set({ notifications: { ...n, avg: { ...a, submittedAt: t } } })
      }
      sfx.send()
      pulse('notify')
      const label =
        kind === 'cbwEarly'
          ? 'Cbw vroegtijdige waarschuwing'
          : kind === 'cbw72'
            ? 'Cbw 72-uursmelding'
            : 'AVG-datalekmelding'
      get().act(`notify.${kind}`, `${label} ingediend (simulatie)`, {
        kind,
        form: get().notifications[kind],
      })
    },
    setHandover(patch) {
      set((st) => ({ handover: { ...st.handover, ...patch } }))
    },
    submitHandover() {
      const st = get()
      const t = now()
      if (!st.handover.first.trim()) {
        sfx.error()
        get().act(
          'handover.refused',
          'Overdracht mist wat de volgende ploeg als eerste moet doen',
          undefined,
          'error',
        )
        return
      }
      sfx.send()
      set({ handover: { ...st.handover, submittedAt: t }, shiftClosed: true })
      get().act('handover.submit', 'Dienst overgedragen', { ...st.handover })
      st.session?.clock.pause()
    },

    act(kind, label, detail, tone = 'ok') {
      const t = now()
      const a: Action = {
        id: `a${++actionId}`,
        at: t,
        wall: Date.now(),
        kind,
        label,
        detail: withIncidentTitle(detail, get().session?.dataset ?? null, t),
      }
      set((st) => ({
        journal: [...st.journal, a],
        feedback: { id: ++feedbackId, at: t, text: label, tone },
      }))
    },
    note(kind, label, detail) {
      const t = now()
      const a: Action = { id: `a${++actionId}`, at: t, wall: Date.now(), kind, label, detail }
      set((st) => ({ journal: [...st.journal, a] }))
    },

    openDebrief() {
      const s = session()
      if (!s.clock.paused) s.clock.pause()
      sfx.nav()
      set({ debriefOpen: true, clock: s.clock.state() })
    },
    closeDebrief() {
      const s = session()
      if (s.clock.paused && !get().shiftClosed) s.clock.resume()
      sfx.nav()
      set({ debriefOpen: false, clock: s.clock.state() })
    },
    setResolution(text) {
      set({ resolution: text })
    },
    setAnswerKey(v) {
      sfx.click()
      set({ answerKey: v })
      get().note('trainer.answerkey', v ? 'Antwoordsleutel aan' : 'Antwoordsleutel uit')
    },
    setTrainerNote(text) {
      set({ trainerNote: text })
    },
    setDossier(v) {
      sfx.click()
      if (typeof localStorage !== 'undefined')
        localStorage.setItem('shiftlab.dossier', v ? 'on' : 'off')
      set({ dossier: v })
      get().note('trainer.dossier', v ? 'Dossier aan' : 'Dossier uit')
    },
    trainerInject(inject) {
      const s = session()
      const run = s.run
      if (!run) {
        get().act('trainer.inject.refused', 'Geen dienst geladen', undefined, 'error')
        return
      }
      const t = now()
      const r: ResolvedInject = { inject, at: t }
      if (inject.kind === 'rows') {
        for (const x of inject.rows)
          s.dataset.inject(inject.table, t + (x.offsetMin ?? 0) * MINUTE, { ...x.row })
      } else if (inject.kind === 'outage') {
        s.dataset.addOutage({
          table: inject.table,
          from: t + inject.fromMin * MINUTE,
          to: t + inject.toMin * MINUTE,
          where: inject.where,
        })
      } else if (inject.kind === 'timing') {
        run.applyTiming(s.dataset, inject)
      } else if (inject.kind !== 'reply') {
        set((st) => ({ pendingInjects: [...st.pendingInjects, { due: t, inject: r }] }))
      }
      get().note('trainer.inject', `Inject van de trainer: ${inject.kind} ${inject.id}`, {
        kind: inject.kind,
        id: inject.id,
      })
    },
  }
})

let stopSync: (() => void) | null = null

/** The investigation state derived from the journal; memoised per journal length. */
export function useInvestigation(): InvestigationState {
  const journal = useWorkplace((s) => s.journal)
  return useMemo(() => deriveState(journal), [journal])
}

/** Selector helpers. */
export function useSession(): Session {
  const s = useWorkplace((st) => st.session)
  if (!s) throw new Error('No session')
  return s
}

export function useNow(): number {
  return useWorkplace((st) => st.clock.now)
}

/**
 * Incident numbers differ per seed, so a shift cannot name one. Every action
 * that concerns an incident also carries the incident's title, and a shift's
 * expected action matches on that ("the net group alert", not "12300").
 */
function withIncidentTitle(
  detail: Record<string, unknown> | undefined,
  dataset: Session['dataset'] | null,
  t: number,
): Record<string, unknown> | undefined {
  if (!detail || !dataset) return detail
  const nested = detail.action as Record<string, unknown> | undefined
  const n = Number(detail.incident ?? nested?.incident)
  if (!Number.isFinite(n) || n <= 0 || detail.incidentTitle) return detail
  const inc = currentIncidents(dataset, t).find((i) => i.number === n)
  // the entities tell two incidents of one rule apart: whose inbox rule, which host
  return inc
    ? {
        ...detail,
        incidentTitle: inc.title,
        incidentEntities: incidentEntities(dataset, inc, t)
          .map((e) => e.value)
          .join(' '),
      }
    : detail
}
