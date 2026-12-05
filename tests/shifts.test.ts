import { describe, expect, it, afterEach } from 'vitest'
import { HOUR, MINUTE, Rng, buildWorld } from '../src/engine/generator'
import { runQuery } from '../src/engine/kql'
import {
  LEVELS,
  SHIFTS,
  ShiftRun,
  defaultStart,
  injectsFor,
  matchesAction,
  rubricFor,
  tourProgress,
  validateShift,
  type Shift,
} from '../src/shifts'
import { rustigeNacht } from '../src/shifts/rustige-nacht'
import { gradeFields } from '../src/engine/grader'
import { withRunFacts } from '../src/workplace/debrief/grade'
import { currentIncidents, focusedOpen, parseEntities } from '../src/workplace/incidents'
import { backlog } from '../src/workplace/mailbox'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'

// A small world and a short history keep these tests under a few seconds.
const SMALL = { world: { employees: 80, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
// Tuesday 8 December 2026, 23:00 Amsterdam = 22:00 UTC
const START = Date.UTC(2026, 11, 8, 22, 0)

function session(level: '0' | '1', seed = 'nacht-01'): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 8,
      factor: LEVELS[level].factor,
      playerName: 'Sam Testing',
      density: 0.4,
      shift: 'rustige-nacht',
      level,
    },
    SMALL,
  )
  while (s.loadStep(10_000) < 1) {
    /* generate */
  }
  return s
}

afterEach(() => {
  useWorkplace.getState().end()
})

describe('shift format', () => {
  it('every registered shift validates', () => {
    for (const s of SHIFTS) expect(validateShift(s), s.meta.id).toEqual([])
  })

  it('validation names the problems', () => {
    const bad: Shift = {
      ...rustigeNacht,
      meta: { ...rustigeNacht.meta, id: 'Fout Id', levels: ['0', '3'] },
      injects: [...rustigeNacht.injects, { ...rustigeNacht.injects[0], id: 'cert-piket' }],
      order: [{ before: 'nope', after: 'handover', why: '' }],
    }
    const problems = validateShift(bad)
    expect(problems.some((p) => p.includes('meta.id'))).toBe(true)
    expect(problems.some((p) => p.includes('gereserveerd'))).toBe(true)
    expect(problems.some((p) => p.includes('twee keer'))).toBe(true)
    expect(problems.some((p) => p.includes('nope'))).toBe(true)
  })

  it('levels switch the clock, the incidents and the tour', () => {
    expect(LEVELS['0'].factor).toBe(2)
    expect(LEVELS['1'].factor).toBe(4)
    expect(LEVELS['2a'].factor).toBe(6)
    expect(LEVELS['2b'].friction).toBe(true)
    expect(LEVELS['3'].reserved).toBe(true)
    const r0 = new ShiftRun(rustigeNacht, '0', START)
    const r1 = new ShiftRun(rustigeNacht, '1', START)
    expect(r0.tourSteps.length).toBe(12)
    expect(r1.tourSteps.length).toBe(0)
    // the quiet night has the same injects on both levels; the reply is not timed
    expect(r0.timed.map((i) => i.inject.id)).toEqual(r1.timed.map((i) => i.inject.id))
    expect(r1.timed.some((i) => i.inject.kind === 'reply')).toBe(false)
    expect(r1.replyFor('noc', 'change', 'CHG-26-1190')?.id).toBe('reply-noc-change')
    expect(r1.replyFor('fraud', 'sim', '31612345678')).toBeNull()
  })

  it('friction injects only apply on friction levels', () => {
    const withFriction: Shift = {
      ...rustigeNacht,
      meta: { ...rustigeNacht.meta, levels: ['1', '2b'] },
      injects: [
        ...rustigeNacht.injects,
        {
          id: 'fw-late',
          kind: 'timing',
          atMin: -60,
          table: 'CommonSecurityLog',
          delayMeanMin: 20,
          reason: 'forwarder',
        },
        {
          id: 'edr-off',
          kind: 'outage',
          atMin: 0,
          table: 'DeviceProcessEvents',
          fromMin: -120,
          toMin: 180,
          where: { DeviceName: 'jmp-01.nk.example' },
          reason: 'EDR-agent uit',
        },
      ],
    }
    expect(injectsFor(withFriction, '1').map((i) => i.id)).not.toContain('fw-late')
    expect(injectsFor(withFriction, '2b').map((i) => i.id)).toContain('fw-late')
    expect(injectsFor(withFriction, '2b').map((i) => i.id)).toContain('edr-off')
  })

  it('injects resolve to absolute simulation time, in order', () => {
    const run = new ShiftRun(rustigeNacht, '1', START)
    const call = run.injects.find((i) => i.inject.id === 'vpn-call')!
    expect(call.at).toBe(START + 27 * MINUTE)
    const ats = run.timed.map((i) => i.at)
    expect([...ats].sort((a, b) => a - b)).toEqual(ats)
  })

  it('picks the next Tuesday 23:00 Amsterdam as the default start', () => {
    const monday = Date.UTC(2026, 11, 7, 12, 0) // Monday 7 December, 13:00 Amsterdam
    expect(defaultStart(rustigeNacht.meta, monday)).toBe(START)
    const tuesdayLate = Date.UTC(2026, 11, 8, 22, 30) // Tuesday 23:30 Amsterdam, already past
    expect(defaultStart(rustigeNacht.meta, tuesdayLate)).toBe(START + 7 * 24 * HOUR)
  })

  it('matches journal entries by kind, detail and text', () => {
    const a = {
      kind: 'mail.open',
      label: 'Mail geopend: Overdracht nachtdienst',
      detail: { id: 'm1' },
    }
    expect(matchesAction(a, { kind: 'mail.open', text: 'overdracht' })).toBe(true)
    expect(matchesAction(a, { kind: 'mail.open', text: 'phishing' })).toBe(false)
    expect(matchesAction(a, { kind: 'mail.send' })).toBe(false)
    const b = { kind: 'chat.message', label: 'Bericht in #soc', detail: { channel: 'soc' } }
    expect(matchesAction(b, { kind: 'chat.message', detail: { channel: 'soc' } })).toBe(true)
    expect(matchesAction(b, { kind: 'chat.message', detail: { channel: 'noc' } })).toBe(false)
    const done = tourProgress(rustigeNacht.tour!.steps, [a, b])
    expect(done.filter(Boolean).length).toBe(2)
  })
})

