// The shift format. A shift is content: metadata, level switches, injects on
// simulation time, the truth, expected actions, a rubric per field and the
// debrief. Nothing in here runs; src/shifts/run.ts turns a shift into a
// session and the store delivers the injects. See docs/DIENST-SCHRIJVEN.md.
import type { Dataset, HourCtx, Rng, Row, World } from '../engine/generator'
import type { ChannelId, WindowId } from '../workplace/model'

// ---------------------------------------------------------------- levels

export type LevelId = '0' | '1' | '2a' | '2b' | '3' | '4'

export interface LevelSpec {
  id: LevelId
  name: string
  /** Clock factor the level runs at. The trainer can still change it. */
  factor: number
  /** How many of the shift's incidents are switched on. */
  incidents: number
  /** Escalation to L2 and CERT is part of the exercise. */
  escalation: boolean
  /** L2 gives hints from the investigation state (MP5). */
  hints: boolean
  /** Missing source, late logs, clock skew. */
  friction: boolean
  /** Level 0 only: one assignment per window and a working query per table. */
  tour: boolean
  /** Reserved names: the format knows them, no shift plays them in project 1. */
  reserved: boolean
  description: string
}

export const LEVELS: Record<LevelId, LevelSpec> = {
  '0': {
    id: '0',
    name: 'Rondleiding',
    factor: 2,
    incidents: 0,
    escalation: false,
    hints: false,
    friction: false,
    tour: true,
    reserved: false,
    description:
      'Stap voor stap langs de vensters en de belangrijkste tabellen. De klok loopt langzamer.',
  },
  '1': {
    id: '1',
    name: 'L1: triage',
    factor: 4,
    incidents: 1,
    escalation: true,
    hints: true,
    friction: false,
    tour: false,
    reserved: false,
    description: 'Ruis plus een echt incident. Escaleren mag, L2 helpt, de CERT vraagt terug.',
  },
  '2a': {
    id: '2a',
    name: 'L2: onderzoek',
    factor: 6,
    incidents: 2,
    escalation: true,
    hints: false,
    friction: false,
    tour: false,
    reserved: false,
    description: 'Twee incidenten. Tijdlijn, blast radius en bewijs zijn van jou.',
  },
  '2b': {
    id: '2b',
    name: 'L2: onderzoek met frictie',
    factor: 6,
    incidents: 2,
    escalation: true,
    hints: false,
    friction: true,
    tour: false,
    reserved: false,
    description:
      'Als 2a, plus een bron die ontbreekt, logs die laat komen en een klok die afwijkt.',
  },
  '3': {
    id: '3',
    name: 'CERT on-call',
    factor: 6,
    incidents: 2,
    escalation: true,
    hints: false,
    friction: true,
    tour: false,
    reserved: true,
    description: 'Gereserveerd. Coordineren, containment kiezen, meldplicht beslissen.',
  },
  '4': {
    id: '4',
    name: 'Dienstleider',
    factor: 6,
    incidents: 3,
    escalation: true,
    hints: false,
    friction: true,
    tour: false,
    reserved: true,
    description: 'Gereserveerd. Onderbrekingen, een tweede P1, overdracht aan de volgende ploeg.',
  },
}

export const PLAYABLE_LEVELS: LevelId[] = ['0', '1', '2a', '2b']

// ---------------------------------------------------------------- metadata

export type Weekday = 'ma' | 'di' | 'wo' | 'do' | 'vr' | 'za' | 'zo'
export const WEEKDAY_INDEX: Record<Weekday, number> = {
  zo: 0,
  ma: 1,
  di: 2,
  wo: 3,
  do: 4,
  vr: 5,
  za: 6,
}

export type EntryPoint =
  | 'siem-alert'
  | 'noc-ticket'
  | 'servicedesk'
  | 'external-cert'
  | 'bank'
  | 'fraud-rule'
  | 'colleague'

export const ENTRY_LABELS: Record<EntryPoint, string> = {
  'siem-alert': 'SIEM-alert',
  'noc-ticket': 'NOC-ticket',
  servicedesk: 'melding via de klantenservice of servicedesk',
  'external-cert': 'mail van een externe CERT',
  bank: 'melding van een bank',
  'fraud-rule': 'regel van de fraudedesk',
  colleague: 'melding van een collega',
}

