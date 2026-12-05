import { describe, expect, it } from 'vitest'
import { MINUTE } from '../src/engine/generator'
import { certQuestions, deriveState, l2Hints, type JournalEntry } from '../src/engine/state'
import { grade, gradeFields, summarize } from '../src/engine/grader'
import { rustigeNacht } from '../src/shifts/rustige-nacht'
import { matchesExpected } from '../src/shifts/format'
import { buildRoster, replyPlan } from '../src/workplace/colleagues'
import { buildWorld } from '../src/engine/generator'
import type { ChatMessage } from '../src/workplace/model'

// Tuesday 8 December 2026, 23:00 Amsterdam = 22:00 UTC
const START = Date.UTC(2026, 11, 8, 22, 0)
const END = START + 3 * 60 * MINUTE

let n = 0
function act(
  minute: number,
  kind: string,
  detail: Record<string, unknown> = {},
  label = kind,
): JournalEntry {
  return { id: `t${++n}`, at: START + minute * MINUTE, kind, label, detail }
}

/** A good night on level 1, in a sensible order. */
function goodNight(): JournalEntry[] {
  return [
    act(1, 'chat.message', { channel: 'soc', text: 'Nachtdienst zit, ik neem de wachtrij over.' }),
    act(
      3,
      'mail.open',
      { id: 'm1', subject: 'Overdracht avondploeg', from: 'x' },
      'Mail geopend: Overdracht avondploeg',
    ),
    act(6, 'incident.assign', { incident: 10836 }),
    act(8, 'entity.open', { kind: 'account', value: 'adm_rvries' }),
    act(12, 'logs.run', {
      query: 'SigninLogs | where UserPrincipalName has "peeters"',
      rows: 4,
      tables: ['SigninLogs'],
    }),
    act(14, 'logs.bookmark', { table: 'SigninLogs', note: 'VPN-aanmeldingen' }),
    act(20, 'ticket.save', {
      incident: 10836,
      who: 'adm_rvries via JMP-01',
      what: 'NK-003 Privileged account logon outside office hours; verwacht, change CHG-26-1190',
      when: '2026-12-09 00:12 UTC',
      where: 'SecurityEvent 4624 op JMP-01',
      impact: 'Geen klant, geen dienst geraakt.',
      nextStep: 'Sluiten als BenignPositive.',
      evidence: [1],
    }),
    act(25, 'incident.close', {
      incident: 10836,
      classification: 'BenignPositive',
      reason: 'change CHG-26-1190',
    }),
    act(170, 'handover.submit', {
      open: '10839',
      done: '10836 gesloten',
      pending: 'niets',
      first: 'TUN-118 nakijken',
    }),
  ]
}

const incidents = [
  {
    number: 10836,
    title: 'Privileged account logon outside office hours',
    severity: 'Low',
    createdTime: START - 20 * MINUTE,
    ownedBefore: false,
  },
  {
    number: 10839,
    title: 'Excessive NXDOMAIN from single host',
    severity: 'Low',
    createdTime: START - 60 * MINUTE,
    ownedBefore: false,
  },
]

function gradeOf(journal: JournalEntry[], fields: Record<string, string> = {}) {
  return grade({
    shift: rustigeNacht,
    level: '1',
    shiftStart: START,
    shiftEnd: END,
    now: END,
    journal,
    state: deriveState(journal),
    fields,
    notifications: {
      cbwEarly: { submittedAt: null, awareAt: null },
      cbw72: { submittedAt: null },
      avg: { submittedAt: null, awareAt: null },
    },
    incidents,
  })
}

