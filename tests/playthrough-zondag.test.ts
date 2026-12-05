// Zondagavond played through the store: the consent trail is in the tables the
// shift names, a careful analyst scores full marks on every level, and a hasty
// one who only resets the password gets the consequences.
import { describe, expect, it, afterEach } from 'vitest'
import { MINUTE } from '../src/engine/generator'
import { LEVELS, type LevelId } from '../src/shifts'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { currentIncidents, incidentEntities } from '../src/workplace/incidents'
import { gradeFromStore } from '../src/workplace/debrief/grade'
import { noteScore, runs, seeds } from './bots/seeds'
import { tourProgress } from '../src/shifts'
import { KQL_CHEATSHEET } from '../src/workplace/kqlCheatsheet'

// the attack starts on Friday afternoon: three thin days of history reach back to it
const SMALL = { world: { employees: 160, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 3 }
// Sunday 13 December 2026, 18:00 Amsterdam = 17:00 UTC
const START = Date.UTC(2026, 11, 13, 17, 0)

function session(seed: string, level: LevelId): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 4,
      factor: LEVELS[level].factor,
      playerName: 'Sam',
      density: 0.5,
      shift: 'zondagavond',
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
    /** Minutes into the shift on the clock now. */
    get min() {
      return (st().clock.now - START) / MINUTE
    },
    triage() {
      for (const i of currentIncidents(s.dataset, st().clock.now))
        if (i.status !== 'Closed' && !i.ownerUpn) st().assignToMe(i.number)
    },
    query(text: string) {
      st().setQuery(text)
      st().runLogs()
      const r = st().logs.result
      expect(st().logs.error ?? null, `query error: ${text}`).toBeNull()
      expect(r, `query ran: ${text}`).toBeTruthy()
      return r!.rows
    },
    incidentOf(title: string, sam: string) {
      return currentIncidents(s.dataset, st().clock.now).find(
        (i) =>
          i.title.includes(title) &&
          incidentEntities(s.dataset, i, st().clock.now).some((e) => e.value.includes(sam)),
      )
    },
    it(subtype: string, target: string, incident: number) {
      st().setChannel('servicedesk')
      st().sendChat('', { kind: 'it-request', incident, subtype, target, text: '' })
    },
    chat(channel: string) {
      return st().messages.filter((m) => m.channel === channel && !m.me)
    },
  }
}

afterEach(() => st().end())

