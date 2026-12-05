// Turns a shift (content) into things the engine and the store can use: the
// start instant, the dataset preparation, the injects on absolute time and the
// builders for mail, chat and alerts.
import {
  ALL_RULES,
  MINUTE,
  Rng,
  type Dataset,
  type Rule,
  type RuleAlert,
  type Value,
} from '../engine/generator'
import { fromLocal, localFields } from '../engine/clock'
import type { Roster } from '../workplace/colleagues'
import { buildHeaders, makeMail } from '../workplace/mailbox'
import type { ChatMessage, Colleague, Mail, Player } from '../workplace/model'
import {
  LEVELS,
  WEEKDAY_INDEX,
  forLevel,
  incidentsFor,
  injectsFor,
  type AlertInject,
  type ChatInject,
  type Inject,
  type LevelId,
  type LevelSpec,
  type MailInject,
  type PhoneInject,
  type ReplyInject,
  type Shift,
  type ShiftMeta,
  type Speaker,
  type TimingInject,
  type TourStep,
} from './format'

export interface ResolvedInject {
  inject: Inject
  /** Absolute simulation time, UTC ms. */
  at: number
}

/** Next occurrence of the shift's weekday and local start time, from `from`. */
export function defaultStart(meta: ShiftMeta, from = Date.now()): number {
  const [hh, mm] = meta.startLocal.split(':').map(Number)
  const f = localFields(from)
  const want = WEEKDAY_INDEX[meta.day]
  let add = (want - f.weekday + 7) % 7
  const today = fromLocal(f.year, f.month, f.day, hh, mm)
  if (add === 0 && today <= from) add = 7
  const base = fromLocal(f.year, f.month, f.day + add, hh, mm)
  return base
}

export function speakerOf(roster: Roster, s: Speaker): Pick<Colleague, 'name' | 'upn'> {
  if ('name' in s)
    return {
      name: s.name,
      upn: s.upn ?? `${s.name.toLowerCase().replace(/\s+/g, '.')}@noordkabel.example`,
    }
  switch (s.role) {
    case 'l2':
      return roster.l2
    case 'lead':
      return roster.lead
    case 'cert':
      return roster.cert
    case 'noc':
      return roster.noc[0]
    case 'noc2':
      return roster.noc[1]
    case 'change':
      return roster.change
    case 'fraud':
      return roster.fraud[0]
    case 'fraud2':
      return roster.fraud[1]
    case 'servicedesk':
      return roster.servicedesk[0]
    case 'servicedesk2':
      return roster.servicedesk[1]
  }
}

export class ShiftRun {
  /** The shift; once the cast is known its texts carry this seed's names (see prepare). */
  shift: Shift
  readonly level: LevelId
  readonly spec: LevelSpec
  readonly shiftStart: number
  readonly injects: ResolvedInject[]
  /** Names of this seed's cast, filled in once the dataset is known. */
  cast: Record<string, string> = {}

  constructor(shift: Shift, level: LevelId, shiftStart: number) {
    // the run only knows the incidents and debrief texts of its own level
    const on = new Set(incidentsFor(shift, level))
    this.shift = {
      ...forLevel(shift, level),
      incidents: shift.incidents.filter((i) => on.has(i.id)),
    }
    this.level = level
    this.spec = LEVELS[level]
    this.shiftStart = shiftStart
    this.injects = injectsFor(shift, level).map((inject) => ({
      inject,
      at: shiftStart + inject.atMin * MINUTE,
    }))
  }

  get hours(): number {
    return this.shift.meta.hours
  }

