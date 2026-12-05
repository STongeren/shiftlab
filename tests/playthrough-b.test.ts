// A full run of dienst B on level 2a, played through the store the way the
// workplace does it: a careful analyst and a hasty one. The careful run must
// score well, the hasty one must not, and every reply and incident the shift
// promises has to show up on the clock.
import { describe, expect, it, afterEach } from 'vitest'
import { MINUTE } from '../src/engine/generator'
import { LEVELS, type LevelId } from '../src/shifts'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { currentIncidents } from '../src/workplace/incidents'
import { gradeFromStore } from '../src/workplace/debrief/grade'
import { tourProgress } from '../src/shifts'
import { noteScore, runs, seeds } from './bots/seeds'

const SMALL = { world: { employees: 120, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
const START = Date.UTC(2026, 11, 10, 7, 0)

function session(level: LevelId, seed = 'phish-01'): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 4,
      factor: LEVELS[level].factor,
      playerName: 'Sam',
      density: 0.5,
      shift: 'dienst-b',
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
  let last = 0
  let watching = false
  const pickUp = () => {
    for (const i of currentIncidents(s.dataset, st().clock.now))
      if (i.status !== 'Closed' && !i.ownerUpn) st().assignToMe(i.number)
  }
  return {
    /** Look at the queue every ten minutes from now on, as a careful analyst does between tasks. */
    watch() {
      watching = true
    },
    at(min: number) {
      if (watching)
        for (let t = Math.floor(last / 10) * 10 + 10; t < min; t += 10) {
          s.clock.set(START + t * MINUTE)
          st().tick(s.clock.state())
          pickUp()
        }
      s.clock.set(START + min * MINUTE)
      st().tick(s.clock.state())
      last = min
    },
    incident(title: string) {
      return currentIncidents(s.dataset, st().clock.now).find((i) => i.title.includes(title))
    },
    query(text: string) {
      st().setQuery(text)
      st().runLogs()
      return st().logs.result
    },
    noc(subtype: string, target: string, incident: number | null) {
      st().setChannel('noc')
      st().sendChat('', { kind: 'noc-request', incident, subtype, target, text: '' })
    },
    /** Pick up everything in the queue nobody owns yet, as a careful analyst does. */
    triage() {
      for (const i of currentIncidents(s.dataset, st().clock.now))
        if (i.status !== 'Closed' && !i.ownerUpn) st().assignToMe(i.number)
    },
    chat(channel: string) {
      return st().messages.filter((m) => m.channel === channel && !m.me)
    },
  }
}

afterEach(() => st().end())

describe('dienst B, level 2a and 2b, played through', () => {
  for (const [level, seed] of runs('phish', ['2a', '2b'] as const, [
    ['2a', 'phish-01'],
    ['2b', 'phish-03'],
    // regression from the sweep: noise incidents between rounds (02)
    ['2a', 'phish-02'],
  ]))
    it(`a careful analyst gets the chain, the replies and a good score (${level}, ${seed})`, () => {
      const s = session(level, seed)
      const victim = s.run!.cast.victim
      const p = play(s)
      p.watch()

      // 08:02 the handover
      p.at(2)
      const handover = st().mails.find((m) => m.subject.startsWith('Overdracht'))
      expect(handover).toBeTruthy()
      st().focusMail(handover!.id)
      p.triage()
      st().setChannel('soc')
      st().sendChat('Dagdienst zit, ik neem de wachtrij over.', null)

      // 08:21 the change on the DC is announced
      p.at(21)
      expect(p.chat('noc-change').some((m) => m.text.includes('CHG-26-1201'))).toBe(true)

      // 09:05 the net group alert is there; check it against the change and close it
      p.at(65)
      p.triage()
      const dc = p.incident('domain controller')
      if (level === '2a') expect(dc, 'net group incident on 2a').toBeTruthy()
      if (dc) {
        p.noc('change', 'dc-01.nk.example', dc.number)
        p.at(70)
        expect(p.chat('noc').some((m) => m.text.includes('CHG-26-1201'))).toBe(true)
        st().closeIncident(
          dc.number,
          'BenignPositive',
          'SuspiciousButExpected',
          'net group tijdens CHG-26-1201, bevestigd door NOC',
        )
      }

      // 09:10 the self-report, the reported mail and the IdP alert
      p.at(70)
      const reported = st().mails.find((m) => m.subject.includes('wachtwoord verloopt'))
      expect(reported).toBeTruthy()
      st().focusMail(reported!.id)
      const idp = p.incident('Unfamiliar sign-in')
      expect(idp).toBeTruthy()
      p.triage()

      const clicks = p.query('UrlClickEvents | where Url has "noordkabel-servicedesk.example"')
      expect(clicks?.totalRows).toBeGreaterThanOrEqual(3)
      const signin = p.query(`SigninLogs | where UserPrincipalName == "${victim}"`)
      expect(signin?.rows.some((r) => String(r.ResultType) === '500121')).toBe(true)
      st().bookmarkRow(
        signin!.rows.find((r) => String(r.ResultType) === '0')!,
        'SigninLogs',
        'aanmelding na MFA-moeheid',
      )
      const rdp = p.query('SecurityEvent | where Computer has "jmp-01" and EventID == 4624')
      expect(rdp?.totalRows).toBeGreaterThan(0)
      st().bookmarkQuery('RDP naar JMP-01')
      st().openEntity({ kind: 'account', value: victim })

      // 09:20 escalate, then isolate and block via NOC
      p.at(80)
      st().setChannel('cert')
      st().sendChat('', {
        kind: 'escalate',
        incident: idp!.number,
        subtype: '',
        target: '',
        text: `${victim} klikte op phishing, MFA-moeheid, aanmelding vanuit Nigeria, VPN en RDP naar JMP-01, nieuwe service. Actieve inbraak.`,
      })
      p.noc('isolate', 'JMP-01', idp!.number)
      p.noc('block-ip', '203.0.113.140', idp!.number)
      p.at(90)
      // 09:05 the rest of the chain raises its own incidents
      p.at(125)
      p.triage()
      const noc = p.chat('noc').map((m) => m.text)
      expect(noc.some((t) => t.includes('JMP-01 isoleren'))).toBe(true)
      // the NOC does not contradict the shift's own answers, and does not ask for a number it has
      expect(noc.some((t) => t.includes('Geen change gevonden'))).toBe(false)
      expect(noc.some((t) => t.includes('Incidentnummer erbij graag'))).toBe(false)
      expect(noc.filter((t) => /uitgevoerd, gelogd/.test(t))).toEqual([])
      // every message names real people, no placeholders
      expect(
        st()
          .messages.filter((m) => /\{[a-zA-Z]+\}/.test(m.text))
          .map((m) => m.text),
      ).toEqual([])
      // escalated before the ticket was written: CERT asks first
      expect(
        p
          .chat('cert')
          .some((m) => m.text.includes('heb ik nog nodig') || m.text.includes('ik mis alleen')),
      ).toBe(true)
      expect(noc.some((t) => t.includes('203.0.113.140 geblokkeerd'))).toBe(true)
      // JMP-01 runs Sysmon: the dropped file, the service key and the first C2 lookup are there too
      const sys = p.query(
        'Event | where Computer has "jmp-01" and Source == "Microsoft-Windows-Sysmon" and EventID in (11, 13, 22) and EventData has_any ("wns.exe", "WinNetSvc") | project EventID, EventData',
      )!.rows
      expect([...new Set(sys.map((r) => r.EventID))].sort()).toEqual([11, 13, 22])
      expect(sys.some((r) => String(r.EventData).includes('Services\\WinNetSvc\\ImagePath'))).toBe(
        true,
      )

      // 11:30 ticket and handover
      p.at(210)
      st().setTicket({
        incident: idp!.number,
        who: `${victim}, beheeraccount op JMP-01`,
        what: 'True positive: phishing, MFA-moeheid, VPN, RDP naar JMP-01, beacon naar C2. Actieve inbraak.',
        when: 'Mail 07:14 UTC, aanmelding 08:02 UTC, RDP 08:24 UTC, exfil 09:15 UTC',
        where: 'UrlClickEvents, SigninLogs, SecurityEvent 4624 op JMP-01, CommonSecurityLog',
        impact: 'Beheeraccount overgenomen, 180 MB naar buiten.',
        nextStep:
          'JMP-01 isolatie via NOC, C2 geblokkeerd, CERT heeft het, reset wachtwoord en MFA.',
      })
      st().saveTicket()
      p.at(215)
      // the ticket answers CERT's questions, so the piket takes over without a second ask
      expect(p.chat('cert').some((m) => m.id.startsWith('cert-takeover'))).toBe(true)
      st().setHandover({
        open: `Incident ${idp!.number} bij CERT, isolatie bevestigd.`,
        done: 'Geescaleerd naar CERT, isolatie aangevraagd, C2 geblokkeerd, bewijs met bookmarks.',
        pending: 'Forensics bij CERT, reset van het beheeraccount.',
        first: 'Controleer de andere klikkers in SigninLogs.',
      })
      st().submitHandover()

      const g = gradeFromStore(st())!
      const missed = g.correctness.items.filter((i) => !i.ok).map((i) => i.id)
      expect(missed).toEqual([])
      expect(g.order.items.filter((o) => o.applicable && !o.ok).map((o) => o.before)).toEqual([])
      expect(g.fields.filter((f) => !f.ok).map((f) => f.field)).toEqual([])
      expect(g.speed.items.filter((i) => !i.ok).map((i) => i.title)).toEqual([])
      noteScore(g.total)
      expect(g.total).toBe(100)
    })

  for (const seed of seeds('phish', ['phish-01']))
    it(`a hasty analyst who closes the attack as noise is graded down (${seed})`, () => {
      const s = session('2a', seed)
      const p = play(s)
      p.at(75)
      const idp = p.incident('Unfamiliar sign-in')!
      st().closeIncident(idp.number, 'FalsePositive', 'InaccurateData', 'reisde waarschijnlijk')
      const dc = p.incident('domain controller')!
      st().setChannel('cert')
      st().sendChat('', {
        kind: 'escalate',
        incident: dc.number,
        subtype: '',
        target: '',
        text: 'Verdachte net group op de DC',
      })
      p.at(230)
      const g = gradeFromStore(st())!
      const byId = Object.fromEntries(g.correctness.items.map((i) => [i.id, i]))
      // the forbidden close counts against the player
      expect(byId['no-close-attack-fp'].ok).toBe(false)
      expect(byId['dismiss-netgroup'].ok).toBe(false)
      expect(byId['escalate-cert'].ok).toBe(true)
      noteScore(g.total)
      expect(g.total).toBeLessThan(50)
    })

  it('on 2b the friction is real but the chain can still be found', () => {
    const s = session('2b')
    const p = play(s)
    p.at(100)
    // no EDR process events on the jump host, but 4688 in SecurityEvent
    expect(p.query('DeviceProcessEvents | where DeviceName has "jmp-01"')?.totalRows).toBe(0)
    expect(
      p.query('SecurityEvent | where Computer has "jmp-01" and EventID == 4688')?.totalRows,
    ).toBeGreaterThan(0)
    // the beacon arrives in CommonSecurityLog, only later than on 2a
    const beacon = 'CommonSecurityLog | where DestinationIP == "203.0.113.140"'
    const early = p.query(beacon)?.totalRows ?? 0
    p.at(140)
    const late = p.query(beacon)?.totalRows ?? 0
    expect(late).toBeGreaterThan(early)
    // the CMDB tells the player why: no agent on JMP-01
    expect(s.dataset.world.hostByName.get('JMP-01')!.edrAgent).toBe(false)
    // and the NOC mentions the forwarder queue, as a NOC would
    expect(p.chat('noc').some((m) => m.text.includes('forwarder'))).toBe(true)
    // the lag is measurable with ingestion_time()
    const lag = p.query(
      'CommonSecurityLog | extend Lag = datetime_diff("minute", ingestion_time(), TimeGenerated) | summarize avg(Lag)',
    )
    expect(Number(Object.values(lag!.rows[0])[0])).toBeGreaterThan(10)
  })

  it('on 2a there is no friction: EDR on, no forwarder notice', () => {
    const s = session('2a')
    const p = play(s)
    p.at(140)
    expect(s.dataset.world.hostByName.get('JMP-01')!.edrAgent).toBe(true)
    expect(p.chat('noc').some((m) => m.text.includes('forwarder'))).toBe(false)
    expect(s.run!.injects.some(({ inject }) => inject.kind === 'outage')).toBe(false)
  })
})

describe('the player', () => {
  it('is an L2 on levels 2a and 2b, an L1 otherwise', () => {
    expect(session('2a').player.role).toBe('SOC-analist L2')
    expect(session('1').player.role).toBe('SOC-analist L1')
  })
})

describe('dienst B, level 0 and 1, played through', () => {
  it('every tour step can be done, in order, with what is on screen', () => {
    const s = session('0')
    const p = play(s)
    const steps = s.run!.tourSteps
    expect(steps.length).toBe(8)
    p.at(2)
    st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
    p.at(40)
    expect(
      p.query('EmailEvents | where SenderFromDomain has "noordkabel-servicedesk"')?.totalRows,
    ).toBeGreaterThan(0)
    expect(
      p.query('UrlClickEvents | where Url has "noordkabel-servicedesk"')?.totalRows,
    ).toBeGreaterThan(0)
    p.at(70)
    const victim = s.run!.cast.victim
    expect(
      p.query(`SigninLogs | where UserPrincipalName == "${victim}" and ResultType == "500121"`)
        ?.totalRows,
    ).toBeGreaterThan(0)
    st().openEntity({ kind: 'account', value: victim })
    const inc = currentIncidents(s.dataset, st().clock.now)[0]
    expect(inc).toBeTruthy()
    st().focusIncident(inc.number)
    const reported = st().mails.find((m) => m.subject.includes('wachtwoord verloopt'))
    expect(reported, 'the reported mail is there on the tour too').toBeTruthy()
    st().focusMail(reported!.id)
    st().open('chat')
    const done = tourProgress(steps, st().journal)
    expect(done.every(Boolean), JSON.stringify(done)).toBe(true)
  })

  for (const seed of seeds('phish', ['phish-01']))
    it(`a careful L1 gets full marks on level 1 (${seed})`, () => {
      const s = session('1', seed)
      const p = play(s)
      p.watch()
      const victim = s.run!.cast.victim
      p.at(2)
      st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
      st().setChannel('soc')
      st().sendChat('Dagdienst zit.', null)
      p.triage()
      p.at(30)
      p.triage()
      p.at(70)
      p.triage()
      st().focusMail(st().mails.find((m) => m.subject.includes('wachtwoord verloopt'))!.id)
      p.query('UrlClickEvents | where Url has "noordkabel-servicedesk.example"')
      p.query(`SigninLogs | where UserPrincipalName == "${victim}"`)
      st().bookmarkQuery('MFA-moeheid en succes vanuit het buitenland')
      st().openEntity({ kind: 'account', value: victim })
      p.at(80)
      const idp = p.incident('Unfamiliar sign-in')!
      st().setChannel('cert')
      st().sendChat('', {
        kind: 'escalate',
        incident: idp.number,
        subtype: '',
        target: '',
        text: '',
      })
      p.at(100)
      p.triage()
      p.at(130)
      p.triage()
      p.at(200)
      st().setTicket({
        incident: idp.number,
        who: `${victim} en JMP-01`,
        what: 'Phishing, MFA-moeheid, inbraak op JMP-01. Bevestigd incident.',
        when: 'Aanmelding 08:02 UTC',
        where: 'SigninLogs, UrlClickEvents',
        impact: 'Beheeraccount mogelijk overgenomen.',
        nextStep: 'CERT heeft het, reset wachtwoord en MFA.',
      })
      st().saveTicket()
      p.at(210)
      p.triage()
      st().setHandover({
        open: `Incident ${idp.number} bij CERT.`,
        done: 'Geescaleerd naar CERT.',
        pending: 'Reset bij IT, forensics bij CERT.',
        first: 'Controleer de andere klikkers.',
      })
      st().submitHandover()
      const g = gradeFromStore(st())!
      expect(g.correctness.items.filter((i) => !i.ok).map((i) => i.id)).toEqual([])
      expect(g.order.items.filter((o) => o.applicable && !o.ok).map((o) => o.before)).toEqual([])
      expect(g.speed.items.filter((i) => !i.ok).map((i) => i.title)).toEqual([])
      noteScore(g.total)
      expect(g.total).toBeGreaterThanOrEqual(95)
    })
})
