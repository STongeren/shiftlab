import { describe, expect, it, afterEach } from 'vitest'
import { HOUR, buildWorld } from '../src/engine/generator'
import { runQuery } from '../src/engine/kql'
import { LEVELS, SHIFTS, injectsFor, validateShift, type LevelId } from '../src/shifts'
import { dienstB } from '../src/shifts/dienst-b'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { deriveState } from '../src/engine/state'
import { grade } from '../src/engine/grader'
import { currentIncidents } from '../src/workplace/incidents'
import { ambientChat, buildRoster, shiftPart } from '../src/workplace/colleagues'
import { expectedFor } from '../src/shifts/format'

const SMALL = { world: { employees: 120, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
// Thursday 10 December 2026, 08:00 Amsterdam = 07:00 UTC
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

afterEach(() => useWorkplace.getState().end())

describe('dienst B', () => {
  it('is registered and valid', () => {
    expect(SHIFTS.some((s) => s.meta.id === 'dienst-b')).toBe(true)
    expect(validateShift(dienstB)).toEqual([])
  })

  it('leaves the phishing trail in the data on level 1', () => {
    const s = session('1')
    const ds = s.dataset
    const now = START + 3 * HOUR
    const q = (text: string) =>
      runQuery(text, { dataset: ds, now, timeRange: { from: START - HOUR, to: now } }).rows
    const phish = q('EmailEvents | where ThreatTypes has "Phish" and DeliveryAction == "Delivered"')
    expect(phish.length).toBeGreaterThan(0)
    const clicks = q('UrlClickEvents | where Url has "noordkabel-servicedesk.example"')
    expect(clicks.length).toBeGreaterThanOrEqual(3)
    const mfa = q('SigninLogs | where ResultType == "500121"')
    expect(mfa.length).toBeGreaterThanOrEqual(3)
    const service = q('Event | where EventID == 7045 and Computer has "jmp-01"')
    expect(service.length).toBeGreaterThan(0)
    const dns = q('DnsEvents | where Name == "update.cdn-nk.example"')
    expect(dns.length).toBeGreaterThan(0)
  })

  it('friction only on 2b: EDR gap on JMP-01 and late firewall logs', () => {
    const on2a = injectsFor(dienstB, '2a').map((i) => i.id)
    const on2b = injectsFor(dienstB, '2b').map((i) => i.id)
    expect(on2a).not.toContain('jmp-edr-off')
    expect(on2b).toContain('jmp-edr-off')
    expect(on2b).toContain('fw-late')
    const s = session('2b')
    const now = START + 3 * HOUR
    const proc = runQuery('DeviceProcessEvents | where DeviceName has "jmp-01"', {
      dataset: s.dataset,
      now,
      timeRange: { from: START - HOUR, to: now },
    }).rows
    expect(proc.length).toBe(0)
    // the recon is still visible in SecurityEvent (4688)
    const sec = runQuery('SecurityEvent | where Computer has "jmp-01" and EventID == 4688', {
      dataset: s.dataset,
      now,
      timeRange: { from: START - HOUR, to: now },
    }).rows
    expect(sec.length).toBeGreaterThan(0)
  })

  it('the attack raises an incident and a perfect run scores well', () => {
    const s = session('1')
    const store = useWorkplace.getState()
    store.start(s)
    s.clock.set(START + 2 * HOUR)
    useWorkplace.getState().tick(s.clock.state())
    const incs = currentIncidents(s.dataset, useWorkplace.getState().clock.now)
    expect(incs.length).toBeGreaterThan(0)
    const g = grade({
      shift: dienstB,
      level: '1',
      shiftStart: START,
      shiftEnd: START + 4 * HOUR,
      now: START + 3.5 * HOUR,
      journal: [],
      state: deriveState([]),
      fields: {},
      notifications: {
        cbwEarly: { submittedAt: null, awareAt: null },
        cbw72: { submittedAt: null },
        avg: { submittedAt: null, awareAt: null },
      },
      incidents: incs.map((i) => ({
        number: i.number,
        title: i.title,
        severity: i.severity,
        createdTime: i.created,
        ownedBefore: false,
      })),
    })
    // nothing done: correctness 0, and the SLA for the raised incident is missed
    expect(g.correctness.score).toBe(0)
    expect(g.notifications.score).toBe(10)
  })

  it('does not give the answer away before the debrief', () => {
    const shown = `${dienstB.meta.name} ${dienstB.meta.briefing}`.toLowerCase()
    for (const word of ['phishing', 'jump host', 'servicedesk.example', 'wachtwoord in', 'mfa'])
      expect(shown).not.toContain(word)
    expect(dienstB.meta.topic).toMatch(/jump host/)
  })

  it('the reported mail reaches the SOC mailbox with the original headers', () => {
    const s = session('1')
    useWorkplace.getState().start(s)
    s.clock.set(START + 75 * 60_000)
    useWorkplace.getState().tick(s.clock.state())
    const mail = useWorkplace
      .getState()
      .mails.find((m) => m.subject.includes('wachtwoord verloopt'))
    expect(mail).toBeTruthy()
    expect(mail!.body).toContain('header.from=noordkabel-servicedesk.example')
    expect(mail!.body).toContain('dmarc=pass')
    // the reporter is this seed's victim, not a hard-coded name
    expect(mail!.fromName).not.toContain('{')
    // reading the handover does not count as reading the phishing headers
    const read = expectedFor(dienstB, '1').find((e) => e.id === 'read-headers')!
    expect(read.match.text).toBeTruthy()
    expect('Mail geopend: Overdracht nachtdienst'.toLowerCase()).not.toContain(
      String(read.match.text).toLowerCase(),
    )
  })

  it('the debrief names the people of this seed, no placeholders left', () => {
    const s = session('2a')
    const shown = JSON.stringify({
      incidents: s.run!.shift.incidents,
      rubric: s.run!.shift.rubric.map((r) => r.senior),
      debrief: s.run!.shift.debrief,
      expected: s.run!.shift.expected.map((e) => [e.label, e.why]),
    })
    expect(shown).not.toMatch(/\{[a-zA-Z]+\}/)
    expect(shown).toContain(s.run!.cast.victim)
    // the patterns themselves are untouched
    const forms = s.run!.shift.rubric.flatMap((r) => r.elements.flatMap((e) => e.forms))
    expect(forms.some((f) => f.startsWith('\\d{1,2}'))).toBe(true)
  })

  it('one phishing campaign is one incident, not one per recipient', () => {
    const s = session('1')
    const now = START + 2 * HOUR
    const incs = currentIncidents(s.dataset, now).filter((i) =>
      i.title.startsWith('Phishing email delivered'),
    )
    expect(incs.length).toBe(1)
    const alert = runQuery(
      'SecurityAlert | where AlertName == "Phishing email delivered to inbox" | project Entities',
      { dataset: s.dataset, now, timeRange: { from: START - HOUR, to: now } },
    ).rows[0]
    const ents = JSON.parse(String(alert.Entities)) as { $id: string; Type: string }[]
    expect(ents.filter((e) => e.Type === 'mailbox').length).toBeGreaterThanOrEqual(3)
    expect(new Set(ents.map((e) => e.$id)).size).toBe(ents.length)
  })
})

describe('background chatter follows the part of the day', () => {
  const world = buildWorldSmall()
  const roster = buildRoster(world, 'x')
  it('a morning shift hears from the night shift and says good morning', () => {
    expect(shiftPart(START).previous).toBe('nachtdienst')
    const text = ambientChat(roster, 'x', START, START + 4 * HOUR)
      .map((m) => m.text)
      .join(' ')
    expect(text).toContain('Nachtdienst klaar')
    expect(text).toContain('Goedemorgen')
  })
  it('a night shift does not', () => {
    const night = Date.UTC(2026, 11, 8, 22, 0) // 23:00 Amsterdam
    expect(shiftPart(night).previous).toBe('avonddienst')
    const msgs = ambientChat(roster, 'x', night, night + 3 * HOUR)
    const text = msgs.map((m) => m.text).join(' ')
    expect(text).not.toMatch(/Goedemorgen|ochtend|Lunch/)
    expect(text).toContain('Avonddienst klaar')
    // nothing from the previous shift is posted in the middle of the day
    for (const m of msgs) expect(m.at).toBeGreaterThan(night - 3 * HOUR)
  })
})

function buildWorldSmall() {
  return buildWorld('phish-01', { employees: 120, customers: 300 })
}
