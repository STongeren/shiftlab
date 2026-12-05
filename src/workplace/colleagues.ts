// The people on the other side of the chat. Built from the generated world so
// names, roles and mail addresses match the logs. Replies here are the short
// confirmations every message gets; the investigation logic that makes
// colleagues useful arrives with the shift state (MP5) and plugs in through
// `replyPlan`.
import { Rng, type World, MINUTE, localParts } from '../engine/generator'
import { certQuestions, l2Hints, type InvestigationState } from '../engine/state'
import type { ChannelId, ChatMessage, Colleague, StructuredAction } from './model'

/** What colleagues know: the investigation state, and whether L2 may hint (a level switch). */
export interface ReplyContext {
  state: InvestigationState
  hints: boolean
  /** The shift has its own answer to this request; the generic outcome is left out. */
  scripted?: boolean
  /** Is this one of our accounts (UPN, mail address or sAMAccountName)? */
  ourAccount?: (target: string) => boolean
  /** A change or incident ticket as the ITSM tool has it now, or null. */
  lookupTicket?: (id: string) => { summary: string; transcript: string } | null
  /** The shift's own answer to a plain message in this channel, or null. */
  shiftAnswer?: (msg: ChatMessage) => string | null
}

const TICKET_ID = /\b(?:CHG|INC)-\d{2}-\d{4}\b/gi

/**
 * The second message after "kom erop terug": the colleague looked. A ticket
 * number in the question gets looked up; a number that is not in the tool is
 * said out loud, because a made-up change number is a known social-engineering
 * trick.
 */
function followUp(msg: ChatMessage, ctx: ReplyContext | undefined): string {
  const ids = [...new Set((msg.text.match(TICKET_ID) ?? []).map((x) => x.toUpperCase()))]
  if (ids.length && ctx?.lookupTicket) {
    return ids
      .map((id) => {
        const t = ctx.lookupTicket!(id)
        if (!t)
          return `${id} kan ik niet vinden in de changekalender of bij de storingen. Waar komt dat nummer vandaan?`
        // who approved and who does it: the first two sentences of the note
        const first = t.transcript
          .split(/(?<=\.)\s/)
          .slice(0, 2)
          .join(' ')
        return `${id} staat erin: ${t.summary.replace(/\.$/, '')}. ${first}`
      })
      .join('\n')
  }
  return 'Niets bijzonders aan onze kant. Heb je een ticket- of changenummer, dan kijk ik gericht.'
}

const OWN_DOMAIN = '@noordkabel.example'

export interface Roster {
  all: Colleague[]
  byChannel: Record<ChannelId, Colleague[]>
  l2: Colleague
  lead: Colleague
  /** The analyst of the previous shift who wrote the handover and has gone home. */
  outgoing: Colleague
  cert: Colleague
  noc: Colleague[]
  change: Colleague
  fraud: Colleague[]
  servicedesk: Colleague[]
}

