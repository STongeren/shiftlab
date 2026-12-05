// Rustige nacht on level 1, played through the store: a careful analyst and a
// careless one. Also checks that the people and changes the shift talks about
// are really in the data.
import { describe, expect, it, afterEach } from 'vitest'
import { MINUTE } from '../src/engine/generator'
import { LEVELS, rubricFor, type LevelId } from '../src/shifts'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { currentIncidents, incidentEntities } from '../src/workplace/incidents'
import { gradeFromStore } from '../src/workplace/debrief/grade'
import { gradeFields } from '../src/engine/grader'
import { noteScore, runs, seeds } from './bots/seeds'

const SMALL = { world: { employees: 120, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
// Tuesday 8 December 2026, 23:00 Amsterdam = 22:00 UTC
const START = Date.UTC(2026, 11, 8, 22, 0)

function session(seed = 'nacht-01', level: LevelId = '1'): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 3,
      factor: LEVELS[level].factor,
      playerName: 'Sam',
      density: 0.5,
      shift: 'rustige-nacht',
      level,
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
    incident(title: string) {
      return currentIncidents(s.dataset, st().clock.now).find((i) => i.title.includes(title))
    },
    ask(channel: 'noc' | 'fraudedesk', subtype: string, target: string, incident: number | null) {
      st().setChannel(channel)
      st().sendChat('', {
        kind: channel === 'noc' ? 'noc-request' : 'fraud-request',
        incident,
        subtype,
        target,
        text: '',
      })
    },
    chat(channel: string) {
      return st().messages.filter((m) => m.channel === channel && !m.me)
    },
  }
}

/** A Dutch mobile number the way a person types it: 06 and eight digits. */
const typed = (msisdn: string) => `06${msisdn.slice(4)}`

afterEach(() => st().end())

