// The investigation state: what the player has looked at and done, derived
// from the journal alone. Colleagues answer from this, never from the typed
// text; the grader reads it next to the shift's expectations.

export interface JournalEntry {
  id: string
  at: number
  kind: string
  label: string
  detail?: Record<string, unknown>
}

export interface Query {
  at: number
  query: string
  rows: number
  tables: string[]
}

export interface EntityLook {
  at: number
  kind: string
  value: string
}

export interface Escalation {
  at: number
  channel: string
  incident: number | null
  text: string
}

export interface Request {
  at: number
  to: 'fraud' | 'noc'
  subtype: string
  target: string
  incident: number | null
}

export interface TicketSnapshot {
  at: number
  incident: number | null
  who: string
  what: string
  when: string
  where: string
  impact: string
  nextStep: string
  evidence: number
  priority: string
  restricted: boolean
  classification: string
}

export interface InvestigationState {
  /** Tables an executed query read, with how often. */
  tablesSearched: Record<string, number>
  queries: Query[]
  entities: EntityLook[]
  incidentsOpened: number[]
  incidentsAssigned: number[]
  incidentsClosed: { incident: number; classification: string; at: number }[]
  incidentsCommented: number[]
  bookmarks: number
  bookmarkTables: string[]
  mailsRead: string[]
  mailsSent: number
  chatMessages: number
  escalations: Escalation[]
  helpAsked: number
  statusGiven: number
  requests: Request[]
  customerOpenings: { at: number; msisdn: string; inIncident: boolean }[]
  ticket: TicketSnapshot | null
  ticketSaves: number
  notifications: { cbwEarly: number | null; cbw72: number | null; avg: number | null }
  handoverAt: number | null
  firstAssignAt: number | null
  firstActionAt: number | null
  refused: number
  windows: string[]
  /** Every journal kind in order, for the order rules. */
  sequence: { at: number; kind: string }[]
}

const TABLE_NAMES = [
  'SecurityEvent',
  'Event',
  'SigninLogs',
  'AADNonInteractiveUserSignInLogs',
  'AADUserRiskEvents',
  'EmailEvents',
  'EmailUrlInfo',
  'UrlClickEvents',
  'EmailPostDeliveryEvents',
  'OfficeActivity',
  'AuditLogs',
  'MicrosoftGraphActivityLogs',
  'DnsEvents',
  'CommonSecurityLog',
  'Syslog',
  'DeviceProcessEvents',
  'DeviceNetworkEvents',
  'DeviceLogonEvents',
  'SecurityAlert',
  'SecurityIncident',
  'CrmAudit_CL',
  'SimChange_CL',
  'PortalLogin_CL',
  'ServiceDesk_CL',
  'Watchlist',
]