  /** Replace {key} placeholders with the cast of this seed. */
  fill(text: string): string {
    return text.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (m, k: string) => this.cast[k] ?? m)
  }

  /**
   * Dataset-level injects, applied before generation. Order matters: friction
   * (outages, timing from the start) first so scripted rows get it too, then
   * scripts and rows.
   */
  prepare(ds: Dataset): void {
    this.cast = this.shift.cast?.(ds.world, new Rng(`${ds.seed}:cast`)) ?? {}
    // the debrief, the timeline and the senior examples name this seed's people too
    this.shift = fillTexts(this.shift, (t) => this.fill(t))
    for (const { inject } of this.injects) {
      if (inject.kind === 'outage') {
        ds.addOutage({
          table: inject.table,
          from: this.shiftStart + inject.fromMin * MINUTE,
          to: this.shiftStart + inject.toMin * MINUTE,
          where: inject.where,
        })
      } else if (inject.kind === 'timing' && inject.atMin <= 0) {
        this.applyTiming(ds, inject)
      }
    }
    for (const { inject, at } of this.injects) {
      if (inject.kind === 'rows') {
        for (const r of inject.rows)
          ds.inject(inject.table, at + (r.offsetMin ?? 0) * MINUTE, { ...r.row })
      } else if (inject.kind === 'script') {
        inject.run({
          ds,
          world: ds.world,
          rng: new Rng(`${ds.seed}:script:${inject.id}`),
          at,
          shiftStart: this.shiftStart,
          level: this.level,
          cast: this.cast,
          ctx: (label, t = at) => ds.ctx(t, `script:${inject.id}:${label}`),
        })
      }
    }
  }

  /** A desk's own answer to a plain message, if the shift has one that matches. */
  answerFor(channel: ChatMessage['channel'], text: string): string | null {
    const hit = (this.shift.answers ?? []).find(
      (a) =>
        a.channel === channel &&
        (!a.levels || a.levels.includes(this.level)) &&
        new RegExp(this.fill(a.match), 'i').test(text),
    )
    return hit ? this.fill(hit.text) : null
  }

  /** How the player's requests changed the world: a token revoked before the attacker used it again. */
  readonly flags = new Set<string>()

  /** Carry out what an answered request changes in the data, at the time of the answer. */
  applyEffect(ds: Dataset, reply: ReplyInject, at: number): void {
    if (!reply.effect) return
    reply.effect({
      ds,
      world: ds.world,
      rng: new Rng(`${ds.seed}:effect:${reply.id}`),
      at,
      shiftStart: this.shiftStart,
      level: this.level,
      cast: this.cast,
      ctx: (label, t = at) => ds.ctx(t, `effect:${reply.id}:${label}`),
      flag: (name) => this.flags.add(name),
    })
  }

  applyTiming(ds: Dataset, inject: TimingInject): void {
    const timing = {
      ...(inject.delayMeanMin !== undefined ? { delayMeanMs: inject.delayMeanMin * MINUTE } : {}),
      ...(inject.delaySdMin !== undefined ? { delaySdMs: inject.delaySdMin * MINUTE } : {}),
      ...(inject.skewMin !== undefined ? { skewMs: inject.skewMin * MINUTE } : {}),
    }
    if (inject.where) ds.addTimingRule({ table: inject.table, where: inject.where, timing })
    else ds.setTiming(inject.table, timing)
  }

  /** Injects the store delivers on the clock. */
  get timed(): ResolvedInject[] {
    return this.injects.filter(
      ({ inject }) =>
        inject.kind === 'mail' ||
        inject.kind === 'chat' ||
        inject.kind === 'phone' ||
        inject.kind === 'alert' ||
        (inject.kind === 'timing' && inject.atMin > 0),
    )
  }

  get replies(): ReplyInject[] {
    return this.injects.map((r) => r.inject).filter((i): i is ReplyInject => i.kind === 'reply')
  }

  /** The answer a shift prescribes for a request, if any. */
  replyFor(
    to: ReplyInject['to'],
    request: string,
    target: string,
    at?: number,
  ): ReplyInject | null {
    const t = sameTarget(target)
    const hit =
      this.replies.find((r) => {
        if (r.to !== to || r.request !== request) return false
        // an answer that only fits from a moment on, or while the world is still unchanged
        if (
          r.fromMin !== undefined &&
          (at === undefined || at < this.shiftStart + r.fromMin * MINUTE)
        )
          return false
        if (r.unlessFlag && this.flags.has(r.unlessFlag)) return false
        if (!r.target) return true
        // the target may name this seed's cast: {victimMsisdn}
        const want = sameTarget(this.fill(r.target))
        // a host may be asked for by its FQDN: jmp-01.nk.example; an account by its name without the domain
        return (
          want === t ||
          t.startsWith(`${want}.`) ||
          (want.includes('@') && want.split('@')[0] === t) ||
          (t.includes('@') && t.split('@')[0] === want) ||
          t.endsWith(`@${want}`)
        )
      }) ?? null
    // the answer names this seed's people, like every other text of the shift
    return hit
      ? {
          ...hit,
          text: this.fill(hit.text),
          ...(hit.fromName ? { fromName: this.fill(hit.fromName) } : {}),
        }
      : null
  }

  get tourSteps(): TourStep[] {
    return (this.spec.tour && this.shift.tour?.steps) || NO_TOUR
  }

  mail(inject: MailInject, at: number, roster: Roster, player: Player): Mail {
    const external = 'external' in inject.from
    const from = {
      ...(external
        ? {
            name: (inject.from as { name: string }).name,
            upn: (inject.from as { address: string }).address,
          }
        : speakerOf(roster, inject.from as Speaker)),
    }
    from.name = this.fill(from.name)
    from.upn = this.fill(from.upn)
    const ext = inject.from as { ip?: string; host?: string }
    let body = this.fill(inject.body)
    const f = inject.forwarded
    if (f) {
      const sent = this.shiftStart + f.atMin * MINUTE
      const original = {
        from: this.fill(f.from.address),
        to: [this.fill(f.to)],
        subject: this.fill(f.subject),
        at: sent,
        messageId: `${sent.toString(36)}.${Math.abs(hash(f.subject)).toString(36)}@${this.fill(f.from.address).split('@')[1]}`,
        senderIp: this.fill(f.from.ip),
        senderHost: this.fill(f.from.host ?? `mail.${f.from.address.split('@')[1]}`),
        spf: f.auth?.spf ?? 'pass',
        dkim: f.auth?.dkim ?? 'pass',
        dmarc: f.auth?.dmarc ?? 'pass',
        internal: false,
      }
      body += `

----- Gemeld bericht (original.eml) -----
${buildHeaders(original)}

Van: ${this.fill(f.from.name)} <${original.from}>

${this.fill(f.body)}`
    }
    const to = inject.to ?? ['soc@noordkabel.example']
    return makeMail({
      at,
      kind: inject.mailKind ?? (external ? 'external' : 'internal'),
      from: from.upn,
      fromName: from.name,
      to: to.map((a) => (a === 'player' ? player.email : a)),
      cc: inject.cc,
      subject: this.fill(inject.subject),
      body,
      attachments: inject.attachments,
      headers: external
        ? {
            internal: false,
            senderIp: ext.ip ? this.fill(ext.ip) : '203.0.113.77',
            senderHost: ext.host ?? `mail.${from.upn.split('@')[1]}`,
            spf: inject.auth?.spf ?? 'pass',
            dkim: inject.auth?.dkim ?? 'pass',
            dmarc: inject.auth?.dmarc ?? 'pass',
          }
        : {},
    })
  }

  chat(inject: ChatInject, at: number, roster: Roster): ChatMessage {
    const from = speakerOf(roster, inject.from)
    return {
      id: `inj-${inject.id}`,
      at,
      channel: inject.channel,
      from: from.name,
      me: false,
      text: this.fill(inject.text),
      action: null,
    }
  }

  /** A phone call lands as the servicedesk's transcript in its channel. */
  phone(inject: PhoneInject, at: number, roster: Roster): ChatMessage {
    const by = speakerOf(roster, inject.takenBy ?? { role: 'servicedesk' })
    const lines = inject.transcript.map((l) => `  ${this.fill(l)}`).join('\n')
    return {
      id: `inj-${inject.id}`,
      at,
      channel: 'servicedesk',
      from: by.name,
      me: false,
      text: `Telefoon van ${this.fill(inject.caller)} (${this.fill(inject.callerRole)}), voor het SOC. Wat er gezegd is:\n${lines}`,
      action: null,
    }
  }

  alert(ds: Dataset, inject: AlertInject, at: number): void {
    const rule: Rule =
      typeof inject.rule === 'string'
        ? (ALL_RULES.find((r) => r.id === inject.rule) ??
          (() => {
            throw new Error(`alert inject ${inject.id}: unknown rule ${inject.rule}`)
          })())
        : {
            ...inject.rule,
            // the rule's own query names this seed's account, like the alert does
            query: this.fill(inject.rule.query),
            description: this.fill(inject.rule.description),
            ruleGuid:
              `0000${inject.rule.id.toLowerCase().replace(/[^a-z0-9]/g, '')}`
                .slice(-8)
                .padStart(8, '0') + '-0000-4000-8000-000000000000',
            evaluate: () => [],
          }
    const fillDeep = (v: unknown): unknown =>
      typeof v === 'string'
        ? this.fill(v)
        : Array.isArray(v)
          ? v.map(fillDeep)
          : v && typeof v === 'object'
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillDeep(x)]))
            : v
    const a: RuleAlert = {
      table: inject.table,
      compromisedEntity: this.fill(inject.compromisedEntity),
      entities: fillDeep(inject.entities) as Record<string, Value>[],
      provider: inject.provider,
      startTime: this.shiftStart + (inject.startMin ?? inject.atMin - 5) * MINUTE,
      endTime: this.shiftStart + (inject.endMin ?? inject.atMin - 1) * MINUTE,
      count: inject.count,
      description: inject.description ? this.fill(inject.description) : undefined,
      extended: inject.extended,
    }
    ds.raiseAlert(rule, a, at)
  }
}