export interface ShiftMeta {
  /** Stable id, also the key in the shift registry and in the saved results. */
  id: string
  name: string
  telco: string
  /** Day of the week and local start time; the loader picks the next such day. */
  day: Weekday
  startLocal: string
  /** Simulation hours. */
  hours: number
  /** Seeds that are known to work: prefix-01 to prefix-count. */
  seeds: { prefix: string; count: number }
  /** Dutch, shown before the shift. Explains the clock factor. */
  briefing: string
  /** Levels this shift can be played on. */
  levels: LevelId[]
  /** Noise volume for the generator, 1 is the designed estate. */
  density?: number
  /**
   * What the shift is about, for the trainer and the debrief. The player never
   * sees it before the debrief: a shift with its answer in the title is a quiz.
   */
  topic?: string
}

// ---------------------------------------------------------------- injects

/** Who speaks or writes: a role in the roster, or a literal name. */
export type Speaker =
  | {
      role:
        | 'l2'
        | 'lead'
        | 'cert'
        | 'noc'
        | 'noc2'
        | 'change'
        | 'fraud'
        | 'fraud2'
        | 'servicedesk'
        | 'servicedesk2'
    }
  | { name: string; upn?: string }

interface InjectBase {
  id: string
  /** Minutes after the start of the shift, simulation time. Negative is before the shift. */
  atMin: number
  /** Only on these levels; absent means every level. */
  levels?: LevelId[]
  /** Only when this incident is switched on. */
  incident?: string
  /** Skipped when the player already did this expected action: nobody asks what you already told them. */
  unlessDone?: string
  /** Skipped when the world changed this way: no question about a mail that was never sent. */
  unlessFlag?: string
  /** Only when the player already did this expected action: the colleague who was warned reports back. */
  ifDone?: string
}

export interface MailInject extends InjectBase {
  kind: 'mail'
  from: Speaker | { address: string; name: string; external: true; ip?: string; host?: string }
  to?: string[]
  cc?: string[]
  subject: string
  body: string
  mailKind?: 'internal' | 'user-report' | 'external' | 'phishing' | 'notice'
  auth?: {
    spf?: 'pass' | 'fail' | 'softfail' | 'none'
    dkim?: 'pass' | 'fail' | 'none'
    dmarc?: 'pass' | 'fail' | 'none' | 'bestguesspass'
  }
  attachments?: { name: string; size: string }[]
  /**
   * A reported message: the original as it reached the user, with its own
   * headers, appended under the body the way a report button or a forward
   * delivers it. This is where the player reads SPF, DKIM, DMARC and alignment.
   */
  forwarded?: {
    from: { address: string; name: string; ip: string; host?: string }
    to: string
    /** When the original arrived, minutes after the shift start. */
    atMin: number
    subject: string
    body: string
    auth?: {
      spf?: 'pass' | 'fail' | 'softfail' | 'none'
      dkim?: 'pass' | 'fail' | 'none'
      dmarc?: 'pass' | 'fail' | 'none' | 'bestguesspass'
    }
  }
}

/**
 * A desk's own answer to a player's message in its channel, when the message
 * matches: the servicedesk that called the user back. The first matching one
 * wins; {cast} placeholders work in both fields.
 */
export interface ChatAnswer {
  id: string
  channel: ChannelId
  /** A regular expression, case-insensitive, tested against the message. */
  match: string
  text: string
  levels?: LevelId[]
}

export interface ChatInject extends InjectBase {
  kind: 'chat'
  channel: ChannelId
  from: Speaker
  text: string
}

/** An incoming phone call. The servicedesk takes it and posts the transcript. */
export interface PhoneInject extends InjectBase {
  kind: 'phone'
  caller: string
  callerRole: string
  takenBy?: Speaker
  transcript: string[]
}

/** A SIEM alert with its incident, outside the analytics rules. */
export interface AlertInject extends InjectBase {
  kind: 'alert'
  /** An existing rule id (NK-001..) or a custom rule. */
  rule:
    | string
    | {
        id: string
        name: string
        severity: 'Informational' | 'Low' | 'Medium' | 'High'
        tactics: string[]
        techniques: string[]
        description: string
        query: string
      }
  compromisedEntity: string
  entities: Record<string, unknown>[]
  table: string
  /** Another product than the SIEM's own rules, for instance Identity Protection. */
  provider?: { productName: string; providerName: string; vendorName: string }
  /** Minutes relative to the shift start; default a few minutes before the alert. */
  startMin?: number
  endMin?: number
  count?: number
  description?: string
  extended?: Record<string, string>
}