describe('investigation state', () => {
  it('is derived from the journal', () => {
    const s = deriveState(goodNight())
    expect(s.tablesSearched.SigninLogs).toBe(1)
    expect(s.entities[0]).toMatchObject({ kind: 'account', value: 'adm_rvries' })
    expect(s.incidentsAssigned).toEqual([10836])
    expect(s.incidentsClosed[0]).toMatchObject({
      incident: 10836,
      classification: 'BenignPositive',
    })
    expect(s.bookmarks).toBe(1)
    expect(s.mailsRead).toEqual(['Overdracht avondploeg'])
    expect(s.ticket?.what).toContain('NK-003')
    expect(s.handoverAt).toBe(START + 170 * MINUTE)
    expect(s.firstActionAt).toBe(START + MINUTE)
  })

  it('quiet actions do not count as the first action', () => {
    const s = deriveState([
      act(0, 'window.open', { id: 'clock' }),
      act(5, 'incident.assign', { incident: 1 }),
    ])
    expect(s.firstActionAt).toBe(START + 5 * MINUTE)
    expect(s.windows).toEqual(['clock'])
  })

  it("CERT's seven questions are answered by the work, not by words", () => {
    const empty = certQuestions(deriveState([]))
    expect(empty).toHaveLength(7)
    expect(empty.every((q) => !q.answered)).toBe(true)
    const full = certQuestions(deriveState(goodNight()), 10836)
    const open = full.filter((q) => !q.answered).map((q) => q.id)
    expect(open).toEqual([])
    const noTicket = certQuestions(
      deriveState(goodNight().filter((a) => a.kind !== 'ticket.save')),
      10836,
    )
    expect(noTicket.filter((q) => !q.answered).map((q) => q.id)).toContain('seen')
  })

  it('L2 hints name the next sensible step and fall silent when on course', () => {
    const first = l2Hints(deriveState([]))
    expect(first[0]).toMatch(/toe/)
    const later = l2Hints(deriveState(goodNight()))
    expect(later).toEqual([])
  })
})

