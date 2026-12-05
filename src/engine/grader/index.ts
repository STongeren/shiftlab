// The grader: expected actions against the journal, order rules, SLA yes or
// no, notifications apart, and every free-text field against its rubric.
// Never a cross without an explanation: every missed item carries its why
// and the senior example sits next to the player's text.
import type { JournalEntry, InvestigationState } from '../state'
import {
  consequencesFor,
  expectedFor,
  incidentsFor,
  matchesAction,
  matchesExpected,
  rubricFor,
  type AttackStep,
  type Consequence,
  type Decoy,
  type ExpectedAction,
  type FieldRubric,
  type LevelId,
  type OrderRule,
  type Shift,
} from '../../shifts/format'

export interface ExpectedResult extends ExpectedAction {
  ok: boolean
  /** When the matching action happened, simulation ms. */
  at: number | null
}

export interface OrderResult extends OrderRule {
  /** Both actions happened, so the rule applied. */
  applicable: boolean
  ok: boolean
  beforeAt: number | null
  afterAt: number | null
}

export interface SlaResult {
  incident: number
  title: string
  severity: string
  /** Triage deadline, simulation ms. */
  due: number
  assignedAt: number | null
  ok: boolean
}

export interface ElementResult {
  name: string
  ok: boolean
  why: string
}

export interface FieldResult {
  field: string
  label: string
  text: string
  elements: ElementResult[]
  ok: boolean
  senior: string
}

export interface NotificationInput {
  cbwEarly: { submittedAt: number | null; awareAt: number | null }
  cbw72: { submittedAt: number | null }
  avg: { submittedAt: number | null; awareAt: number | null }
}

export interface IncidentForSla {
  number: number
  title: string
  severity: string
  createdTime: number
  /** True when an analyst from an earlier shift already owned it. */
  ownedBefore: boolean
}

export interface GradeInput {
  shift: Shift
  level: LevelId
  shiftStart: number
  shiftEnd: number
  /** Simulation time at grading, usually the handover. */
  now: number
  journal: JournalEntry[]
  state: InvestigationState
  /** Free text per rubric field: ticket.who, handover.first, escalation, notify.cbwEarly.unlawfulNote ... */
  fields: Record<string, string>
  notifications: NotificationInput
  incidents: IncidentForSla[]
  /** How the player's requests changed the world (run.flags): a payment mail that never went out. */
  flags?: string[]
}

export interface Grade {
  correctness: { score: number; max: 50; items: ExpectedResult[] }
  order: { score: number; max: 30; items: OrderResult[]; note: string }
  speed: { score: number; max: 10; items: SlaResult[]; note: string }
  notifications: { score: number; max: 10; note: string; required: string[] }
  total: number
  fields: FieldResult[]
  consequences: Consequence[]
  decoys: Decoy[]
  attack: AttackStep[]
  /** Journal entries that count as the player's timeline. */
  player: JournalEntry[]
  firstQuarter: JournalEntry[]
}

const TRIAGE_SLA: Record<string, number> = {
  High: 15 * 60_000,
  Medium: 30 * 60_000,
  Low: 60 * 60_000,
  Informational: 4 * 3_600_000,
}

/** The least time an incident inherited from the previous shift gets for its pickup. */
const INHERITED_GRACE = 15 * 60_000

const TIMELINE_KINDS = new Set([
  'incident.assign',
  'incident.close',
  'incident.reopen',
  'incident.severity',
  'logs.bookmark',
  'logs.bookmark.query',
  'entity.open',
  'mail.send',
  'chat.escalate',
  'chat.help',
  'chat.status',
  'chat.fraud-request',
  'chat.noc-request',
  'customer.open',
  'customer.request',
  'ticket.save',
  'notify.cbwEarly',
  'notify.cbw72',
  'notify.avg',
  'handover.submit',
])

function firstMatch(journal: JournalEntry[], e: ExpectedAction): JournalEntry | undefined {
  return journal.find((a) => matchesExpected(a, e))
}

export function gradeFields(rubric: FieldRubric[], fields: Record<string, string>): FieldResult[] {
  return rubric.map((r) => {
    const text = fields[r.field] ?? ''
    const elements = r.elements.map((el) => ({
      name: el.name,
      ok: el.forms.some((f) => new RegExp(f, 'i').test(text)),
      why: el.why,
    }))
    return {
      field: r.field,
      label: r.label,
      text,
      elements,
      ok: elements.every((e) => e.ok),
      senior: r.senior,
    }
  })
}