describe('Rustige nacht in the workplace', () => {
  it('loads on level 0 with the tour and no incident timeline', () => {
    const s = session('0')
    expect(s.run?.level).toBe('0')
    expect(s.options.shiftHours).toBe(3)
    expect(s.dataset.shiftEnd - s.dataset.shiftStart).toBe(3 * HOUR)
    expect(s.run?.tourSteps.length).toBe(12)
    expect(s.run?.shift.incidents).toEqual([])
  })

  it('delivers mail, chat and the phone call on the clock', () => {
    const s = session('1')
    const store = useWorkplace.getState()
    store.start(s)
    expect(useWorkplace.getState().pendingInjects.length).toBe(8)
    const at = (min: number) => {
      s.clock.set(START + min * MINUTE)
      useWorkplace.getState().tick(s.clock.state())
    }
    at(3)
    expect(useWorkplace.getState().messages.some((m) => m.id === 'inj-cert-piket')).toBe(false)
    at(5)
    const st1 = useWorkplace.getState()
    expect(st1.messages.some((m) => m.id === 'inj-cert-piket' && m.channel === 'cert')).toBe(true)
    expect(st1.unread.cert).toBe(1)
    at(28)
    const phone = useWorkplace.getState().messages.find((m) => m.id === 'inj-vpn-call')!
    expect(phone.channel).toBe('servicedesk')
    expect(phone.from).toBe(s.roster.servicedesk[0].name)
    expect(phone.text).toContain(s.run!.cast.vpnCallerName)
    expect(phone.text).toContain('wachtwoord')
    at(42)
    const mail = useWorkplace.getState().mails.find((m) => m.subject.startsWith('CHG-26-1190'))!
    expect(mail).toBeTruthy()
    expect(mail.fromName).toBe(s.roster.change.name)
    expect(mail.headers).toContain('Authentication-Results')
    expect(mail.at).toBe(START + 41 * MINUTE)
    at(170)
    expect(useWorkplace.getState().pendingInjects.length).toBe(0)
  })

  it('answers a NOC change request with the shift reply', () => {
    const s = session('1')
    const store = useWorkplace.getState()
    store.start(s)
    s.clock.set(START + 50 * MINUTE)
    useWorkplace.getState().setChannel('noc')
    useWorkplace.getState().sendChat('', {
      kind: 'noc-request',
      incident: null,
      subtype: 'change',
      target: 'CHG-26-1190',
      text: '',
    })
    const pending = useWorkplace.getState().pendingChat
    const reply = pending.find((p) => p.message.text.includes('CHG-26-1190, de proxy-herstart'))
    expect(reply).toBeTruthy()
    expect(reply!.due).toBe(START + 56 * MINUTE)
  })

  it('journals window opens quietly, for the tour', () => {
    const s = session('0')
    useWorkplace.getState().start(s)
    useWorkplace.getState().open('clock')
    const st = useWorkplace.getState()
    expect(st.journal.some((a) => a.kind === 'window.open' && a.detail?.id === 'clock')).toBe(true)
    expect(st.feedback).toBeNull()
    const done = tourProgress(s.run!.tourSteps, st.journal)
    expect(done[s.run!.tourSteps.findIndex((t) => t.window === 'clock')]).toBe(true)
  })

  it('every tour query runs on the data', () => {
    const s = session('0')
    const now = START + 60 * MINUTE
    for (const q of rustigeNacht.tour!.queries) {
      const r = runQuery(q.query, {
        dataset: s.dataset,
        now,
        timeRange: { from: now - 24 * HOUR, to: now },
      })
      expect(r.columns.length, q.table).toBeGreaterThan(0)
    }
  })
})