describe('grader', () => {
  it('a good night scores full marks on correctness and order', () => {
    const g = gradeOf(goodNight())
    expect(g.correctness.score).toBe(50)
    expect(g.order.score).toBe(30)
    expect(g.notifications.score).toBe(10)
    expect(g.correctness.items.find((i) => i.id === 'no-customer')?.ok).toBe(true)
    expect(g.consequences).toEqual([])
  })

  it('an empty shift scores nothing for order either', () => {
    const g = gradeOf([])
    expect(g.correctness.score).toBe(0)
    expect(g.order.score).toBe(0)
    expect(g.total).toBe(10)
    expect(g.consequences.map((c) => c.id)).toContain('no-handover')
  })

  it('a forbidden action costs its weight and triggers its consequence', () => {
    const j = [
      ...goodNight(),
      act(30, 'customer.open', { msisdn: '0612345678', inIncident: false }),
    ]
    const g = gradeOf(j)
    expect(g.correctness.items.find((i) => i.id === 'no-customer')?.ok).toBe(false)
    expect(g.correctness.score).toBeLessThan(50)
    expect(g.consequences.map((c) => c.id)).toContain('customer-opened')
  })

  it('closing before reading the handover breaks an order rule', () => {
    const j = goodNight().filter((a) => a.kind !== 'mail.open')
    j.push(
      act(
        40,
        'mail.open',
        { subject: 'Overdracht avondploeg' },
        'Mail geopend: Overdracht avondploeg',
      ),
    )
    const g = gradeOf(j)
    const rule = g.order.items.find(
      (o) => o.before === 'read-handover' && o.after === 'close-with-reason',
    )
    expect(rule?.applicable).toBe(true)
    expect(rule?.ok).toBe(false)
    expect(g.order.score).toBeLessThan(30)
  })

  it('the triage SLA is yes or no per incident', () => {
    const g = gradeOf(goodNight())
    const sla = g.speed.items.find((s) => s.incident === 10836)
    expect(sla?.ok).toBe(true)
    const late = gradeOf(
      goodNight().map((a) =>
        a.kind === 'incident.assign' || a.kind === 'incident.close'
          ? { ...a, at: START + 150 * MINUTE }
          : a,
      ),
    )
    expect(late.speed.items.find((s) => s.incident === 10836)?.ok).toBe(false)
  })

  it('closing straight away counts as picking the incident up', () => {
    const j = goodNight().filter((a) => a.kind !== 'incident.assign')
    expect(gradeOf(j).speed.items.find((s) => s.incident === 10836)?.ok).toBe(true)
  })

  it('an inherited incident due at the start of the shift gets the first quarter', () => {
    // 10839 was raised an hour before the shift; Low has a 60 minute SLA
    const j = [...goodNight(), act(12, 'incident.assign', { incident: 10839 })]
    const sla = gradeOf(j).speed.items.find((s) => s.incident === 10839)
    expect(sla?.due).toBe(START + 15 * MINUTE)
    expect(sla?.ok).toBe(true)
  })

  it('an incident that arrives after the handover belongs to the next shift', () => {
    const late = {
      number: 10850,
      title: 'Account locked out',
      severity: 'Informational',
      createdTime: START + 175 * MINUTE,
      ownedBefore: false,
    }
    const g = grade({
      shift: rustigeNacht,
      level: '1',
      shiftStart: START,
      shiftEnd: END,
      now: END,
      journal: goodNight(),
      state: deriveState(goodNight()),
      fields: {},
      notifications: {
        cbwEarly: { submittedAt: null, awareAt: null },
        cbw72: { submittedAt: null },
        avg: { submittedAt: null, awareAt: null },
      },
      incidents: [...incidents, late],
    })
    expect(g.speed.items.some((s) => s.incident === 10850)).toBe(false)
  })

  it('two actions on a paused clock keep their journal order', () => {
    // read the handover and close in the same simulated minute, in that order
    const j = goodNight().map((a) =>
      a.kind === 'incident.close' ? { ...a, at: START + 3 * MINUTE } : a,
    )
    j.sort((a, b) => a.at - b.at)
    const rule = gradeOf(j).order.items.find(
      (o) => o.before === 'read-handover' && o.after === 'close-with-reason',
    )
    expect(rule?.ok).toBe(true)
    // the other way round is still wrong
    const k = j.map((a) => (a.kind === 'mail.open' ? { ...a, at: START + 3 * MINUTE } : a))
    const mail = k.findIndex((a) => a.kind === 'mail.open')
    const [m] = k.splice(mail, 1)
    k.splice(k.findIndex((a) => a.kind === 'incident.close') + 1, 0, m)
    const wrong = gradeOf(k).order.items.find(
      (o) => o.before === 'read-handover' && o.after === 'close-with-reason',
    )
    expect(wrong?.ok).toBe(false)
  })

  it('a notification without a notifiable incident costs the notification points', () => {
    const g = grade({
      shift: rustigeNacht,
      level: '1',
      shiftStart: START,
      shiftEnd: END,
      now: END,
      journal: goodNight(),
      state: deriveState(goodNight()),
      fields: {},
      notifications: {
        cbwEarly: { submittedAt: START + 60 * MINUTE, awareAt: START },
        cbw72: { submittedAt: null },
        avg: { submittedAt: null, awareAt: null },
      },
      incidents,
    })
    expect(g.notifications.score).toBe(0)
  })

  it('fields are checked element by element with a why', () => {
    const r = gradeFields(rustigeNacht.rubric, {
      'ticket.who': 'adm_rvries via JMP-01',
      'ticket.what': 'wat gezien',
    })
    const who = r.find((f) => f.field === 'ticket.who')!
    expect(who.ok).toBe(true)
    const what = r.find((f) => f.field === 'ticket.what')!
    expect(what.ok).toBe(false)
    expect(what.elements.filter((e) => !e.ok).every((e) => e.why.length > 10)).toBe(true)
    expect(what.senior.length).toBeGreaterThan(10)
  })

  it('the summary carries the four parts and what was missed', () => {
    const g = gradeOf([])
    const s = summarize(g, { shift: 'rustige-nacht', level: '1', seed: 'x', at: 1 })
    expect(s.missed).toContain('handover')
    expect(s.total).toBe(g.total)
    expect(s.resolution).toBe('')
  })
})

describe('one request, two routes', () => {
  it('a request from the customer file counts like the same request in the chat', () => {
    const fromFile = {
      kind: 'customer.request',
      label: 'Verzoek aan fraudedesk: SIM-historie +31600000000',
      detail: { msisdn: '+31600000000', kind: 'sim', incident: 10848 },
    }
    const block = { ...fromFile, detail: { ...fromFile.detail, kind: 'block' } }
    const byId = (id: string) => rustigeNacht.expected.find((e) => e.id === id)!
    expect(matchesExpected(fromFile, byId('sim-history-desk'))).toBe(true)
    expect(matchesExpected(fromFile, byId('sim-history'))).toBe(true)
    expect(matchesExpected(block, byId('freeze-lines'))).toBe(true)
    expect(matchesExpected(block, byId('sim-history-desk'))).toBe(false)
  })
})