export function buildRoster(world: World, seed: string): Roster {
  const rng = new Rng(`${seed}:roster`)
  const by = (dept: string, role?: string) =>
    world.employees.filter((e) => e.department === dept && (!role || e.role === role))
  const take = (list: typeof world.employees, n: number) => {
    const copy = [...list]
    const out: typeof world.employees = []
    while (out.length < n && copy.length) out.push(copy.splice(rng.int(0, copy.length - 1), 1)[0])
    return out
  }
  const security = by('Security')
  const analysts = take(by('Security', 'SOC-analist'), 2)
  const engineer = take(by('Security', 'Security engineer'), 1)[0] ?? security[0]
  const certs = take(by('Security', 'CERT-coordinator'), 1)
  const nocs = take(by('Netwerkbeheer', 'NOC-operator'), 2)
  const net = take(by('Netwerkbeheer', 'Senior netwerkengineer'), 1)[0] ?? nocs[0]
  const frauds = take(by('Klantenservice', 'Senior medewerker klantenservice'), 2)
  const desks = take(by('IT', 'Servicedeskmedewerker'), 2)
  const mk = (
    e: (typeof world.employees)[number] | undefined,
    role: string,
    channels: ChannelId[],
    onDuty: [number, number],
    fallback: string,
  ): Colleague => ({
    name: e?.displayName ?? fallback,
    upn: e?.upn ?? `${fallback.toLowerCase().replace(/\s+/g, '.')}@noordkabel.example`,
    role,
    channels,
    onDuty,
  })
  const l2 = mk(analysts[0], 'SOC-analist L2', ['soc'], [7, 23], 'Jesse Mulder')
  const lead = mk(engineer, 'Shift lead', ['soc'], [7, 19], 'Iris Bakker')
  const outgoing = mk(analysts[1], 'SOC-analist L1', ['soc'], [0, 0], 'Kim van Dijk')
  const cert = mk(certs[0], 'CERT-piket', ['cert'], [0, 24], 'Daan Visser')
  const noc = [
    mk(nocs[0], 'NOC-operator', ['noc', 'noc-change'], [0, 24], 'Ravi Jansen'),
    mk(nocs[1], 'NOC-operator', ['noc'], [0, 24], 'Noor de Groot'),
  ]
  const change = mk(net, 'Change manager', ['noc-change'], [8, 17], 'Tim Peters')
  const fraud = [
    mk(frauds[0], 'Fraudedesk', ['fraudedesk'], [8, 22], 'Lotte Smit'),
    mk(frauds[1], 'Fraudedesk', ['fraudedesk'], [8, 22], 'Bram Vos'),
  ]
  const servicedesk = [
    mk(desks[0], 'Servicedesk', ['servicedesk'], [7, 18], 'Sanne Dekker'),
    mk(desks[1], 'Servicedesk', ['servicedesk'], [7, 18], 'Milan Hendriks'),
  ]
  const all = [l2, lead, cert, ...noc, change, ...fraud, ...servicedesk]
  const byChannel = {
    soc: [l2, lead],
    cert: [cert],
    noc,
    'noc-change': [noc[0], change],
    fraudedesk: fraud,
    servicedesk,
  }
  return { all, byChannel, l2, lead, outgoing, cert, noc, change, fraud, servicedesk }
}

export interface PlannedReply {
  delayMs: number
  from: Colleague
  text: string
}

function firstName(c: Colleague): string {
  return c.name.split(' ')[0]
}

function onDutyAt(c: Colleague, now: number): boolean {
  const { hour } = localParts(now)
  const [a, b] = c.onDuty
  return a <= b ? hour >= a && hour < b : hour >= a || hour < b
}