describe('alerts and outages from a shift', () => {
  it('raises an alert with its incident and drops rows in an outage', () => {
    const shift: Shift = {
      ...rustigeNacht,
      meta: { ...rustigeNacht.meta, id: 'test-alert', levels: ['2b'] },
      injects: [
        {
          id: 'a1',
          kind: 'alert',
          atMin: 30,
          rule: 'NK-001',
          compromisedEntity: 'sam.testing@noordkabel.example',
          table: 'SigninLogs',
          entities: [{ Type: 'account', Name: 'sam.testing', UPNSuffix: 'noordkabel.example' }],
          count: 7,
        },
        {
          id: 'o1',
          kind: 'outage',
          atMin: 0,
          table: 'Syslog',
          fromMin: 0,
          toMin: 60,
          reason: 'rsyslog down',
        },
      ],
    }
    const s = new Session(
      {
        seed: 'nacht-02',
        shiftStart: START,
        shiftHours: 3,
        factor: 6,
        playerName: 'Sam Testing',
        density: 0.4,
      },
      SMALL,
    )
    const run = new ShiftRun(shift, '2b', START)
    run.prepare(s.dataset)
    const before = s.dataset.table('Syslog').length
    s.dataset.inject('Syslog', START + 10 * MINUTE, { Computer: 'x', SyslogMessage: 'lost' })
    expect(s.dataset.table('Syslog').length).toBe(before)
    s.dataset.inject('Syslog', START + 70 * MINUTE, { Computer: 'x', SyslogMessage: 'kept' })
    expect(s.dataset.table('Syslog').length).toBe(before + 1)

    const incidentsBefore = s.dataset.table('SecurityIncident').length
    const a = run.timed.find((i) => i.inject.id === 'a1')!
    run.alert(s.dataset, a.inject as never, a.at)
    expect(s.dataset.table('SecurityIncident').length).toBe(incidentsBefore + 1)
    const alert = s.dataset
      .table('SecurityAlert')
      .window(START, START + 3 * HOUR)
      .find((r) => r.CompromisedEntity === 'sam.testing@noordkabel.example')!
    expect(alert).toBeTruthy()
    expect(String(alert.ExtendedProperties)).toContain('"Search Query Results Overall Count":"7"')
    const inc = s.dataset
      .table('SecurityIncident')
      .window(START, START + 3 * HOUR)
      .find((r) => (r.AlertIds as string[]).includes(alert.SystemAlertId as string))!
    expect(inc).toBeTruthy()
    expect(inc.Status).toBe('New')
    expect(inc.AlertIds).toEqual([alert.SystemAlertId])
  })
})

describe('matching an action to what the shift expects', () => {
  const a = (kind: string, label: string, detail: Record<string, unknown> = {}) => ({
    kind,
    label,
    detail,
  })
  it('a whole query kept as evidence is a bookmark too', () => {
    expect(
      matchesAction(a('logs.bookmark.query', 'Query als bewijs'), { kind: 'logs.bookmark' }),
    ).toBe(true)
    // but a refused close is not a close
    expect(
      matchesAction(a('incident.close.refused', 'Sluiten kan alleen'), { kind: 'incident.close' }),
    ).toBe(false)
  })
  it('looks inside the chat action for its fields', () => {
    const noc = a('chat.noc-request', 'Verzoek aan NOC', {
      channel: 'noc',
      action: { kind: 'noc-request', subtype: 'isolate', target: 'JMP-01' },
    })
    expect(matchesAction(noc, { kind: 'chat.noc-request', detail: { subtype: 'isolate' } })).toBe(
      true,
    )
    expect(matchesAction(noc, { kind: 'chat.noc-request', detail: { subtype: 'block-ip' } })).toBe(
      false,
    )
  })
  it('a list of texts matches any of them, including the incident title', () => {
    const close = a('incident.close', 'Incident 12256 gesloten als BenignPositive', {
      incident: 12256,
      incidentTitle: 'Uncommon process on domain controller',
      classification: 'BenignPositive',
    })
    expect(
      matchesAction(close, { kind: 'incident.close', text: ['sign-in', 'domain controller'] }),
    ).toBe(true)
    expect(matchesAction(close, { kind: 'incident.close', text: ['sign-in', 'phishing'] })).toBe(
      false,
    )
  })
})