/** Rows that truly happened at `atMin` plus each row's own offset. Timing per table applies. */
export interface RowsInject extends InjectBase {
  kind: 'rows'
  table: string
  rows: { offsetMin?: number; row: Row }[]
}

/** A source stops delivering: rows in the window never arrive. */
export interface OutageInject extends InjectBase {
  kind: 'outage'
  table: string
  /** Minutes relative to the shift start. */
  fromMin: number
  toMin: number
  /** Only rows with these column values, for instance one host. */
  where?: Record<string, string>
  /** Shown in the debrief. */
  reason: string
}

/** A source arrives late or with its clock off, from this moment on. */
export interface TimingInject extends InjectBase {
  kind: 'timing'
  table: string
  /** Only rows whose columns equal these values (as strings), for one device among many in a table. */
  where?: Record<string, string>
  delayMeanMin?: number
  delaySdMin?: number
  skewMin?: number
  reason: string
}

/** What the fraud desk or NOC answers when the player makes a request. */
export interface ReplyInject extends InjectBase {
  kind: 'reply'
  to: 'fraud' | 'noc' | 'it' | 'mail'
  /** fraud: crm, sim, block. noc: block-ip, isolate, change. it: revoke, inbox-rule, purge, block-sender. mail: send. */
  request: string
  /** Matches on the request target when given (msisdn, host, ip). */
  target?: string
  delayMin: number
  text: string
  /** mail: who answers, a name; {apClerkName} works. Without it the address book decides. */
  fromName?: string
  /** Only for a request made from this minute on; the first matching answer wins, so put it before the general one. */
  fromMin?: number
  /**
   * What carrying out the request changes in the world, at the moment the
   * answer arrives: a revoked token the attacker can no longer use. Gets the
   * time of the answer as `at`.
   */
  effect?: (c: ScriptCtx) => void
}

/** What a script inject gets: the dataset and its helpers at the inject's time. */
export interface ScriptCtx {
  ds: Dataset
  world: World
  rng: Rng
  /** The inject's time, UTC ms. */
  at: number
  shiftStart: number
  level: LevelId
  /** The cast of this seed: names the shift text refers to with {key}. */
  cast: Record<string, string>
  /** Source helpers (emitMail, emitLogon, ...) bound to the dataset at `at` or another time. */
  ctx(label: string, at?: number): HourCtx
  /** Mark that the world changed: injects, consequences and the timeline can depend on it. */
  flag?(name: string): void
}

/**
 * Rows that depend on the world (who clicked, which host): a function that
 * emits them with the generator's own helpers, so they look like the noise.
 * Runs when the dataset is prepared, before anything is generated.
 */
export interface ScriptInject extends InjectBase {
  kind: 'script'
  run(c: ScriptCtx): void
}

export type Inject =
  | MailInject
  | ChatInject
  | PhoneInject
  | AlertInject
  | RowsInject
  | OutageInject
  | TimingInject
  | ReplyInject
  | ScriptInject

// ---------------------------------------------------------------- truth

export interface AttackStep {
  id: string
  /** Minutes relative to the shift start. */
  atMin: number
  technique: { id: string; name: string }
  tactic: string
  /** Dutch, one or two sentences. */
  what: string
  entities: string[]
  /** Where the trace sits: table and a column=value that finds the rows. */
  evidence: { table: string; column: string; value: string | number }[]
  /** The step did not happen when this flag is set, and the debrief says why. */
  prevented?: { flag: string; text: string }
}

export interface Incident {
  id: string
  title: string
  entry: EntryPoint
  /** What the player gets first, in words. */
  entryText: string
  timeline: AttackStep[]
  /** What only comes days later in reality. */
  later: string[]
  /** Only on these levels; absent means every level that switches incidents on. */
  levels?: LevelId[]
}

export interface Decoy {
  id: string
  title: string
  /** Why it is not an incident. */
  explanation: string
}