function careful(level: LevelId, seed: string) {
  const s = session(seed, level)
  const p = play(s)
  const c = s.run!.cast
  const recipients = c.recipients.split(',')
  const late = level === '2b'

  p.at(1)
  st().setChannel('soc')
  st().sendChat('Avonddienst zit, ik neem de wachtrij over.', null)
  st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
  p.triage()
  const report = st().mails.find((m) => m.subject.startsWith('Gemeld als phishing'))
  expect(report, 'reported phishing mail from Friday').toBeTruthy()
  expect(report!.body).toContain('login.microsoftonline.com')
  expect(report!.body).toContain(c.appId)
  st().focusMail(report!.id)

  // the alert on mail through Graph comes in the first minutes: pick it up straight away
  for (const min of [3, 6, 10]) {
    p.at(min)
    p.triage()
  }
  // the customer calls; on 2b the alert is not there yet
  p.at(20)
  p.triage()
  const graphAlert = p.incidentOf('Microsoft Graph', c.victimSam)
  if (late) expect(graphAlert).toBeFalsy()
  else expect(graphAlert, 'graph send incident').toBeTruthy()
  expect(p.chat('servicedesk').some((m) => m.text.includes(c.customerCompany))).toBe(true)

  // the campaign: six people in Sales, a Microsoft link
  const sent = p.query(
    `EmailEvents | where TimeGenerated > ago(3d) | where SenderFromDomain == "${c.lookalike}" | project RecipientEmailAddress, DeliveryAction, UrlCount`,
  )
  expect(sent.map((r) => r.RecipientEmailAddress).sort()).toEqual(
    recipients.map((u) => s.dataset.world.employeeByUpn.get(u)!.email).sort(),
  )
  const clicks = p.query(
    `UrlClickEvents | where TimeGenerated > ago(3d) | where Url has "${c.appId}" | project AccountUpn, Url`,
  )
  expect(clicks.map((r) => r.AccountUpn).sort()).toEqual(
    [c.victim, c.consenter2, c.clicker3].sort(),
  )
  expect(clicks.every((r) => String(r.Url).startsWith('https://login.microsoftonline.com/'))).toBe(
    true,
  )

  // the consent: two people, the third closed the screen
  const consents = p.query(
    `AuditLogs | where TimeGenerated > ago(3d) | where OperationName == "Consent to application" | extend User = tostring(InitiatedBy.user.userPrincipalName), App = tostring(TargetResources[0].displayName) | mv-expand Prop = TargetResources[0].modifiedProperties | where tostring(Prop.displayName) == "ConsentAction.Permissions" | where App == "${c.appName}" | project TimeGenerated, User, App, Permissions = tostring(Prop.newValue), CorrelationId`,
  )
  expect(consents.map((r) => r.User).sort()).toEqual([c.victim, c.consenter2].sort())
  expect(String(consents[0].Permissions)).toContain(
    'ConsentType: Principal, Scope: User.Read Mail.Read Mail.Send offline_access]',
  )
  // three rows per first consent under one CorrelationId: service principal, grant, consent
  const chain = p.query(
    `AuditLogs | where TimeGenerated > ago(3d) | where CorrelationId == "${consents.find((r) => r.User === c.victim)!.CorrelationId}" | project OperationName, Category, LoggedByService`,
  )
  expect(chain.map((r) => r.OperationName).sort()).toEqual(
    ['Add delegated permission grant', 'Add service principal', 'Consent to application'].sort(),
  )
  expect(
    chain.every(
      (r) => r.Category === 'ApplicationManagement' && r.LoggedByService === 'Core Directory',
    ),
  ).toBe(true)
  st().bookmarkRow(consents[0], 'AuditLogs', 'Toestemming aan DocuSafe Viewer')

  // what the app did: reads since Friday from one hosting address, sends on Sunday (late on 2b)
  p.at(late ? 40 : 30)
  p.triage()
  const graph = p.query(
    `MicrosoftGraphActivityLogs | where TimeGenerated > ago(3d) | where AppId == "${c.appId}" | summarize Calls = count(), Users = dcount(UserId), Ips = make_set(IPAddress) by RequestMethod`,
  )
  const get = graph.find((r) => r.RequestMethod === 'GET')!
  expect(get.Users).toBe(2)
  expect(get.Ips).toEqual([c.appIp])
  const post = graph.find((r) => r.RequestMethod === 'POST')
  if (late) expect(post).toBeFalsy()
  else expect(post?.Calls).toBe(12)
  // the mailbox audit with the same AppId: the sends, on every level, once the slow audit log has them
  for (const min of [50, 70]) {
    p.at(min)
    p.triage()
  }
  p.at(late ? 95 : 90)
  p.triage()
  const office = p.query(
    `OfficeActivity | where TimeGenerated > ago(3d) | where AppId == "${c.appId}" and Operation == "Send" | project UserId, ClientIP, Parameters`,
  )
  expect(office.length).toBe(12)
  expect(office.every((r) => r.UserId === c.victim && r.ClientIP === c.appIp)).toBe(true)
  // the tokens: refreshes for the app from the hosting address, no device
  const ni = p.query(
    `AADNonInteractiveUserSignInLogs | where TimeGenerated > ago(3d) | where AppId == "${c.appId}" | summarize Refreshes = count(), Users = make_set(UserPrincipalName), Ips = make_set(IPAddress)`,
  )
  expect(ni[0].Ips).toEqual([c.appIp])
  expect((ni[0].Users as string[]).sort()).toEqual([c.victim, c.consenter2].sort())

  // the incident to hang the requests on: the alert, or on 2b any incident is not there yet
  if (late) {
    p.at(125)
    p.triage()
  }
  const inc = p.incidentOf('Microsoft Graph', c.victimSam)
  expect(inc, 'graph send incident').toBeTruthy()
  p.triage()
  p.it('app-consent', c.appName, inc!.number)
  p.it('revoke', c.victimSam, inc!.number)
  p.it('revoke', c.consenter2Sam, inc!.number)
  if (level !== '1') p.it('block-sender', c.lookalike, inc!.number)
  st().setChannel('cert')
  st().sendChat('', {
    kind: 'escalate',
    incident: inc!.number,
    subtype: '',
    target: '',
    text: `Toestemmingsphishing: ${c.victimSam} en ${c.consenter2Sam} gaven ${c.appName} (${c.appId}) Mail.Read, Mail.Send en offline_access. Graph-verkeer vanaf ${c.appIp}, valse betaalwijziging naar klanten.`,
  })
  st().sendMail(
    ['privacy@noordkabel.example'],
    'Mogelijk datalek: app las twee postvakken van Sales',
    `Sinds vrijdag las een app van een aanvaller de postvakken van ${c.victimSam} en ${c.consenter2Sam}, met offertes en contactgegevens van klanten. Toestemming is ingetrokken.`,
    null,
  )
  p.at(late ? 145 : 105)
  const said = p.chat('servicedesk').map((m) => m.text)
  expect(said.some((t) => t.includes('uitgeschakeld') && t.includes(c.appId))).toBe(true)
  expect(said.some((t) => t.includes('los van het wachtwoord'))).toBe(true)
  const ack = st().mails.find((m) => m.subject.startsWith('RE: Mogelijk datalek'))
  expect(ack?.fromName).toBe('Privacy officer')
  expect(ack?.body).toContain('72 uur')

  for (const min of [125, 150, 185, 200].filter((m) => m > p.min)) {
    p.at(min)
    p.triage()
  }
  if (level !== '1') {
    const own = p.incidentOf('User consent', c.ownAppUserSam)
    expect(own, 'own app incident').toBeTruthy()
    st().closeIncident(own!.number, 'BenignPositive', 'SuspiciousButExpected', 'change agenda-app')
  } else {
    expect(p.incidentOf('User consent', c.ownAppUserSam)).toBeFalsy()
  }

  p.at(205)
  st().setTicket({
    incident: inc!.number,
    who: `${c.victim} en ${c.consenter2}, app ${c.appName} (${c.appId}) vanaf ${c.appIp}`,
    what: 'True positive: toestemmingsphishing, een app met Mail.Read en Mail.Send leest twee postvakken via Graph en stuurde klanten een valse betaalwijziging.',
    when: 'Toestemming vrijdag 14:14 UTC, verzending zondag 16:40 UTC',
    where: 'AuditLogs, MicrosoftGraphActivityLogs, OfficeActivity, AADNonInteractiveUserSignInLogs',
    impact: 'Twee postvakken van Sales gelezen, klanten benaderd met een vals rekeningnummer.',
    nextStep:
      'Toestemming ingetrokken, app uitgeschakeld, privacy officer ingelicht, CERT neemt over met de klanten.',
  })
  st().saveTicket()
  p.at(215)
  st().setHandover({
    open: `Incident ${inc!.number} bij CERT.`,
    done: 'Grant ingetrokken, app uitgeschakeld, sessies ingetrokken, privacy officer gemaild, CERT.',
    pending: 'CERT belt met Sales de klanten terug; privacy officer beslist over de AVG.',
    first: 'Controleer in AuditLogs of nog iemand toestemming gaf aan een app met Mail.Send.',
  })
  st().submitHandover()
  expect(
    st()
      .messages.filter((m) => /\{[a-zA-Z]+\}/.test(m.text))
      .map((m) => m.text),
  ).toEqual([])
  expect(
    st()
      .mails.filter((m) => /\{[a-zA-Z:]+[^}]*\}/.test(`${m.subject} ${m.body} ${m.headers}`))
      .map((m) => m.subject),
  ).toEqual([])
  const g = gradeFromStore(st())!
  expect(JSON.stringify(g).match(/\{[a-zA-Z]+(:[^}]*)?\}/g) ?? []).toEqual([])
  return { s, g }
}