describe('the senior examples', () => {
  it('meet their own rubric, in every shift', () => {
    const incidents = [
      { number: 12289, title: 'Unfamiliar sign-in properties' },
      { number: 12287, title: 'Uncommon process on domain controller' },
      {
        number: 10805,
        title: 'Privileged account logon outside office hours',
        first: Date.UTC(2026, 11, 8, 23, 12),
        accounts: ['adm-gerrit.nguyen@nk.example'],
      },
      { number: 10802, title: 'Excessive NXDOMAIN from single host' },
      { number: 12301, title: 'Inbox rule hides or moves finance mail' },
      { number: 12310, title: 'Mail sent through Microsoft Graph by an app outside the allowlist' },
    ]
    for (const shift of SHIFTS) {
      // the seniors name this seed's cast, the way a run fills them in
      const world = buildWorld(`${shift.meta.seeds.prefix}-01`, { employees: 120, customers: 300 })
      const cast = shift.cast?.(world, new Rng('cast')) ?? {}
      const fill = (t: string) => t.replace(/\{([a-zA-Z0-9]+)\}/g, (m, k: string) => cast[k] ?? m)
      for (const level of shift.meta.levels) {
        const rubric = rubricFor(shift, level)
        const fields = Object.fromEntries(
          rubric.map((r) => [r.field, withRunFacts(fill(r.senior), incidents)]),
        )
        const failed = gradeFields(rubric, fields)
          .filter((f) => !f.ok)
          .map(
            (f) =>
              `${shift.meta.id} ${level} ${f.field}: ${f.elements
                .filter((e) => !e.ok)
                .map((e) => e.name)
                .join(', ')}`,
          )
        expect(failed).toEqual([])
      }
    }
  })
})

describe('entities in a chip', () => {
  it('a process shows its command line, never raw JSON', () => {
    const alert = {
      Entities: JSON.stringify([
        {
          $id: '4',
          Type: 'process',
          CommandLine: 'net group "Domain Admins" /domain',
          ImageFile: { Type: 'file', Name: 'net.exe', Directory: 'C:\\Windows\\System32' },
        },
        { $id: '5', Type: 'registry-key', Key: 'HKLM\\Software' },
      ]),
    }
    const [proc, other] = parseEntities(alert)
    expect(proc.value).toBe('net group "Domain Admins" /domain')
    expect(other.value).toBe('HKLM\\Software')
    expect(other.label).toBe('Registersleutel')
  })
})

describe('forms start on the incident on screen', () => {
  const list = [
    { number: 7, status: 'Active' as const },
    { number: 8, status: 'Closed' as const },
  ]
  it('uses the focused incident while it is open', () => {
    expect(focusedOpen(7, list)).toBe(7)
  })
  it('falls back to no incident when nothing or a closed one is focused', () => {
    expect(focusedOpen(null, list)).toBe('')
    expect(focusedOpen(8, list)).toBe('')
    expect(focusedOpen(99, list)).toBe('')
  })
})

describe('the handover names incidents nobody picked up', () => {
  const start = Date.UTC(2026, 11, 8, 22, 0) // 23:00 Amsterdam
  it('says nothing about an incident from the previous shift', () => {
    expect(backlog(start - 3 * HOUR, start)).toBe('')
  })
  it('names the time for one from earlier today, the days for older ones', () => {
    expect(backlog(Date.UTC(2026, 11, 8, 4, 0), start)).toBe(
      ', ligt er al sinds 05:00; niemand is eraan toegekomen',
    )
    expect(backlog(start - 30 * HOUR, start)).toContain('1 dag;')
    expect(backlog(start - 4.5 * 24 * HOUR, start)).toContain('4 dagen;')
  })
})

describe('the queue at the start is one shift deep, not a week', () => {
  it('nothing older than half a day is still open, with a week of history', () => {
    const start = Date.UTC(2026, 11, 8, 22, 0)
    const s = new Session(
      {
        seed: 'nacht-03',
        shiftStart: start,
        shiftHours: 3,
        factor: 4,
        playerName: 'Sam',
        density: 1,
        shift: 'rustige-nacht',
        level: '1',
      },
      { world: { employees: 120, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 7 },
    )
    while (s.loadStep(50_000) < 1) {
      /* generate */
    }
    const all = currentIncidents(s.dataset, start)
    const open = all.filter((i) => i.status !== 'Closed')
    expect(all.filter((i) => i.created < start - 24 * HOUR).length).toBeGreaterThan(5)
    expect(
      open.filter((i) => i.created < start - 12 * HOUR).map((i) => `${i.number} ${i.title}`),
    ).toEqual([])
  })
})