export function grade(input: GradeInput): Grade {
  const { shift, level, journal, state } = input

  // correctness: 50
  const expected = expectedFor(shift, level)
  const items: ExpectedResult[] = expected.map((e) => {
    const hit = firstMatch(journal, e)
    return { ...e, ok: e.forbidden ? !hit : !!hit, at: hit?.at ?? null }
  })
  const wanted = items.filter((i) => !i.forbidden)
  const maxW = wanted.reduce((a, b) => a + b.weight, 0)
  const gotW = wanted.filter((i) => i.ok).reduce((a, b) => a + b.weight, 0)
  const penalty = items.filter((i) => i.forbidden && !i.ok).reduce((a, b) => a + b.weight, 0)
  const correctness = maxW ? Math.max(0, Math.round(((gotW - penalty) / maxW) * 50)) : 50

  // order: 30
  const at = (id: string) => items.find((i) => i.id === id)?.at ?? null
  // two actions in the same simulated millisecond (a paused clock) keep their journal order
  const seq = (id: string) => {
    const e = expected.find((x) => x.id === id)
    return e ? journal.findIndex((a) => matchesExpected(a, e)) : -1
  }
  const orderItems: OrderResult[] = shift.order
    .filter(
      (o) => expected.some((e) => e.id === o.before) && expected.some((e) => e.id === o.after),
    )
    .map((o) => {
      const b = at(o.before)
      const a = at(o.after)
      const applicable = b !== null && a !== null
      const first = applicable && (b < a || (b === a && seq(o.before) < seq(o.after)))
      return { ...o, applicable, ok: !applicable || first, beforeAt: b, afterAt: a }
    })
  const applicable = orderItems.filter((o) => o.applicable)
  // no rule applicable: the order points follow what was done at all, so an
  // empty shift is not rewarded for never being out of order
  const doneFraction = maxW ? gotW / maxW : 1
  const order = applicable.length
    ? Math.round((applicable.filter((o) => o.ok).length / applicable.length) * 30)
    : Math.round(30 * doneFraction)
  const orderNote = applicable.length
    ? `${applicable.filter((o) => o.ok).length} van ${applicable.length} volgorde-eisen gehaald.`
    : doneFraction >= 1
      ? 'Geen volgorde-eis was van toepassing.'
      : 'Geen volgorde-eis was van toepassing: de handelingen waarop ze slaan zijn niet allebei gedaan. De punten volgen wat wel gedaan is.'

  // speed: 10, SLA yes or no on triage of what was still achievable this shift
  const assignAt = (n: number) =>
    journal.find(
      (a) =>
        (a.kind === 'incident.assign' || a.kind === 'incident.close') && a.detail?.incident === n,
    )?.at ?? null
  // what arrives after the handover belongs to the next shift
  const handedOverAt = journal.find((a) => a.kind === 'handover.submit')?.at ?? Infinity
  const slaItems: SlaResult[] = input.incidents
    .filter((i) => !i.ownedBefore && i.createdTime <= handedOverAt)
    .map((i) => ({ i, due: i.createdTime + (TRIAGE_SLA[i.severity] ?? TRIAGE_SLA.Low) }))
    .filter(({ due }) => due >= input.shiftStart)
    // an inherited incident gets at least the first quarter of the shift: read the handover first
    .map(({ i, due }) => ({ i, due: Math.max(due, input.shiftStart + INHERITED_GRACE) }))
    .map(({ i, due }) => {
      const a = assignAt(i.number)
      return {
        incident: i.number,
        title: i.title,
        severity: i.severity,
        due,
        assignedAt: a,
        ok: a !== null && a <= due,
      }
    })
  const speed = slaItems.length
    ? Math.round((slaItems.filter((s) => s.ok).length / slaItems.length) * 10)
    : 10
  const speedNote = slaItems.length
    ? `${slaItems.filter((s) => s.ok).length} van ${slaItems.length} incidenten binnen de oppak-SLA toegewezen.`
    : 'Geen incident had deze dienst nog een haalbare oppak-SLA.'

  // notifications: 10, apart
  const required = shift.notifications?.required ?? []
  const n = input.notifications
  let notif = 10
  let notifNote = ''
  if (required.length === 0) {
    const sent = [n.cbwEarly.submittedAt, n.cbw72.submittedAt, n.avg.submittedAt].filter(
      (x) => x !== null,
    ).length
    notif = sent ? 0 : 10
    // a shift that explains why nothing is to be reported says so in its own words
    const why = shift.notifications?.why
    notifNote = sent
      ? why
        ? `Er is een melding ingediend die deze dienst niet vraagt. ${why}`
        : 'Er is een melding ingediend terwijl deze dienst geen meldplichtig incident had. Een melding zonder incident kost het meldpunt en de RDI tijd en zet Noordkabel op een lijst.'
      : why
        ? `Geen melding ingediend. Dat is juist: ${why[0].toLowerCase()}${why.slice(1)}`
        : 'Geen meldplichtig incident, geen melding. Dat is juist.'
  } else {
    let ok = 0
    const notes: string[] = []
    for (const r of required) {
      if (r === 'cbwEarly') {
        const e = n.cbwEarly
        if (e.submittedAt === null)
          notes.push('De Cbw-vroegtijdige waarschuwing is niet ingediend.')
        else if (e.awareAt !== null && e.submittedAt > e.awareAt + 24 * 3_600_000)
          notes.push('De vroegtijdige waarschuwing kwam na 24 uur vanaf kennisneming.')
        else ok++
      } else if (r === 'cbw72') {
        if (n.cbw72.submittedAt === null) notes.push('De 72-uursmelding is niet ingediend.')
        else ok++
      } else if (r === 'avg') {
        if (n.avg.submittedAt === null) notes.push('De AVG-datalekmelding is niet ingediend.')
        else ok++
      }
    }
    notif = Math.round((ok / required.length) * 10)
    notifNote = notes.length
      ? notes.join(' ')
      : `${shift.notifications?.why ?? ''} Alles op tijd ingediend.`
  }

  // fields
  const fields = gradeFields(rubricFor(shift, level), input.fields)

  // consequences
  const missed = new Set(items.filter((i) => !i.forbidden && !i.ok).map((i) => i.id))
  const flags = new Set(input.flags ?? [])
  const consequences = consequencesFor(shift, level).filter((c) => {
    if (c.unlessFlag && flags.has(c.unlessFlag)) return false
    if (c.when.missed && c.when.missed.some((id) => missed.has(id))) return true
    if (c.when.happened && journal.some((a) => matchesAction(a, c.when.happened!))) return true
    return false
  })

  const on = new Set(incidentsFor(shift, level))
  const attack = shift.incidents
    .filter((i) => on.has(i.id))
    .flatMap((i) => i.timeline)
    .sort((a, b) => a.atMin - b.atMin)
    // a step the player prevented keeps its place, with the reason; one that happened loses the note
    .map((a) => (a.prevented && !flags.has(a.prevented.flag) ? { ...a, prevented: undefined } : a))
  const player = journal.filter((a) => TIMELINE_KINDS.has(a.kind))
  const firstQuarter = journal.filter(
    (a) => a.at < input.shiftStart + 15 * 60_000 && a.kind !== 'window.open',
  )
  void state

  return {
    correctness: { score: correctness, max: 50, items },
    order: { score: order, max: 30, items: orderItems, note: orderNote },
    speed: { score: speed, max: 10, items: slaItems, note: speedNote },
    notifications: { score: notif, max: 10, note: notifNote, required },
    total: correctness + order + speed + notif,
    fields,
    consequences,
    decoys: shift.decoys,
    attack,
    player,
    firstQuarter,
  }
}

/** Summary kept locally for "vorige keer". Nothing else leaves the browser. */
export interface RunSummary {
  shift: string
  level: LevelId
  seed: string
  at: number
  total: number
  correctness: number
  order: number
  speed: number
  notifications: number
  missed: string[]
  /** The player's own "wat doe ik anders". */
  resolution: string
}

export function summarize(
  g: Grade,
  meta: { shift: string; level: LevelId; seed: string; at: number; resolution?: string },
): RunSummary {
  return {
    ...meta,
    resolution: meta.resolution ?? '',
    total: g.total,
    correctness: g.correctness.score,
    order: g.order.score,
    speed: g.speed.score,
    notifications: g.notifications.score,
    missed: g.correctness.items.filter((i) => !i.ok).map((i) => i.id),
  }
}