// ---------------------------------------------------------------- expected actions

/** Matches journal entries: the action kind and, when given, a subset of its detail. */
export interface ActionMatch {
  kind: string
  detail?: Record<string, string | number | boolean>
  /**
   * Free text that must appear in the action label or detail, case-insensitive.
   * A list means any of them. Actions on an incident carry its title in the
   * detail (incidentTitle), so this is how a shift names an incident.
   */
  text?: string | string[]
}

export interface ExpectedAction {
  id: string
  label: string
  match: ActionMatch
  /** Other actions that count just as well, for instance asking the desk instead of querying. */
  also?: ActionMatch[]
  /** When true the action must not happen; doing it costs the weight. */
  forbidden?: boolean
  /** Only on these levels. */
  levels?: LevelId[]
  incident?: string
  /** Weight in the correctness score. */
  weight: number
  /** Why it matters, shown when missed. */
  why: string
}

export interface OrderRule {
  /** This action id must come before that one. */
  before: string
  after: string
  why: string
}

// ---------------------------------------------------------------- rubric

export interface RubricElement {
  name: string
  /** Accepted forms, each a regular expression source, case-insensitive. One match is enough. */
  forms: string[]
  why: string
}

export interface FieldRubric {
  /** ticket.who, escalation.what, handover.first, notify.cbwEarly.unlawful ... */
  field: string
  label: string
  elements: RubricElement[]
  /** How a senior would write the field, shown next to the player's text. */
  senior: string
  levels?: LevelId[]
}

// ---------------------------------------------------------------- debrief

export interface Consequence {
  id: string
  /** Expected action ids that were missed, or an action match that happened. */
  when: { missed?: string[]; happened?: ActionMatch }
  /** What follows, in the world. Not a moral. */
  text: string
  /** Only on these levels. */
  levels?: LevelId[]
  /** Not when the world changed this way: no lost payment for a mail that never went out. */
  unlessFlag?: string
}

export interface Debrief {
  /** The first quarter of an hour, in words: what mattered then. */
  firstQuarter: string
  consequences: Consequence[]
  /** Where the expert doubted. */
  doubt: string
  /** What takes longer in reality. */
  slow: string[]
}

// ---------------------------------------------------------------- tour (level 0)

export interface TourStep {
  window: WindowId
  task: string
  done: ActionMatch
}

export interface TourQuery {
  table: string
  title: string
  query: string
}

// ---------------------------------------------------------------- the shift

export type NotificationKind = 'cbwEarly' | 'cbw72' | 'avg'

export interface Shift {
  meta: ShiftMeta
  incidents: Incident[]
  decoys: Decoy[]
  injects: Inject[]
  /** What a desk answers to a plain message about this shift, instead of "niets bijzonders". */
  answers?: ChatAnswer[]
  expected: ExpectedAction[]
  order: OrderRule[]
  rubric: FieldRubric[]
  debrief: Debrief
  tour?: { steps: TourStep[]; queries: TourQuery[] }
  /**
   * What a level changes in the texts around the shift: the briefing before
   * it, and the debrief texts that are about the night as a whole.
   */
  byLevel?: Partial<
    Record<
      LevelId,
      { briefing?: string; debrief?: Partial<Pick<Debrief, 'firstQuarter' | 'doubt' | 'slow'>> }
    >
  >
  /** Which notifications the shift calls for. Absent: none, and a notification counts against. */
  notifications?: { required: NotificationKind[]; why: string }
  /**
   * The cast of a seed: which employee clicked, which admin's password was found.
   * Keys are used as {key} in inject texts, subjects, transcripts and alert entities.
   */
  cast?(world: World, rng: Rng): Record<string, string>
}

// ---------------------------------------------------------------- helpers

/** Incident ids switched on for a level: the first `incidents` of those the level may have. */
export function incidentsFor(shift: Shift, level: LevelId): string[] {
  return shift.incidents
    .filter((i) => !i.levels || i.levels.includes(level))
    .slice(0, LEVELS[level].incidents)
    .map((i) => i.id)
}

/** The briefing a player reads before this level. */
export function briefingFor(shift: Shift, level: LevelId): string {
  return shift.byLevel?.[level]?.briefing ?? shift.meta.briefing
}