describe('colleagues with investigation state', () => {
  const world = buildWorld('nacht-01', { employees: 60, customers: 100 })
  const roster = buildRoster(world, 'nacht-01')
  const esc = (text: string): ChatMessage => ({
    id: 'm',
    at: START + 30 * MINUTE,
    channel: 'cert',
    from: 'Sam',
    me: true,
    text,
    action: { kind: 'escalate', incident: 10836, subtype: '', target: '', text },
  })

  it('CERT asks the unanswered questions before taking over', () => {
    const plan = replyPlan(
      roster,
      esc('Verdachte login, pak je dit op?'),
      START + 30 * MINUTE,
      'Sam',
      {
        state: deriveState([]),
        hints: true,
      },
    )
    expect(plan.length).toBeGreaterThanOrEqual(1)
    expect(plan[0].text).toMatch(/\?/)
    expect(plan[0].text).toMatch(/UTC|bron|gezien/i)
  })

  it('CERT takes over when the seven questions are answered', () => {
    const j = [
      ...goodNight(),
      act(28, 'chat.status', { channel: 'soc', text: 'Status: 10836 is ruis, 10839 open.' }),
    ]
    const plan = replyPlan(roster, esc('Escalatie 10836.'), START + 30 * MINUTE, 'Sam', {
      state: deriveState(j),
      hints: true,
    })
    expect(plan.some((p) => /over|pak|neem/i.test(p.text))).toBe(true)
    expect(plan.every((p) => !/^- /m.test(p.text))).toBe(true)
  })

  const ask = (channel: ChatMessage['channel'], text: string, id: string): ChatMessage => ({
    id,
    at: START + 30 * MINUTE,
    channel,
    from: 'Sam',
    me: true,
    text,
    action: null,
  })
  const tickets = {
    state: deriveState([]),
    hints: true,
    lookupTicket: (id: string) =>
      id === 'CHG-26-1188'
        ? {
            summary: 'Wijziging: herstart SQL Server op SQL-03',
            transcript: 'Goedgekeurd door wachtdienst. Uitvoerder Bas Dijkstra.',
          }
        : null,
  }

  it('a colleague who says they will look comes back, with the ticket if one was named', () => {
    const plan = replyPlan(
      roster,
      ask('noc', 'Klopt CHG-26-1188 voor de herstart op SQL-03?', 'q1'),
      START + 30 * MINUTE,
      'Sam',
      tickets,
    )
    expect(plan).toHaveLength(2)
    expect(plan[1].delayMs).toBeGreaterThan(plan[0].delayMs)
    expect(plan[1].text).toMatch(/CHG-26-1188 staat erin/)
    expect(plan[1].text).toMatch(/Uitvoerder Bas Dijkstra/)
  })

  it('a change number that does not exist is said out loud', () => {
    const plan = replyPlan(
      roster,
      ask('noc-change', 'Is CHG-26-9999 vannacht goedgekeurd?', 'q2'),
      START + 30 * MINUTE,
      'Sam',
      tickets,
    )
    expect(plan[1].text).toMatch(/CHG-26-9999 kan ik niet vinden/)
  })

  it('a question in #cert-oncall points to Escaleren instead of a promise', () => {
    const plan = replyPlan(
      roster,
      ask('cert', 'Mag ik je iets vragen?', 'q3'),
      START + 30 * MINUTE,
      'Sam',
      tickets,
    )
    expect(plan).toHaveLength(1)
    expect(plan[0].text).toMatch(/Escaleren/)
  })
})

describe('reported mail headers', () => {
  it('Date is the moment of sending: before the first Received hop', async () => {
    const { buildHeaders } = await import('../src/workplace/mailbox')
    const at = Date.UTC(2026, 11, 11, 10, 32)
    for (const internal of [false, true]) {
      const h = buildHeaders({
        from: internal ? 'a.b@noordkabel.example' : 'no-reply@sender.example',
        to: ['c.d@noordkabel.example'],
        subject: 'x',
        at,
        messageId: 'm@x',
        senderIp: '203.0.113.9',
        senderHost: 'mta.sender.example',
        internal,
      })
      const received = [...h.matchAll(/^Received: .*; (.+)$/gm)].map((m) => Date.parse(m[1]))
      const date = Date.parse(/^Date: (.+)$/m.exec(h)![1])
      expect(received.length).toBeGreaterThan(1)
      expect(date).toBeLessThan(Math.min(...received))
    }
  })
})