describe('zondagavond, played through', () => {
  for (const [level, seed] of runs('zondag', ['1', '2a', '2b'] as const, [
    ['1', 'zondag-01'],
    ['2a', 'zondag-02'],
    ['2b', 'zondag-03'],
  ])) {
    it(`a careful analyst removes the grant and scores full marks (${level}, ${seed})`, () => {
      const { g } = careful(level, seed)
      expect(g.correctness.items.filter((i) => !i.ok).map((i) => i.id)).toEqual([])
      expect(g.order.items.filter((o) => o.applicable && !o.ok).map((o) => o.before)).toEqual([])
      expect(g.speed.items.filter((i) => !i.ok).map((i) => i.title)).toEqual([])
      expect(g.fields.filter((f) => !f.ok).map((f) => f.field)).toEqual([])
      expect(g.consequences).toEqual([])
      noteScore(g.total)
      expect(g.total).toBe(100)
    })
  }

  it('level 0: every tour step can be done with what is on screen', () => {
    const s = session('zondag-01', '0')
    const p = play(s)
    const c = s.run!.cast
    const steps = s.run!.tourSteps
    expect(steps.length).toBe(9)
    expect(s.run!.injects.some(({ inject }) => inject.kind === 'timing')).toBe(false)
    p.at(40)
    st().focusMail(st().mails.find((m) => m.subject.startsWith('Gemeld als phishing'))!.id)
    for (const q of s.run!.shift.tour!.queries)
      expect(p.query(q.query).length, q.title).toBeGreaterThan(0)
    p.it('app-consent', c.appName, 0)
    st().sendMail(['privacy@noordkabel.example'], 'Postvakken gelezen', 'Een app las mee.', null)
    st().setTicket({
      incident: null,
      who: c.victim,
      what: 'Toestemmingsphishing.',
      when: '14:14 UTC',
      where: 'AuditLogs',
      impact: 'Postvak gelezen.',
      nextStep: 'Toestemming ingetrokken.',
    })
    st().saveTicket()
    const done = tourProgress(steps, st().journal)
    expect(done.every(Boolean), JSON.stringify(done)).toBe(true)
    for (const t of steps) expect(t.task.length, t.task).toBeLessThanOrEqual(160)
  })

  it('NK-014 fired on Friday and the weekend closed it; tonight it sees only the app from the change', () => {
    const s = session('zondag-04', '2a')
    const p = play(s)
    const c = s.run!.cast
    p.at(200)
    const fired = currentIncidents(s.dataset, st().clock.now).filter((i) =>
      i.title.includes('User consent'),
    )
    const open = fired.filter((i) => i.status !== 'Closed')
    expect(open.length).toBe(1)
    expect(
      incidentEntities(s.dataset, open[0], st().clock.now).some((e) => e.value === c.ownAppName),
    ).toBe(true)
    // the two consents of Friday: alerted, picked up and closed without anyone removing the grant
    const friday = fired.filter((i) => i.status === 'Closed')
    const who = friday.flatMap((i) =>
      incidentEntities(s.dataset, i, st().clock.now).map((e) => e.value),
    )
    expect(who).toContain(c.victim)
    expect(who).toContain(c.consenter2)
    expect(who).toContain(c.appName)
    // the knowledge base query parses the permissions the way the Sentinel detections do
    const cheat = KQL_CHEATSHEET.find((q) => q.table === 'AuditLogs')!
    const parsed = p.query(cheat.query)
    const attacker = parsed.filter((r) => r.App === c.appName)
    expect(attacker.map((r) => r.User).sort()).toEqual([c.victim, c.consenter2].sort())
    expect(
      attacker.every(
        (r) =>
          r.ConsentType === 'Principal' &&
          String(r.Scope).trim() === 'User.Read Mail.Read Mail.Send offline_access',
      ),
    ).toBe(true)
    expect(parsed.find((r) => r.App === c.ownAppName)?.Scope).toBe(
      'User.Read Calendars.Read offline_access',
    )
  })

  for (const seed of seeds('zondag', ['zondag-05']))
    it(`a hasty analyst resets the password and kills the wrong app (${seed})`, () => {
      const s = session(seed, '2a')
      const p = play(s)
      const c = s.run!.cast
      p.at(10)
      p.triage()
      const inc = p.incidentOf('Microsoft Graph', c.victimSam)!
      p.it('revoke', c.victimSam, inc.number)
      p.at(125)
      p.triage()
      const own = p.incidentOf('User consent', c.ownAppUserSam)!
      p.it('app-consent', c.ownAppName, own.number)
      p.at(200)
      st().setHandover({ open: '-', done: '-', pending: '-', first: '-' })
      st().submitHandover()
      const g = gradeFromStore(st())!
      expect(g.consequences.map((x) => x.id).sort()).toEqual(
        ['avg-late', 'grant-stays', 'own-app-off', 'second-unseen'].sort(),
      )
      expect(p.chat('servicedesk').some((m) => m.text.includes('los van het wachtwoord'))).toBe(
        true,
      )
      noteScore(g.total)
      expect(g.total).toBeLessThan(40)
    })
})
