// The people on the other side of the chat. Built from the generated world so
// names, roles and mail addresses match the logs. Replies here are the short
// confirmations every message gets; the investigation logic that makes
// colleagues useful arrives with the shift state (MP5) and plugs in through
// `replyPlan`.
import { Rng, type World, MINUTE, localParts } from '../engine/generator'
import type { ChannelId, ChatMessage, Colleague, StructuredAction } from './model'

export interface Roster {
  all: Colleague[]
  byChannel: Record<ChannelId, Colleague[]>
  l2: Colleague
  lead: Colleague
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
  return { all, byChannel, l2, lead, cert, noc, change, fraud, servicedesk }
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
    const asks = msg.text.includes('?')
    const texts = asks
      ? [
          'Moment, kijk ik na.',
          'Even checken, kom erop terug.',
          `Zie ik, ${you}. Geef me een paar minuten.`,
        ]
      : ['Ok.', 'Gezien.', 'Dank, noteer ik.', 'Top.', `Ok ${you}.`]
    return [{ delayMs: base, from, text: rng.pick(texts) }]
  }
  const inc = a.incident ? `incident ${a.incident}` : 'je melding'
  switch (a.kind) {
    case 'escalate': {
      const who = msg.channel === 'cert' ? roster.cert : roster.l2
      return [
        {
          delayMs: slow ? base : rng.int(30_000, 2 * MINUTE),
          from: who,
          text:
            msg.channel === 'cert'
              ? `Piket hier. Ik pak ${inc} op. Stuur je ticket en bookmarks, en hou het incident op Active met jou als eigenaar tot ik overneem.`
              : `Ok, ${inc} staat bij mij. Zet je bevindingen in het ticket, ik kijk mee in de Logs.`,
        },
      ]
    }
    case 'help':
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
          text: `${what}: in behandeling. Incidentnummer erbij graag, anders kan ik niet loggen.`,
        },
        ...(a.incident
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

/** A few lines of background chatter before and during the shift, so channels are not empty. */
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
  add(
    h(-9.5),
    'soc',
    roster.lead,
    'Nachtdienst: wachtrij is bijgewerkt, twee Lows blijven open voor de ochtend. Zie overdrachtsmail.',
  )
  add(
    h(-2),
    'noc',
    roster.noc[1],
    `Backbone rustig. Link naar Groningen had om ${String(localParts(h(-2.4)).hour).padStart(2, '0')}:40 een flap, hersteld.`,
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
  add(
    h(3.2),
    'noc',
    roster.noc[0],
    'Even ter info: SNMP-poller herstart om 10:10, verwacht geen impact.',
  )
  if (rng.chance(0.7))
    add(h(4.4), 'soc', roster.lead, 'Lunch: ik ben er 12:30 tot 13:00 niet. L2 neemt waar.')
  add(
    h(5.8),
    'servicedesk',
    roster.servicedesk[1],
    'Ter info: medewerker uit Rotterdam belde over een mail "die er raar uitzag". Doorgestuurd naar het SOC-postvak.',
  )
  return out.filter((m) => m.at < shiftEnd)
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
    case 'noc-request':
      return `Verzoek NOC, ${a.subtype === 'block-ip' ? 'IP blokkeren' : a.subtype === 'isolate' ? 'host isoleren' : 'change opvragen'} ${a.target}${inc}${a.text ? `: ${a.text}` : ''}`
  }
}

export { firstName }