function hash(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0
  return h
}

/** Keys whose strings are patterns or code, not text for the player: left alone. */
// match is filled too: an expected action may name this seed's account in its text.
const NOT_TEXT = new Set(['forms', 'done', 'query', 'queries', 'id', 'kind'])

/** A copy of the shift with every display text passed through fill; functions stay as they are. */
function fillTexts<T>(value: T, fill: (t: string) => string): T {
  if (typeof value === 'string') return fill(value) as T
  if (Array.isArray(value)) return value.map((v) => fillTexts(v, fill)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = NOT_TEXT.has(k) || typeof v === 'function' ? v : fillTexts(v, fill)
    return out as T
  }
  return value
}

/** One shared empty tour, so a memo on the steps stays put between renders. */
const NO_TOUR: TourStep[] = []

/**
 * A request target as the desk would read it: no spaces or dashes, lower case,
 * and a Dutch phone number in one form whether it was typed as 06, +316 or 00316.
 */
export function sameTarget(target: string): string {
  const t = target.replace(/[\s-]+/g, '').toLowerCase()
  if (!/^(\+|00)?\d{9,13}$/.test(t)) return t
  const digits = t.replace(/^\+/, '').replace(/^00/, '')
  return digits.startsWith('0') ? `31${digits.slice(1)}` : digits
}