/** The shift as a level sees it: its own debrief texts where it has them. */
export function forLevel(shift: Shift, level: LevelId): Shift {
  const own = shift.byLevel?.[level]
  if (!own?.debrief) return shift
  return { ...shift, debrief: { ...shift.debrief, ...own.debrief } }
}

export function consequencesFor(shift: Shift, level: LevelId): Consequence[] {
  return shift.debrief.consequences.filter((c) => !c.levels || c.levels.includes(level))
}

/** Injects that apply on a level, in time order. */
export function injectsFor(shift: Shift, level: LevelId): Inject[] {
  const on = new Set(incidentsFor(shift, level))
  const friction = LEVELS[level].friction
  return shift.injects
    .filter((i) => !i.levels || i.levels.includes(level))
    .filter((i) => !i.incident || on.has(i.incident))
    .filter((i) => friction || (i.kind !== 'outage' && i.kind !== 'timing'))
    .sort((a, b) => a.atMin - b.atMin)
}

export function expectedFor(shift: Shift, level: LevelId): ExpectedAction[] {
  const on = new Set(incidentsFor(shift, level))
  return shift.expected
    .filter((e) => !e.levels || e.levels.includes(level))
    .filter((e) => !e.incident || on.has(e.incident))
}

export function rubricFor(shift: Shift, level: LevelId): FieldRubric[] {
  return shift.rubric.filter((r) => !r.levels || r.levels.includes(level))
}

export function seedsOf(meta: ShiftMeta): string[] {
  return Array.from(
    { length: meta.seeds.count },
    (_, i) => `${meta.seeds.prefix}-${String(i + 1).padStart(2, '0')}`,
  )
}

/** Problems a shift author sees before anyone plays. Empty means fine. */
export function validateShift(shift: Shift): string[] {
  const out: string[] = []
  const m = shift.meta
  if (!/^[a-z0-9-]+$/.test(m.id))
    out.push(`meta.id "${m.id}" moet kleine letters, cijfers en streepjes zijn`)
  if (!/^\d{2}:\d{2}$/.test(m.startLocal)) out.push('meta.startLocal moet HH:MM zijn')
  if (m.hours < 1 || m.hours > 12) out.push('meta.hours moet 1 tot 12 zijn')
  if (m.seeds.count < 1) out.push('meta.seeds.count moet minstens 1 zijn')
  if (!m.briefing.trim()) out.push('meta.briefing ontbreekt')
  for (const l of m.levels) if (!LEVELS[l]) out.push(`onbekend niveau ${l}`)
  for (const l of m.levels)
    if (LEVELS[l].reserved) out.push(`niveau ${l} is gereserveerd en nog niet speelbaar`)
  if (m.levels.includes('0') && !shift.tour) out.push('niveau 0 vraagt een rondleiding (tour)')
  const ids = new Set<string>()
  for (const i of shift.injects) {
    if (ids.has(i.id)) out.push(`inject-id ${i.id} komt twee keer voor`)
    ids.add(i.id)
    if (i.atMin > m.hours * 60) out.push(`inject ${i.id} valt na het einde van de dienst`)
    if (i.incident && !shift.incidents.some((x) => x.id === i.incident))
      out.push(`inject ${i.id} hoort bij onbekend incident ${i.incident}`)
    if (i.levels)
      for (const l of i.levels)
        if (!LEVELS[l]) out.push(`inject ${i.id} noemt onbekend niveau ${l}`)
  }
  const incIds = new Set(shift.incidents.map((i) => i.id))
  for (const inc of shift.incidents) {
    if (!inc.timeline.length) out.push(`incident ${inc.id} heeft geen tijdlijn`)
    for (const s of inc.timeline) {
      if (!/^T\d{4}(\.\d{3})?$/.test(s.technique.id))
        out.push(`stap ${s.id} van ${inc.id}: techniek ${s.technique.id} is geen ATT&CK-id`)
      if (!s.evidence.length) out.push(`stap ${s.id} van ${inc.id} wijst geen spoor aan`)
    }
  }
  const expIds = new Set<string>()
  for (const e of shift.expected) {
    if (expIds.has(e.id)) out.push(`verwachte handeling ${e.id} komt twee keer voor`)
    expIds.add(e.id)
    if (e.incident && !incIds.has(e.incident))
      out.push(`verwachte handeling ${e.id} hoort bij onbekend incident ${e.incident}`)
  }
  for (const i of shift.injects) {
    if (i.unlessDone && !expIds.has(i.unlessDone))
      out.push(`inject ${i.id}: unlessDone ${i.unlessDone} is geen verwachte handeling`)
    if (i.ifDone && !expIds.has(i.ifDone))
      out.push(`inject ${i.id}: ifDone ${i.ifDone} is geen verwachte handeling`)
  }
  for (const o of shift.order) {
    if (!expIds.has(o.before)) out.push(`volgorde: ${o.before} is geen verwachte handeling`)
    if (!expIds.has(o.after)) out.push(`volgorde: ${o.after} is geen verwachte handeling`)
  }
  for (const r of shift.rubric) {
    if (!r.elements.length) out.push(`rubriek ${r.field} heeft geen elementen`)
    for (const el of r.elements)
      for (const f of el.forms) {
        try {
          new RegExp(f, 'i')
        } catch {
          out.push(`rubriek ${r.field}, ${el.name}: ongeldige vorm ${f}`)
        }
      }
    if (!r.senior.trim()) out.push(`rubriek ${r.field} mist het senior-voorbeeld`)
  }
  for (const c of shift.debrief.consequences)
    for (const id of c.when.missed ?? [])
      if (!expIds.has(id)) out.push(`gevolg ${c.id} noemt onbekende handeling ${id}`)
  for (const l of m.levels) {
    const n = consequencesFor(shift, l).length
    if (n < 3 || n > 4) out.push(`debrief, niveau ${l}: drie of vier voorgeschreven gevolgen`)
  }
  for (const inc of shift.incidents)
    for (const l of inc.levels ?? [])
      if (!m.levels.includes(l))
        out.push(`incident ${inc.id} noemt niveau ${l}, dat de dienst niet heeft`)
  if (shift.tour) {
    for (const q of shift.tour.queries)
      if (!q.query.trim()) out.push(`rondleiding: lege query voor ${q.table}`)
  }
  return out
}