function tablesIn(query: string, reported: unknown): string[] {
  const out = new Set<string>()
  if (Array.isArray(reported)) for (const t of reported) if (typeof t === 'string') out.add(t)
  for (const t of TABLE_NAMES) if (new RegExp(`\\b${t}\\b`).test(query)) out.add(t)
  if (/_GetWatchlist\s*\(/.test(query)) out.add('Watchlist')
  return [...out]
}

export function emptyState(): InvestigationState {
  return {
    tablesSearched: {},
    queries: [],
    entities: [],
    incidentsOpened: [],
    incidentsAssigned: [],
    incidentsClosed: [],
    incidentsCommented: [],
    bookmarks: 0,
    bookmarkTables: [],
    mailsRead: [],
    mailsSent: 0,
    chatMessages: 0,
    escalations: [],
    helpAsked: 0,
    statusGiven: 0,
    requests: [],
    customerOpenings: [],
    ticket: null,
    ticketSaves: 0,
    notifications: { cbwEarly: null, cbw72: null, avg: null },
    handoverAt: null,
    firstAssignAt: null,
    firstActionAt: null,
    refused: 0,
    windows: [],
    sequence: [],
  }
}

const QUIET = new Set(['window.open', 'clock.pause', 'clock.resume', 'clock.factor'])

export function deriveState(journal: JournalEntry[]): InvestigationState {
  const s = emptyState()
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  const uniq = (arr: number[], n: number | null) => {
    if (n !== null && !arr.includes(n)) arr.push(n)
  }
  for (const a of journal) {
    const d = a.detail ?? {}
    if (!QUIET.has(a.kind)) {
      s.sequence.push({ at: a.at, kind: a.kind })
      if (s.firstActionAt === null) s.firstActionAt = a.at
    }
    if (a.kind.endsWith('.refused')) s.refused++
    switch (a.kind) {
      case 'window.open':
        if (!s.windows.includes(str(d.id))) s.windows.push(str(d.id))
        break
      case 'logs.run': {
        const tables = tablesIn(str(d.query), d.tables)
        for (const t of tables) s.tablesSearched[t] = (s.tablesSearched[t] ?? 0) + 1
        s.queries.push({ at: a.at, query: str(d.query), rows: num(d.rows) ?? 0, tables })
        break
      }
      case 'entity.open':
        s.entities.push({ at: a.at, kind: str(d.kind), value: str(d.value) })
        break
      case 'incident.open':
        uniq(s.incidentsOpened, num(d.incident))
        break
      case 'incident.assign':
        uniq(s.incidentsAssigned, num(d.incident))
        if (s.firstAssignAt === null) s.firstAssignAt = a.at
        break
      case 'incident.close': {
        const n = num(d.incident)
        if (n !== null)
          s.incidentsClosed.push({ incident: n, classification: str(d.classification), at: a.at })
        break
      }
      case 'incident.comment':
        uniq(s.incidentsCommented, num(d.incident))
        break
      case 'logs.bookmark':
        s.bookmarks++
        if (d.table && !s.bookmarkTables.includes(str(d.table))) s.bookmarkTables.push(str(d.table))
        break
      case 'logs.bookmark.query':
        s.bookmarks++
        break
      case 'mail.open':
        s.mailsRead.push(str(d.subject) || a.label.replace(/^Mail geopend: /, ''))
        break
      case 'mail.send':
        s.mailsSent++
        break
      case 'chat.message':
        s.chatMessages++
        break
      case 'chat.escalate':
        s.escalations.push({
          at: a.at,
          channel: str(d.channel),
          incident: num((d.action as Record<string, unknown> | undefined)?.incident),
          text: str((d.action as Record<string, unknown> | undefined)?.text) || str(d.text),
        })
        break
      case 'chat.help':
        s.helpAsked++
        break
      case 'chat.status':
        s.statusGiven++
        break
      case 'chat.fraud-request':
      case 'chat.noc-request': {
        const act = (d.action as Record<string, unknown> | undefined) ?? {}
        s.requests.push({
          at: a.at,
          to: a.kind === 'chat.fraud-request' ? 'fraud' : 'noc',
          subtype: str(act.subtype),
          target: str(act.target),
          incident: num(act.incident),
        })
        break
      }
      case 'customer.open':
        s.customerOpenings.push({
          at: a.at,
          msisdn: str(d.msisdn),
          inIncident: d.inIncident === true,
        })
        break
      case 'ticket.save':
        s.ticketSaves++
        s.ticket = {
          at: a.at,
          incident: num(d.incident),
          who: str(d.who),
          what: str(d.what),
          when: str(d.when),
          where: str(d.where),
          impact: str(d.impact),
          nextStep: str(d.nextStep),
          evidence: Array.isArray(d.evidence) ? d.evidence.length : 0,
          priority: str(d.priority),
          restricted: d.restricted === true,
          classification: str(d.classification),
        }
        break
      case 'notify.cbwEarly':
        s.notifications.cbwEarly = a.at
        break
      case 'notify.cbw72':
        s.notifications.cbw72 = a.at
        break
      case 'notify.avg':
        s.notifications.avg = a.at
        break
      case 'handover.submit':
        s.handoverAt = a.at
        break
    }
  }
  return s
}

/** The seven questions a CERT asks at every escalation, and whether the state can answer them. */
export interface CertQuestion {
  id: 'seen' | 'since' | 'scope' | 'impact' | 'done' | 'evidence' | 'who'
  question: string
  answered: boolean
  /** What would answer it, in words for the player. */
  how: string
}

export function certQuestions(
  s: InvestigationState,
  incident: number | null = null,
): CertQuestion[] {
  const t = s.ticket
  const ticketFor = t && (incident === null || t.incident === incident || t.incident === null)
  const closedOrRequested =
    s.incidentsClosed.length > 0 || s.requests.length > 0 || s.incidentsAssigned.length > 0
  return [
    {
      id: 'seen',
      question: 'Wat is er precies gezien: bron, tijd in UTC, entiteit?',
      answered: s.queries.length > 0 && !!ticketFor && !!t?.what,
      how: 'Een query in Logs op de bron, en het veld "wat" van het ticket ingevuld.',
    },
    {
      id: 'since',
      question: 'Sinds wanneer, en is het nog gaande?',
      answered: !!ticketFor && !!t?.when,
      how: 'Het veld "wanneer" van het ticket: eerste en laatste activiteit, met tijdzone.',
    },
    {
      id: 'scope',
      question: 'Welke systemen en accounts zijn geraakt, en welke mogelijk?',
      answered: s.entities.length > 0 && !!ticketFor && !!t?.who,
      how: 'De entiteitspagina van het account of de host bekijken, en "wie" in het ticket.',
    },
    {
      id: 'impact',
      question: 'Wat is de impact op dienstverlening en klanten, nu en verwacht?',
      answered: !!ticketFor && !!t?.impact,
      how: 'Het veld "impact" van het ticket, ook als het "geen" is.',
    },
    {
      id: 'done',
      question: 'Wat is al gedaan, en door wie?',
      answered: closedOrRequested,
      how: 'Het incident toewijzen, en wat je hebt aangevraagd of gesloten.',
    },
    {
      id: 'evidence',
      question: 'Welk bewijs is veiliggesteld?',
      answered: s.bookmarks > 0,
      how: 'Minstens een rij of query als bewijs in het ticket (Bookmark in Logs).',
    },
    {
      id: 'who',
      question: 'Wie weet ervan, en wie moet het nog weten?',
      answered: s.statusGiven > 0 || s.chatMessages > 0 || s.mailsSent > 0,
      how: 'Een status in #soc, zodat de shift lead het weet.',
    },
  ]
}

/** What L2 would point at next, from the state. Empty when there is nothing obvious. */
export function l2Hints(s: InvestigationState): string[] {
  const out: string[] = []
  const searched = (t: string) => (s.tablesSearched[t] ?? 0) > 0
  if (s.incidentsAssigned.length === 0)
    out.push('Wijs het incident eerst aan jezelf toe; dan zie ik in de wachtrij dat jij erop zit.')
  if (s.entities.length === 0)
    out.push(
      'Open de entiteitspagina van het account of de host uit de alert. Eerste en laatste activiteit, watchlist, Entra-gegevens: dat is je eerste minuut.',
    )
  if (s.entities.some((e) => e.kind === 'account') && !searched('SigninLogs'))
    out.push(
      'Heb je SigninLogs van die gebruiker al naast de VPN-log gelegd? Zelfde tijdvenster, kijk naar IPAddress en ResultType.',
    )
  if (s.entities.some((e) => e.kind === 'host') && !searched('SecurityEvent'))
    out.push(
      'Voor die host: SecurityEvent 4624 en 4688 in het uur rond de alert. Wie logde in, en wat draaide daarna?',
    )
  if (s.queries.length > 0 && s.bookmarks === 0)
    out.push(
      'Zet wat je ziet als bewijs in het ticket (Bookmark in Logs), anders moet je het straks opnieuw zoeken.',
    )
  if (s.ticketSaves === 0)
    out.push(
      'Begin het ticket met wie, wat, wanneer, waar. Ook als je nog niet alles weet; ik lees mee.',
    )
  else if (s.ticket && !s.ticket.when)
    out.push(
      'Je ticket mist "wanneer". Eerste en laatste activiteit in UTC, dan kan ik de tijdlijn volgen.',
    )
  if (s.queries.length > 0 && s.queries.every((q) => q.rows === 0))
    out.push(
      'Al je queries geven nul rijen. Check het tijdbereik rechtsboven in Logs: de alert ligt misschien buiten de laatste 24 uur.',
    )
  return out
}
