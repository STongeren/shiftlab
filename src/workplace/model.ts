// Types shared by the workplace store and its windows.
import type { Row } from '../engine/generator'

export type WindowId =
  | 'incidents'
  | 'logs'
  | 'entity'
  | 'watchlists'
  | 'mail'
  | 'chat'
  | 'customer'
  | 'knowledge'
  | 'ticket'
  | 'notify'
  | 'handover'
  | 'clock'
  | 'trainer'

export const WINDOW_TITLES: Record<WindowId, string> = {
  incidents: 'Incidents',
  logs: 'Logs',
  entity: 'Entities',
  watchlists: 'Watchlists',
  mail: 'Mail',
  chat: 'Chat',
  customer: 'Klantdossier',
  knowledge: 'Kennisbank',
  ticket: 'Ticket',
  notify: 'Meldingen',
  handover: 'Overdracht',
  clock: 'Klok',
  trainer: 'Trainer',
}

export interface Player {
  name: string
  upn: string
  email: string
  role: string
  objectId: string
}

export interface TimeRange {
  from: number
  to: number
}

export interface Bookmark {
  id: string
  at: number
  kind: 'row' | 'query'
  query: string
  timeRange: TimeRange | null
  table: string | null
  row: Row | null
  note: string
}

/** Every player action, in simulation time. The grader (MP5) reads this. */
export interface Action {
  id: string
  at: number
  wall: number
  kind: string
  label: string
  detail?: Record<string, unknown>
}

export type MailKind = 'internal' | 'user-report' | 'external' | 'phishing' | 'notice' | 'sent'

export interface Mail {
  id: string
  at: number
  folder: 'inbox' | 'sent'
  kind: MailKind
  from: string
  fromName: string
  to: string[]
  cc: string[]
  subject: string
  body: string
  headers: string
  read: boolean
  attachments: { name: string; size: string }[]
  inReplyTo: string | null
}

export type ChannelId = 'soc' | 'cert' | 'noc' | 'noc-change' | 'fraudedesk' | 'servicedesk'

export const CHANNELS: { id: ChannelId; name: string; topic: string }[] = [
  { id: 'soc', name: 'soc', topic: 'L1, L2 en shift lead. Alles over de wachtrij.' },
  { id: 'cert', name: 'cert-oncall', topic: 'CERT-piket. Alleen voor escalaties.' },
  { id: 'noc', name: 'noc', topic: 'Netwerkoperatie, 24/7.' },
  { id: 'noc-change', name: 'noc-change', topic: 'Geplande wijzigingen en changes.' },
  { id: 'fraudedesk', name: 'fraudedesk', topic: 'Fraude, SIM-wissels, klantverzoeken.' },
  {
    id: 'servicedesk',
    name: 'servicedesk',
    topic: 'Meldingen van medewerkers, verzoeken aan IT-beheer.',
  },
]

export type ActionKind =
  'escalate' | 'help' | 'status' | 'fraud-request' | 'noc-request' | 'it-request'

export interface StructuredAction {
  kind: ActionKind
  incident: number | null
  subtype: string
  target: string
  text: string
}

export interface ChatMessage {
  id: string
  at: number
  channel: ChannelId
  from: string
  me: boolean
  text: string
  action: StructuredAction | null
}

export interface Colleague {
  name: string
  upn: string
  role: string
  channels: ChannelId[]
  /** Local hours on duty; outside them replies take longer. */
  onDuty: [number, number]
}

export type Priority = '' | 'P1' | 'P2' | 'P3' | 'P4'
export type TicketStatus = 'Open' | 'In behandeling' | 'Wacht op' | 'Gesloten'
export type Classification = '' | 'TruePositive' | 'BenignPositive' | 'FalsePositive'

export interface Ticket {
  incident: number | null
  who: string
  what: string
  when: string
  where: string
  impact: string
  evidence: string[]
  nextStep: string
  priority: Priority
  status: TicketStatus
  classification: Classification
  restricted: boolean
  savedAt: number | null
  versions: { at: number; snapshot: Omit<Ticket, 'versions'> }[]
}

export const EMPTY_TICKET: Ticket = {
  incident: null,
  who: '',
  what: '',
  when: '',
  where: '',
  impact: '',
  evidence: [],
  nextStep: '',
  priority: '',
  status: 'Open',
  classification: '',
  restricted: false,
  savedAt: null,
  versions: [],
}

export type YesNoUnknown = '' | 'ja' | 'nee' | 'onbekend'

export interface CbwEarlyWarning {
  /** Tijdstip van kennisneming, UTC ms. */
  awareAt: number | null
  unlawful: YesNoUnknown
  unlawfulNote: string
  crossBorder: YesNoUnknown
  crossBorderNote: string
  contactName: string
  contactRole: string
  contactPhone: string
  contactEmail: string
  startTime: string
  natureAndImpact: string
  recoveryEstimate: string
  measures: string
  submittedAt: number | null
}

export interface Cbw72h {
  update: string
  assessment: string
  iocs: string
  crossBorderInfo: string
  submittedAt: number | null
}

export interface AvgNotification {
  awareAt: number | null
  nature: string
  categories: string
  count: string
  contact: string
  consequences: string
  measures: string
  submittedAt: number | null
}

export interface Notifications {
  cbwEarly: CbwEarlyWarning
  cbw72: Cbw72h
  avg: AvgNotification
}

export const EMPTY_NOTIFICATIONS: Notifications = {
  cbwEarly: {
    awareAt: null,
    unlawful: '',
    unlawfulNote: '',
    crossBorder: '',
    crossBorderNote: '',
    contactName: '',
    contactRole: '',
    contactPhone: '',
    contactEmail: '',
    startTime: '',
    natureAndImpact: '',
    recoveryEstimate: '',
    measures: '',
    submittedAt: null,
  },
  cbw72: { update: '', assessment: '', iocs: '', crossBorderInfo: '', submittedAt: null },
  avg: {
    awareAt: null,
    nature: '',
    categories: '',
    count: '',
    contact: '',
    consequences: '',
    measures: '',
    submittedAt: null,
  },
}

export interface Handover {
  open: string
  done: string
  pending: string
  first: string
  submittedAt: number | null
}

export interface CustomerOpening {
  at: number
  msisdn: string
  inIncident: boolean
}

export type CrmRequestKind = 'crm' | 'sim' | 'block'

export interface CrmRequest {
  id: string
  at: number
  due: number
  msisdn: string
  kind: CrmRequestKind
  done: boolean
  /** The shift already answers this request in the chat: no second, generic reply. */
  quiet?: boolean
}

export type EntityKind = 'account' | 'host' | 'ip'

export interface EntityRef {
  kind: EntityKind
  value: string
}

export interface Feedback {
  id: number
  at: number
  text: string
  tone: 'ok' | 'warn' | 'error'
}
