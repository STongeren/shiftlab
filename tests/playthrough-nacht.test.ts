// Rustige nacht on level 1, played through the store: a careful analyst and a
// careless one. Also checks that the people and changes the shift talks about
// are really in the data.
import { describe, expect, it, afterEach } from 'vitest'
import { MINUTE } from '../src/engine/generator'
import { LEVELS } from '../src/shifts'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { currentIncidents, incidentEntities } from '../src/workplace/incidents'
import { gradeFromStore } from '../src/workplace/debrief/grade'
import { gradeFields } from '../src/engine/grader'

const SMALL = { world: { employees: 120, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
// Tuesday 8 December 2026, 23:00 Amsterdam = 22:00 UTC
const START = Date.UTC(2026, 11, 8, 22, 0)

function session(seed = 'nacht-01'): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 3,
      factor: LEVELS['1'].factor,
      playerName: 'Sam',
      density: 0.5,
      shift: 'rustige-nacht',
      level: '1',
    },
    SMALL,
  )
  while (s.loadStep(20_000) < 1) {
    /* generate */
  }
  return s
}

const st = () => useWorkplace.getState()

function play(s: Session) {
  st().start(s)
  return {
    at(min: number) {
      s.clock.set(START + min * MINUTE)
      st().tick(s.clock.state())
    },
    /** Pick up everything nobody owns yet, as a careful analyst does on every round. */
    triage() {
      for (const i of currentIncidents(s.dataset, st().clock.now))
        if (i.status !== 'Closed' && !i.ownerUpn) st().assignToMe(i.number)
    },
    open() {
      return currentIncidents(s.dataset, st().clock.now).filter((i) => i.status !== 'Closed')
    },
    query(text: string) {
      st().setQuery(text)
      st().runLogs()
      return st().logs.result
    },
  }
}

afterEach(() => st().end())

describe('rustige nacht, level 1, played through', () => {
  for (const seed of ['nacht-01', 'nacht-02', 'nacht-07']) {
    it(`a careful night scores full marks (${seed})`, () => {
      const s = session(seed)
      const p = play(s)
      const caller = s.run!.cast.vpnCaller
      p.at(1)
      st().setChannel('soc')
      st().sendChat('Nachtdienst zit, ik neem de wachtrij over.', null)
      st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
      p.triage()

      // 23:30 the VPN caller: really in the data
      p.at(30)
      p.triage()
      const vpn = p.query(`SigninLogs | where UserPrincipalName == "${caller}"`)
      const fails = vpn!.rows.filter((r) => String(r.ResultType) === '50126')
      expect(fails.length).toBeGreaterThanOrEqual(5)
      expect(fails.every((r) => r.AppDisplayName === 'Noordkabel VPN')).toBe(true)
      p.at(60)
      const after = p.query(
        `SigninLogs | where UserPrincipalName == "${caller}" and ResultType == "0"`,
      )
      expect(after!.rows.length).toBeGreaterThan(0)
      st().openEntity({ kind: 'account', value: caller })

      p.at(70)
      p.triage()
      // 01:10 the hourly rules have run: check the change behind the admin logon, then close
      p.at(130)
      p.triage()
      const admins = p
        .open()
        .filter((i) => i.title.startsWith('Privileged account'))
        .sort((a, b) => a.number - b.number)
      const admin = admins[0]
      expect(admin, 'night admin incident').toBeTruthy()
      const account = incidentEntities(s.dataset, admin, st().clock.now).find(
        (e) => e.type === 'account',
      )!.value
      const sam = account.split('@')[0]
      const tickets = p.query(
        'ServiceDesk_CL | where Channel == "internal" | project TimeGenerated, TicketId, Summary, AgentId',
      )!.rows
      expect(tickets.map((r) => r.TicketId)).toContain('CHG-26-1188')
      // every night logon of an admin has a ticket from the servicedesk behind it
      for (const inc of p.open().filter((i) => i.title.startsWith('Privileged account'))) {
        const who = incidentEntities(s.dataset, inc, st().clock.now)
          .filter((e) => e.type === 'account')
          .map((e) => e.value.split('@')[0])
        const emp = s.dataset.world.employees.find((e) => who.includes(e.adminAccount ?? ''))!
        expect(
          tickets.some((r) => r.AgentId === emp.id),
          `ticket for ${who.join(',')}`,
        ).toBe(true)
      }
      st().setChannel('noc')
      st().sendChat('', {
        kind: 'noc-request',
        incident: admin.number,
        subtype: 'change',
        target: 'JMP-01',
        text: '',
      })
      p.at(140)
      expect(
        st()
          .messages.filter((m) => m.channel === 'noc' && !m.me)
          .some((m) => m.text.includes('CHG-26-1188')),
      ).toBe(true)
      for (const a of admins)
        st().closeIncident(
          a.number,
          'BenignPositive',
          'SuspiciousButExpected',
          'ticket in ServiceDesk_CL',
        )

      p.at(150)
      st().setTicket({
        incident: admin.number,
        who: `${sam} via JMP-01`,
        what: 'NK-003 Privileged account logon outside office hours; verwacht, change CHG-26-1188',
        when: '23:12 UTC eerste logon',
        where: 'SecurityEvent 4624 op JMP-01, ServiceDesk_CL',
        impact: 'Geen klant, geen dienst geraakt.',
        nextStep: 'Sluiten, geen verdere actie.',
      })
      st().saveTicket()
      p.at(170)
      p.triage()
      st().setHandover({
        open: `Incident ${p.open()[0]?.number ?? ''} NXDOMAIN blijft open, TUN-118.`,
        done: `Incident ${admin.number} gesloten, VPN-beller nagekeken.`,
        pending: 'Niets uitstaand.',
        first: 'Kijk of de proxy-logs na CHG-26-1190 doorlopen.',
      })
      st().submitHandover()

      const g = gradeFromStore(st())!
      expect(g.correctness.items.filter((i) => !i.ok).map((i) => i.id)).toEqual([])
      expect(g.order.items.filter((o) => o.applicable && !o.ok).map((o) => o.before)).toEqual([])
      expect(g.speed.items.filter((i) => !i.ok).map((i) => i.title)).toEqual([])
      expect(g.fields.filter((f) => !f.ok).map((f) => f.field)).toEqual([])
      expect(g.total).toBe(100)
      // the senior examples name this run's facts and meet their own rubric
      const senior = Object.fromEntries(g.fields.map((f) => [f.field, f.senior]))
      expect(JSON.stringify(senior)).not.toMatch(/\{[a-z]+:|\{[a-zA-Z]+\}/)
      expect(senior['ticket.who']).toContain(sam)
      expect(senior['handover.done']).toContain(String(admin.number))
      expect(
        gradeFields(s.run!.shift.rubric, senior)
          .filter((f) => !f.ok)
          .map((f) => f.field),
      ).toEqual([])
    })
  }

  it('a careless night opens a customer file and skips the handover', () => {
    const s = session()
    const p = play(s)
    p.at(20)
    st().openCustomer('+31612345678')
    p.at(170)
    const g = gradeFromStore(st())!
    const byId = Object.fromEntries(g.correctness.items.map((i) => [i.id, i]))
    expect(byId['no-customer'].ok).toBe(false)
    expect(byId['handover'].ok).toBe(false)
    expect(g.consequences.map((c) => c.id)).toEqual(
      expect.arrayContaining(['no-handover', 'customer-opened']),
    )
    expect(g.total).toBeLessThan(30)
  })
})