/** Short confirmations and request handling. Deterministic per message id. */
export function replyPlan(
  roster: Roster,
  msg: ChatMessage,
  now: number,
  playerName: string,
  ctx?: ReplyContext,
): PlannedReply[] {
  const rng = new Rng(`reply:${msg.id}`)
  const people = roster.byChannel[msg.channel]
  const awake = people.filter((p) => onDutyAt(p, now))
  const from = awake.length ? rng.pick(awake) : rng.pick(people)
  const slow = awake.length === 0
  const base = slow ? rng.int(6 * MINUTE, 14 * MINUTE) : rng.int(40_000, 3 * MINUTE)
  const you = playerName.split(' ')[0]
  const a = msg.action
  if (!a) {
    // the shift knows what the desk found out: the user called back, the box checked
    const own = msg.channel !== 'soc' && msg.channel !== 'cert' ? ctx?.shiftAnswer?.(msg) : null
    if (own) {
      // the desk's first colleague takes the calls in a shift, so the one who took it calls back
      const desk = awake.includes(people[0]) ? people[0] : from
      return [
        {
          delayMs: base,
          from: desk,
          text: rng.pick([`Zie ik, ${you}. Ik ga erachteraan.`, 'Moment, ik bel even.']),
        },
        { delayMs: base + rng.int(3 * MINUTE, 6 * MINUTE), from: desk, text: own },
      ]
    }
    const asks = msg.text.includes('?')
    // L2 and CERT answer questions through their own route, so no empty promise
    if (asks && (msg.channel === 'soc' || msg.channel === 'cert'))
      return [
        {
          delayMs: base,
          from,
          text:
            msg.channel === 'cert'
              ? 'Voor het piket graag via Escaleren, met het incidentnummer erbij. Dan zie ik wat je al hebt.'
              : `Zie ik, ${you}. Vraag het via Hulp vragen met het incidentnummer erbij, dan kijk ik mee in de Logs.`,
        },
      ]
    const texts = asks
      ? [
          'Moment, kijk ik na.',
          'Even checken, kom erop terug.',
          `Zie ik, ${you}. Geef me een paar minuten.`,
        ]
      : ['Ok.', 'Gezien.', 'Dank, noteer ik.', 'Top.', `Ok ${you}.`]
    const first = { delayMs: base, from, text: rng.pick(texts) }
    // a promise to come back is kept
    if (asks)
      return [
        first,
        { delayMs: base + rng.int(2 * MINUTE, 5 * MINUTE), from, text: followUp(msg, ctx) },
      ]
    return [first]
  }
  const inc = a.incident ? `incident ${a.incident}` : 'je melding'
  switch (a.kind) {
    case 'escalate': {
      const who = msg.channel === 'cert' ? roster.cert : roster.l2
      const first = slow ? base : rng.int(30_000, 2 * MINUTE)
      if (msg.channel === 'cert') {
        // The CERT answers from the state, never from the typed text: the
        // questions it cannot find an answer to come back, early escalation is
        // never punished.
        const open = ctx ? certQuestions(ctx.state, a.incident).filter((q) => !q.answered) : []
        if (open.length === 0)
          return [
            {
              delayMs: first,
              from: who,
              text: rng.pick([
                `Piket hier. Alles wat ik nodig heb staat erin. Ik neem ${inc} over; hou het op Active met jou als eigenaar tot ik het overzet, en blijf in dit kanaal.`,
                `Ontvangen, dank. Bron, tijd, scope, bewijs: compleet. Ik pak ${inc} op en bel de shift lead. Blijf beschikbaar voor de blast radius.`,
              ]),
            },
          ]
        const ask = open.slice(0, 3)
        const lines = ask.map((q) => `- ${q.question}`).join('\n')
        return [
          {
            delayMs: first,
            from: who,
            text: rng.pick([
              `Piket hier, dank voor de escalatie. Voordat ik overneem heb ik nog nodig:
${lines}
Zet het in het ticket of hier, dan ga ik erop.`,
              `Ontvangen. Vroeg escaleren is goed; ik mis alleen nog:
${lines}
Geen haast met mooie zinnen, feiten zijn genoeg.`,
            ]),
          },
          ...(ask.length < open.length
            ? [
                {
                  delayMs: first + rng.int(3 * MINUTE, 6 * MINUTE),
                  from: who,
                  text: `En daarna: ${open
                    .slice(3)
                    .map((q) => q.question.replace(/\?$/, '').toLowerCase())
                    .join('; ')}.`,
                },
              ]
            : []),
        ]
      }
      const hint = ctx?.hints ? l2Hints(ctx.state)[0] : undefined
      return [
        {
          delayMs: first,
          from: who,
          text: hint
            ? `Ok, ${inc} staat bij mij. ${hint}`
            : `Ok, ${inc} staat bij mij. Zet je bevindingen in het ticket, ik kijk mee in de Logs.`,
        },
      ]
    }
    case 'help': {
      const hints = ctx?.hints ? l2Hints(ctx.state) : []
      if (hints.length)
        return [
          {
            delayMs: base,
            from: roster.l2,
            text: rng.pick([hints[0], hints[Math.min(1, hints.length - 1)]]),
          },
        ]
      return [
        {
          delayMs: base,
          from: roster.l2,
          text: rng.pick([
            `Wat heb je al gezien bij ${inc}? Begin met wie, wat, wanneer, waar; dan kijk ik mee.`,
            `Kijk eerst of de entiteit op een watchlist staat en wat de eerste en laatste activiteit is. Zet dat in het ticket, dan help ik met de volgende stap.`,
          ]),
        },
      ]
    }
    case 'status':
      return [
        {
          delayMs: base,
          from: msg.channel === 'soc' ? roster.lead : from,
          text: `Dank voor de status op ${inc}.`,
        },
      ]
    case 'fraud-request': {
      const f = roster.fraud[0]
      const what =
        a.subtype === 'sim'
          ? 'de SIM-historie'
          : a.subtype === 'block'
            ? 'de blokkade'
            : 'het CRM-detail'
      return [
        {
          delayMs: rng.int(MINUTE, 3 * MINUTE),
          from: f,
          text: `Verzoek ontvangen voor ${a.target}. Ik haal ${what} op, dat duurt even.`,
        },
      ]
    }
    case 'it-request': {
      const d = roster.servicedesk[0] ?? from
      const what = IT_WHAT[a.subtype] ?? 'Het verzoek'
      // IT does what is asked, but not what cannot be: an outside sender has no session, an own address is not blocked
      const t = a.target.trim().toLowerCase()
      const external = t.includes('@') && !t.endsWith(OWN_DOMAIN)
      const ours = ctx?.ourAccount?.(t) ?? !external
      const refusal =
        (a.subtype === 'revoke' || a.subtype === 'inbox-rule') && external
          ? `${a.target} is geen account van ons, dus intrekken of een regel weghalen kan niet. Een externe afzender of domein blokkeren gaat via "Afzender of domein blokkeren".`
          : (a.subtype === 'revoke' || a.subtype === 'inbox-rule') && !ours
            ? `Ik vind geen account ${a.target} in Entra. Klopt de naam? Een UPN of de accountnaam zonder domein werkt.`
            : a.subtype === 'block-sender' && t.endsWith(OWN_DOMAIN)
              ? `${a.target} is een van onze eigen adressen; dat blokkeren we niet op de mailgateway. Is het account overgenomen, dan is "Sessies intrekken en wachtwoord resetten" de stap.`
              : null
      if (refusal) return [{ delayMs: rng.int(MINUTE, 3 * MINUTE), from: d, text: refusal }]
      return [
        {
          delayMs: rng.int(MINUTE, 4 * MINUTE),
          from: d,
          // without an incident IT still acts on the SOC's word, and logs it on its own ticket
          text: a.incident
            ? `${what} voor ${a.target}: opgepakt door IT-beheer, gelogd onder ${inc}.`
            : `${what} voor ${a.target}: opgepakt door IT-beheer. Er hangt nog geen incident aan, dus ik log het op een servicedeskticket; zet het incidentnummer in je ticket zodra je er een hebt.`,
        },
        ...(!ctx?.scripted
          ? [
              {
                delayMs: rng.int(6 * MINUTE, 15 * MINUTE),
                from: d,
                text: `${what} voor ${a.target} is uitgevoerd door IT-beheer.`,
              },
            ]
          : []),
      ]
    }
    case 'noc-request': {
      const n = roster.noc[0]
      const what =
        a.subtype === 'block-ip'
          ? `Blokkade van ${a.target} op de firewall`
          : a.subtype === 'isolate'
            ? `Isolatie van ${a.target}`
            : `De change-informatie voor ${a.target}`
      return [
        {
          delayMs: rng.int(MINUTE, 4 * MINUTE),
          from: n,
          text: a.incident
            ? `${what}: in behandeling, ik log het onder ${inc}.`
            : `${what}: in behandeling. Incidentnummer erbij graag, anders kan ik niet loggen.`,
        },
        ...(a.incident && !ctx?.scripted
          ? [
              {
                delayMs: rng.int(5 * MINUTE, 12 * MINUTE),
                from: n,
                text:
                  a.subtype === 'change'
                    ? `Geen change gevonden voor ${a.target} in het venster van vandaag.`
                    : `${what} uitgevoerd, gelogd onder ${inc}.`,
              },
            ]
          : []),
      ]
    }
  }
}