/** Does a journal entry satisfy a match? Detail values compare as strings. */
/** Journal kinds that also count for an expected kind: a whole query kept as evidence is a bookmark too. */
const KIND_ALIASES: Record<string, string[]> = {
  'logs.bookmark': ['logs.bookmark.query'],
}

function startsWord(hay: string, needle: string): boolean {
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1))
    if (i === 0 || !/[a-z0-9_]/.test(hay[i - 1])) return true
  return false
}

export function matchesAction(
  a: { kind: string; label: string; detail?: Record<string, unknown> },
  m: ActionMatch,
): boolean {
  if (a.kind !== m.kind && !(KIND_ALIASES[m.kind] ?? []).includes(a.kind)) return false
  if (m.detail) {
    // chat actions keep their fields one level down, in detail.action
    const nested = (a.detail?.action ?? undefined) as Record<string, unknown> | undefined
    for (const [k, v] of Object.entries(m.detail))
      if (String(a.detail?.[k] ?? nested?.[k] ?? '') !== String(v)) return false
  }
  if (m.text) {
    const hay = `${a.label} ${JSON.stringify(a.detail ?? {})}`.toLowerCase()
    const any = Array.isArray(m.text) ? m.text : [m.text]
    // the text must start a word: "SigninLogs" is not found inside "AADNonInteractiveUserSignInLogs"
    if (!any.some((t) => startsWord(hay, t.toLowerCase()))) return false
  }
  return true
}

/** Which tour steps are done, given the journal so far. */
export function tourProgress(
  steps: TourStep[],
  journal: { kind: string; label: string; detail?: Record<string, unknown> }[],
): boolean[] {
  return steps.map((s) => journal.some((a) => matchesAction(a, s.done)))
}

/** Does a journal entry satisfy an expected action, through its match or one of the alternatives? */
export function matchesExpected(
  a: { kind: string; label: string; detail?: Record<string, unknown> },
  e: Pick<ExpectedAction, 'match' | 'also'>,
): boolean {
  return matchesAction(a, e.match) || (e.also ?? []).some((m) => matchesAction(a, m))
}