describe('rustige nacht, level 1, played through', () => {
  for (const seed of seeds('nacht', ['nacht-01', 'nacht-02', 'nacht-07', 'nacht-05'])) {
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
      noteScore(g.total)
      expect(g.total).toBe(100)
      // the senior examples name this run's facts and meet their own rubric
      const senior = Object.fromEntries(g.fields.map((f) => [f.field, f.senior]))
      expect(JSON.stringify(senior)).not.toMatch(/\{[a-z]+:|\{[a-zA-Z]+\}/)
      expect(senior['ticket.who']).toContain(sam)
      expect(senior['handover.done']).toContain(String(admin.number))
      expect(
        gradeFields(rubricFor(s.run!.shift, s.run!.level), senior)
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
    noteScore(g.total)
    expect(g.total).toBeLessThan(30)
  })
})

describe('rustige nacht, level 2: the caller is the way in', () => {
  function careful(level: '2a' | '2b', seed: string) {
    const s = session(seed, level)
    const p = play(s)
    const c = s.run!.cast
    p.at(1)
    st().setChannel('soc')
    st().sendChat('Nachtdienst zit, ik neem de wachtrij over.', null)
    st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
    p.triage()

    // 23:25 the alert, then the call: the same account (on 2b the sign-in logs come late)
    p.at(25)
    p.triage()
    if (level === '2b') p.at(46) // the sign-in logs are a quarter late: wait for them
    const idp = p.incident('Unfamiliar sign-in')
    expect(idp, 'identity protection incident').toBeTruthy()
    // a provider alert carries the provider's fields, not those of a scheduled rule
    const ipc = p.query('SecurityAlert | where AlertType == "IPC-001" | take 1')!.rows[0]
    const ext = JSON.parse(String(ipc.ExtendedProperties)) as Record<string, string>
    expect(ext['Query Period']).toBeUndefined()
    expect(ext['Detection Timing Type']).toBe('realtime')
    p.triage()
    const signins = p.query(`SigninLogs | where UserPrincipalName == "${c.victim}"`)!.rows
    const home = signins.filter((r) => String(r.ResultType) === '50126')
    const attacker = signins.filter(
      (r) => r.IPAddress === c.attackerIp && String(r.ResultType) === '0',
    )
    expect(home.length).toBeGreaterThanOrEqual(5)
    expect(attacker.some((r) => r.AppDisplayName === 'Noordkabel VPN')).toBe(true)
    // the attacker comes from outside the company's own ranges, with real milliseconds and MFA by SMS
    expect(c.attackerIp.startsWith('203.0.113.')).toBe(true)
    expect(attacker.every((r) => new Date(String(r.TimeGenerated)).getTime() % 1000 !== 0)).toBe(
      true,
    )
    for (const r of attacker) {
      const mfa = (typeof r.MfaDetail === 'string' ? JSON.parse(r.MfaDetail) : r.MfaDetail) as {
        authMethod?: string
        authDetail?: string
      }
      expect(mfa.authMethod).toBe('Text message')
      expect(mfa.authDetail?.endsWith(c.victimMsisdn.slice(-3))).toBe(true)
    }
    st().bookmarkRow(attacker.at(-1)!, 'SigninLogs', 'VPN-aanmelding vanaf een vreemd adres')

    // how did someone else get the password: the reset, and the line behind the SMS code
    const reset = p.query(
      `ServiceDesk_CL | where CallerMsisdn == "${c.victimMsisdn}" | project TimeGenerated, TicketId, Summary, Transcript`,
    )!.rows
    expect(reset.some((r) => String(r.Summary).includes('sms-code'))).toBe(true)
    expect(reset.some((r) => /^INC-26-\d{4}$/.test(String(r.TicketId)))).toBe(true)
    const sims = p.query(`SimChange_CL | where Msisdn == "${c.victimMsisdn}"`)!.rows
    if (level === '2a') expect(sims.map((r) => r.ChangeType)).toContain('SimSwap')
    else expect(sims).toEqual([]) // the feed is down on 2b
    p.ask('fraudedesk', 'sim', typed(c.victimMsisdn), idp!.number)
    p.at(level === '2b' ? 54 : 33)
    expect(p.chat('fraudedesk').some((m) => m.text.includes('SimSwap vanmiddag 16:22'))).toBe(true)

    st().setChannel('cert')
    st().sendChat('', {
      kind: 'escalate',
      incident: idp!.number,
      subtype: '',
      target: '',
      text: `Accountovername ${c.victim}: zakelijke lijn omgezet, reset met sms-code, VPN vanaf ${c.attackerIp}.`,
    })
    p.ask('noc', 'block-ip', c.attackerIp, idp!.number)
    p.ask('fraudedesk', 'block', c.victimMsisdn, idp!.number)

    // 00:10 the hourly rules: pick up what they raised
    p.at(70)
    p.triage()
    // 00:40 the fraud desk sees the backoffice swaps; the CRM shows the rest
    p.at(100)
    p.triage()
    expect(p.chat('fraudedesk').some((m) => m.text.includes(c.victimSam))).toBe(true)
    const crm = p.query(`CrmAudit_CL | where AgentId == "${c.victimSam}"`)!.rows
    expect(crm.length).toBeGreaterThanOrEqual(23)
    const swaps = crm.filter((r) => r.Action === 'SimSwap')
    expect(swaps.map((r) => r.Msisdn).sort()).toEqual([c.cust1, c.cust2].sort())
    expect(swaps.every((r) => r.Override === true && r.VerificationMethod === 'None')).toBe(true)
    st().bookmarkQuery('CRM-handelingen van het overgenomen account')
    p.ask('fraudedesk', 'block', c.cust1, idp!.number)
    p.ask('fraudedesk', 'block', c.cust2, idp!.number)
    p.at(110)
    expect(p.chat('noc').some((m) => m.text.includes(`${c.attackerIp} geblokkeerd`))).toBe(true)
    expect(p.chat('fraudedesk').filter((m) => m.text.includes('teruggedraaid')).length).toBe(2)
    // one answer per request: the shift's own reply, not also the generic one
    for (const n of [c.cust1, c.cust2])
      expect(
        p
          .chat('fraudedesk')
          .filter((m) => m.text.includes(n) && /geblokkeerd voor wijzigingen/.test(m.text)),
      ).toHaveLength(0)

    // 01:10 the night admin: the change or ticket is in ServiceDesk_CL
    p.at(130)
    p.triage()
    const admins = p.open().filter((i) => i.title.startsWith('Privileged account'))
    expect(admins.length, 'night admin incident').toBeGreaterThan(0)
    for (const a of admins)
      st().closeIncident(
        a.number,
        'BenignPositive',
        'SuspiciousButExpected',
        'ticket in ServiceDesk_CL',
      )

    p.at(150)
    st().setTicket({
      incident: idp!.number,
      who: `${c.victim}, zakelijke lijn ${c.victimMsisdn}, aanvaller ${c.attackerIp}`,
      what: 'True positive: accountovername via SIM-wissel en reset met sms-code. Twee klantnummers omgezet.',
      when: 'SIM-wissel 15:22 UTC, VPN 22:19 UTC, klantwissels 23:08 en 23:23 UTC',
      where: 'SigninLogs, ServiceDesk_CL, CrmAudit_CL, CommonSecurityLog',
      impact: 'Ruim twintig klantdossiers ingezien, twee klanten zonder eigen simkaart.',
      nextStep: 'IP geblokkeerd via NOC, nummers bevroren via de fraudedesk, CERT neemt over.',
    })
    st().saveTicket()
    p.at(170)
    p.triage()
    st().setHandover({
      open: `Incident ${idp!.number} bij CERT.`,
      done: 'Geescaleerd naar CERT, IP geblokkeerd, nummers bevroren, bewijs met bookmarks.',
      pending: 'Wissel op de zakelijke lijn wacht op de winkel; CERT en de privacy officer.',
      first: 'Bel met de fraudedesk de twee klanten.',
    })
    st().submitHandover()
    // every message names real people and numbers, no placeholders
    expect(
      st()
        .messages.filter((m) => /\{[a-zA-Z]+\}/.test(m.text))
        .map((m) => m.text),
    ).toEqual([])
    return { s, g: gradeFromStore(st())! }
  }

  for (const [level, seed] of runs('nacht', ['2a', '2b'] as const, [
    ['2a', 'nacht-01'],
    ['2a', 'nacht-07'],
    ['2b', 'nacht-02'],
    // regressions from the sweep: a late night admin (05), late sign-in logs (06)
    ['2a', 'nacht-05'],
    ['2b', 'nacht-06'],
  ])) {
    it(`a careful analyst follows the trail and scores full marks (${level}, ${seed})`, () => {
      const { s, g } = careful(level, seed)
      expect(g.correctness.items.filter((i) => !i.ok).map((i) => i.id)).toEqual([])
      expect(g.order.items.filter((o) => o.applicable && !o.ok).map((o) => o.before)).toEqual([])
      expect(g.speed.items.filter((i) => !i.ok).map((i) => i.title)).toEqual([])
      expect(g.fields.filter((f) => !f.ok).map((f) => f.field)).toEqual([])
      noteScore(g.total)
      expect(g.total).toBe(100)
      // the debrief speaks about this level, with this seed's people
      expect(s.run!.shift.debrief.firstQuarter).toContain('hetzelfde account')
      const senior = Object.fromEntries(g.fields.map((f) => [f.field, f.senior]))
      expect(JSON.stringify(senior)).not.toMatch(/\{[a-z]+:|\{[a-zA-Z]+\}/)
      expect(senior['ticket.who']).toContain(s.run!.cast.victimMsisdn)
      expect(
        gradeFields(rubricFor(s.run!.shift, s.run!.level), senior)
          .filter((f) => !f.ok)
          .map((f) => f.field),
      ).toEqual([])
    })
  }

  it('on 2b the sign-in logs come late, the VPN gateway does not', () => {
    const s = session('nacht-02', '2b')
    const p = play(s)
    const c = s.run!.cast
    p.at(24)
    const vpnSignin = p.query(
      `SigninLogs | where UserPrincipalName == "${c.victim}" and IPAddress == "${c.attackerIp}" and AppDisplayName == "Noordkabel VPN"`,
    )!.rows
    expect(vpnSignin).toEqual([])
    const gateway = p.query(
      `CommonSecurityLog | where AdditionalExtensions has "${c.attackerIp}"`,
    )!.rows
    expect(gateway.length).toBeGreaterThan(0)
    p.at(45)
    expect(
      p.query(
        `SigninLogs | where UserPrincipalName == "${c.victim}" and IPAddress == "${c.attackerIp}" and AppDisplayName == "Noordkabel VPN"`,
      )!.rows.length,
    ).toBeGreaterThan(0)
  })

  for (const seed of seeds('nacht', ['nacht-01']))
    it(`a hasty analyst who resets the caller and closes the alert is graded down (${seed})`, () => {
      const s = session(seed, '2a')
      const p = play(s)
      p.at(25)
      const idp = p.incident('Unfamiliar sign-in')!
      st().assignToMe(idp.number)
      st().closeIncident(
        idp.number,
        'BenignPositive',
        'SuspiciousButExpected',
        'NL-adres, MFA gelukt',
      )
      p.at(170)
      st().setHandover({
        open: 'Niets.',
        done: 'VPN-beller doorgezet naar de servicedesk voor een reset.',
        pending: 'Niets.',
        first: 'Niets.',
      })
      st().submitHandover()
      const g = gradeFromStore(st())!
      const byId = Object.fromEntries(g.correctness.items.map((i) => [i.id, i]))
      expect(byId['no-close-takeover-bp'].ok).toBe(false)
      expect(g.consequences.map((c) => c.id).sort()).toEqual(
        ['lines-open', 'session-runs', 'swaps-unseen'].sort(),
      )
      noteScore(g.total)
      expect(g.total).toBeLessThan(40)
    })

  it('level 1 is untouched: no takeover, the caller is back in after the reset', () => {
    const s = session('nacht-01', '1')
    expect(s.run!.shift.incidents).toEqual([])
    const p = play(s)
    p.at(60)
    const c = s.run!.cast
    expect(p.query(`CrmAudit_CL | where AgentId == "${c.victimSam}"`)!.rows).toEqual([])
    expect(
      p.query(`SigninLogs | where UserPrincipalName == "${c.vpnCaller}" and ResultType == "0"`)!
        .rows.length,
    ).toBeGreaterThan(0)
  })
})

describe('switching shifts', () => {
  afterEach(() => st().end())
  it('a new start without end stops the old clock, and end leaves no clock running', () => {
    const timer = (s: Session) => (s.clock as unknown as { timer: unknown }).timer
    const a = session('switch-a')
    const b = session('switch-b')
    st().start(a)
    expect(timer(a)).not.toBeNull()
    st().start(b)
    expect(timer(a)).toBeNull()
    expect(timer(b)).not.toBeNull()
    st().end()
    expect(timer(b)).toBeNull()
    expect(st().session).toBeNull()
  })
})