/** Which part of the day a shift is, and which shift handed over to it. */
export function shiftPart(shiftStart: number): {
  part: 'dag' | 'middag' | 'avond' | 'nacht'
  previous: 'ochtenddienst' | 'dagdienst' | 'avonddienst' | 'nachtdienst'
} {
  const hour = localParts(shiftStart).hour
  if (hour >= 6 && hour < 11) return { part: 'dag', previous: 'nachtdienst' }
  // a shift that starts around noon takes over from the morning, not from the night
  if (hour >= 11 && hour < 14) return { part: 'middag', previous: 'ochtenddienst' }
  if (hour >= 14 && hour < 22) return { part: 'avond', previous: 'dagdienst' }
  return { part: 'nacht', previous: 'avonddienst' }
}

function hhmm(ms: number): string {
  const d = new Date(ms)
  const { hour } = localParts(ms)
  return `${String(hour).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/**
 * A few lines of background chatter before and during the shift, so channels
 * are not empty. What people say follows the part of the day: a morning has a
 * busy servicedesk and a fraud desk starting up, a night has a skeleton crew.
 */
export function ambientChat(
  roster: Roster,
  seed: string,
  shiftStart: number,
  shiftEnd: number,
): ChatMessage[] {
  const rng = new Rng(`${seed}:ambient`)
  const out: ChatMessage[] = []
  let n = 0
  const add = (at: number, channel: ChannelId, from: Colleague, text: string) =>
    out.push({ id: `amb-${n++}`, at, channel, from: from.name, me: false, text, action: null })
  const h = (x: number) => shiftStart + x * 60 * MINUTE
  const { part, previous } = shiftPart(shiftStart)
  const prev = previous[0].toUpperCase() + previous.slice(1)

  add(
    h(-0.55),
    'soc',
    roster.outgoing,
    `${prev} klaar: wachtrij bijgewerkt, de overdracht staat in het SOC-postvak. Ik ben weg.`,
  )

  if (part === 'dag') {
    add(
      h(-2),
      'noc',
      roster.noc[1],
      `Backbone rustig. Link naar Groningen had om ${hhmm(h(-2.4)).slice(0, 2)}:40 een flap, hersteld.`,
    )
    add(
      h(-1.1),
      'noc-change',
      roster.change,
      'Changevenster vannacht afgerond. Vandaag geen geplande changes op de core, wel CHG-26-1182 (firmware op accesslaag Rotterdam) tussen 13:00 en 15:00.',
    )
    add(h(-0.4), 'soc', roster.l2, 'Goedemorgen. Ik zit tot 16:00 op L2; roep maar.')
    add(
      h(0.6),
      'servicedesk',
      roster.servicedesk[0],
      'Drukke ochtend: ongeveer 40 tickets open, meeste wachtwoordresets.',
    )
    add(
      h(1.7),
      'fraudedesk',
      roster.fraud[1],
      'Dagstart fraudedesk gedaan. Niets bijzonders uit de nacht.',
    )
    const snmp = h(3.2)
    add(
      snmp,
      'noc',
      roster.noc[0],
      `Even ter info: SNMP-poller herstart om ${hhmm(snmp + 3 * MINUTE)}, verwacht geen impact.`,
    )
    const lunch = h(4.4)
    const lh = localParts(lunch).hour
    if (lh >= 11 && lh < 13 && rng.chance(0.7))
      add(lunch, 'soc', roster.lead, 'Lunch: ik ben er 12:30 tot 13:00 niet. L2 neemt waar.')
    add(
      h(5.8),
      'servicedesk',
      roster.servicedesk[1],
      'Ter info: medewerker uit Rotterdam belde over een mail "die er raar uitzag". Doorgestuurd naar het SOC-postvak.',
    )
  } else if (part === 'middag') {
    add(h(-1.2), 'noc', roster.noc[1], 'Backbone rustig, geen open storingen bij de overdracht.')
    add(h(-0.4), 'soc', roster.l2, 'Goedemiddag. Ik zit tot 17:00 op L2; roep maar.')
    add(
      h(1.4),
      'servicedesk',
      roster.servicedesk[0],
      'Middag: ongeveer 25 tickets open, vooral vragen over mail en Teams.',
    )
    const snmp = h(2.7)
    add(
      snmp,
      'noc',
      roster.noc[0],
      `Even ter info: SNMP-poller herstart om ${hhmm(snmp + 3 * MINUTE)}, verwacht geen impact.`,
    )
  } else if (part === 'avond') {
    add(h(-0.4), 'soc', roster.l2, 'Ik zit nog tot 23:00 op L2. Daarna piket via #cert-oncall.')
    add(h(-1.5), 'noc', roster.noc[1], 'Backbone rustig, geen open storingen bij de overdracht.')
    add(
      h(1.3),
      'servicedesk',
      roster.servicedesk[0],
      'Servicedesk gaat om 18:00 naar avondbezetting; spoed via het piketnummer.',
    )
    add(
      h(2.6),
      'noc',
      roster.noc[0],
      'Monitoring: alarm op koeling in datacenter Groningen, technicus onderweg. Geen impact op diensten.',
    )
  } else {
    add(
      h(-0.4),
      'soc',
      roster.l2,
      'Ik ben er nog even. Vanaf middernacht op afroep: tag me in #soc als je een tweede paar ogen nodig hebt.',
    )
    add(h(-1.5), 'noc', roster.noc[1], 'Backbone rustig, geen open storingen bij de overdracht.')
    if (rng.chance(0.6))
      add(
        h(1.6),
        'noc',
        roster.noc[0],
        'Monitoring: alarm op koeling in datacenter Groningen, technicus onderweg. Geen impact op diensten.',
      )
  }
  return out.filter((m) => m.at < shiftEnd).sort((a, b) => a.at - b.at)
}

const IT_WHAT: Record<string, string> = {
  revoke: 'Sessies intrekken en wachtwoord resetten',
  'inbox-rule': 'Postvakregel verwijderen',
  purge: 'Mail uit de postvakken halen',
  'block-sender': 'Blokkade van de afzender',
  'app-consent': 'Toestemming intrekken en de app uitschakelen',
}
const IT_LABEL: Record<string, string> = {
  revoke: 'sessies intrekken',
  'inbox-rule': 'postvakregel verwijderen',
  purge: 'mail verwijderen',
  'block-sender': 'afzender blokkeren',
  'app-consent': 'app-toestemming intrekken',
}

export function describeAction(a: StructuredAction): string {
  const inc = a.incident ? ` (incident ${a.incident})` : ''
  switch (a.kind) {
    case 'escalate':
      return `Escalatie${inc}: ${a.text}`
    case 'help':
      return `Hulpvraag${inc}: ${a.text}`
    case 'status':
      return `Status${inc}: ${a.text}`
    case 'fraud-request':
      return `Verzoek fraudedesk, ${a.subtype === 'sim' ? 'SIM-historie' : a.subtype === 'block' ? 'blokkade' : 'CRM-detail'} voor ${a.target}${inc}${a.text ? `: ${a.text}` : ''}`
    case 'it-request':
      return `Verzoek IT-beheer, ${IT_LABEL[a.subtype] ?? a.subtype} ${a.target}${inc}${a.text ? `: ${a.text}` : ''}`
    case 'noc-request':
      return `Verzoek NOC, ${a.subtype === 'block-ip' ? 'IP blokkeren' : a.subtype === 'isolate' ? 'host isoleren' : 'change opvragen'} ${a.target}${inc}${a.text ? `: ${a.text}` : ''}`
  }
}

export { firstName }

/**
 * CERT asked for answers after an early escalation; once the ticket holds
 * them, the piket reads it and takes the incident over without a second ask.
 */
export function certTakeover(roster: Roster, incident: number | null, key: string): PlannedReply {
  const rng = new Rng(`cert-takeover:${key}`)
  const inc = incident ? `incident ${incident}` : 'de zaak'
  return {
    delayMs: rng.int(MINUTE, 3 * MINUTE),
    from: roster.cert,
    text: rng.pick([
      `Ticket gelezen, nu is het compleet. Ik neem ${inc} over; hou het op Active met jou als eigenaar tot ik het overzet.`,
      `Dank, het ticket beantwoordt mijn vragen. ${inc[0].toUpperCase()}${inc.slice(1)} ligt nu bij CERT; blijf in dit kanaal voor de blast radius.`,
    ]),
  }
}
