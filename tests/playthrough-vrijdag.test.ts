// Vrijdagmiddag played through the store: the trail is in the data where the
// shift says it is, a careful analyst scores full marks on every level, and a
// hasty one gets the consequences.
import { describe, expect, it, afterEach } from 'vitest'
import { ALL_RULES, MINUTE } from '../src/engine/generator'
import { runQuery } from '../src/engine/kql'
import { LEVELS, type LevelId } from '../src/shifts'
import { Session } from '../src/workplace/session'
import { useWorkplace } from '../src/workplace/store'
import { currentIncidents, incidentEntities } from '../src/workplace/incidents'
import { gradeFromStore } from '../src/workplace/debrief/grade'
import { noteScore, runs, seeds } from './bots/seeds'
import { tourProgress } from '../src/shifts'

const SMALL = { world: { employees: 160, customers: 300 }, fullHistoryHours: 2, thinHistoryDays: 0 }
// Friday 11 December 2026, 13:00 Amsterdam = 12:00 UTC
const START = Date.UTC(2026, 11, 11, 12, 0)

function session(seed: string, level: LevelId): Session {
  const s = new Session(
    {
      seed,
      shiftStart: START,
      shiftHours: 4,
      factor: LEVELS[level].factor,
      playerName: 'Sam',
      density: 0.5,
      shift: 'vrijdagmiddag',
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
    triage() {
      for (const i of currentIncidents(s.dataset, st().clock.now))
        if (i.status !== 'Closed' && !i.ownerUpn) st().assignToMe(i.number)
    },
    query(text: string) {
      st().setQuery(text)
      st().runLogs()
      const r = st().logs.result
      expect(r, `query ran: ${text}`).toBeTruthy()
      return r!.rows
    },
    /** The open incident of a rule whose entities name this account. */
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

  p.at(1)
  st().setChannel('soc')
  st().sendChat('Middagdienst zit, ik neem de wachtrij over.', null)
  st().focusMail(st().mails.find((m) => m.subject.startsWith('Overdracht'))!.id)
  p.triage()
  // the report from before the shift sits in the SOC mailbox
  const report = st().mails.find((m) => m.subject.startsWith('Gemeld als phishing'))
  expect(report, 'reported phishing mail').toBeTruthy()
  st().focusMail(report!.id)

  // the campaign: delivered to everyone, then pulled back by ZAP
  p.at(12)
  p.triage()
  const sent = p.query(
    `EmailEvents | where SenderFromDomain == "${c.lookalike}" | summarize arg_max(TimeGenerated, *) by NetworkMessageId, RecipientEmailAddress | project NetworkMessageId, RecipientEmailAddress, DeliveryAction, DeliveryLocation`,
  )
  expect(sent.map((r) => r.RecipientEmailAddress).sort()).toEqual(
    recipients.map((u) => s.dataset.world.employeeByUpn.get(u)!.email).sort(),
  )
  expect(
    sent.every((r) => r.DeliveryAction === 'Delivered' && r.DeliveryLocation === 'Quarantine'),
  ).toBe(true)
  const zap = p.query(
    `EmailPostDeliveryEvents | where NetworkMessageId in ((EmailEvents | where SenderFromDomain == "${c.lookalike}" | project NetworkMessageId)) | project RecipientEmailAddress, ActionType, Action, DeliveryLocation`,
  )
  expect(zap.length).toBe(recipients.length)
  expect(
    zap.every((r) => r.ActionType === 'Phish ZAP' && r.DeliveryLocation === 'Quarantine'),
  ).toBe(true)

  // who clicked: three on 1 and 2a, nothing on 2b where the connector was down
  const clicks = p.query(
    `UrlClickEvents | where Url has "${c.lookalike}" | project AccountUpn, IPAddress`,
  )
  if (level === '2b') expect(clicks).toEqual([])
  else
    expect(clicks.map((r) => r.AccountUpn).sort()).toEqual(
      [c.victim, c.clicker2, c.clicker3].sort(),
    )

  // who signed in from somewhere else afterwards: only the victim, through the proxy, without a device
  const list = recipients.map((u) => `"${u}"`).join(', ')
  const signins = p.query(
    `SigninLogs | where UserPrincipalName in (${list}) and ResultType == "0" and IPAddress startswith "203.0.113." | project TimeGenerated, UserPrincipalName, IPAddress, Location, DeviceDetail, MfaDetail`,
  )
  expect(signins.map((r) => r.UserPrincipalName)).toEqual([c.victim])
  expect(signins[0].IPAddress).toBe(c.proxyIp)
  st().bookmarkRow(signins[0], 'SigninLogs', 'Aanmelding via de proxy, MFA doorgegeven')

  // the rule alert: at the start on 1 and 2a, an hour late on 2b
  p.at(level === '2b' ? 62 : 14)
  p.triage()
  const bec = p.incidentOf('Inbox rule', c.victimSam)
  expect(bec, 'inbox rule incident').toBeTruthy()
  const rule = p.query(
    `OfficeActivity | where UserId == "${c.victim}" and Operation == "New-InboxRule" | project TimeGenerated, ClientIP, Parameters, ClientInfoString`,
  )
  expect(rule.length).toBe(1)
  expect(String(rule[0].ClientIP)).toMatch(new RegExp(`^${c.replayIp.replace(/\./g, '\\.')}:\\d+$`))
  const params = JSON.parse(String(rule[0].Parameters)) as { Name: string; Value: string }[]
  expect(params.find((x) => x.Name === 'MoveToFolder')?.Value).toBe('RSS Subscriptions')
  st().bookmarkRow(rule[0], 'OfficeActivity', 'Regel "." naar RSS Subscriptions')

  // the token: no interactive sign-in from the replay address, but refreshes with the proxy's session
  const proxySession = p.query(
    `SigninLogs | where UserPrincipalName == "${c.victim}" and IPAddress == "${c.proxyIp}" | project SessionId`,
  )[0].SessionId
  expect(
    p.query(`SigninLogs | where IPAddress == "${c.replayIp}" | project TimeGenerated`),
  ).toEqual([])
  const replay = p.query(
    `AADNonInteractiveUserSignInLogs | where UserPrincipalName == "${c.victim}" and IPAddress == "${c.replayIp}" | extend Device = tostring(parse_json(DeviceDetail).displayName) | project TimeGenerated, SessionId, Device, AppDisplayName, IsInteractive`,
  )
  expect(replay.length).toBeGreaterThanOrEqual(3)
  expect(
    replay.every(
      (r) => r.SessionId === proxySession && r.Device === '' && r.IsInteractive === false,
    ),
  ).toBe(true)
  // and the victim's own refreshes from the office carry another session
  const own = p.query(
    `AADNonInteractiveUserSignInLogs | where UserPrincipalName == "${c.victim}" and IPAddress != "${c.replayIp}" | summarize Sessions = make_set(SessionId)`,
  )
  expect(own[0].Sessions as unknown[]).not.toContain(proxySession)
  st().bookmarkRow(
    replay[0],
    'AADNonInteractiveUserSignInLogs',
    'Token hergebruikt vanaf ander IP, zelfde sessie',
  )

  p.it('revoke', c.victimSam, bec!.number)
  p.it('inbox-rule', c.victim, bec!.number)
  p.it('block-sender', `no-reply@${c.lookalike}`, bec!.number)
  st().setChannel('cert')
  st().sendChat('', {
    kind: 'escalate',
    incident: bec!.number,
    subtype: '',
    target: '',
    text: `Postvak ${c.victim} overgenomen via een proxy (${c.proxyIp}), regel vanaf ${c.replayIp}. Betaalrun 16:00.`,
  })
  p.at(level === '2b' ? 80 : 32)
  expect(p.chat('servicedesk').some((m) => m.text.includes('ingetrokken'))).toBe(true)
  expect(p.chat('servicedesk').some((m) => m.text.includes('RSS Subscriptions'))).toBe(true)
  expect(p.chat('servicedesk').some((m) => m.text.includes('blocklist'))).toBe(true)

  // the fake change goes out from the mailbox at 13:34
  p.at(level === '2b' ? 82 : 42)
  p.triage()
  const fake = p.query(
    `EmailEvents | where SenderFromAddress == "${s.dataset.world.employeeByUpn.get(c.victim)!.email}" and EmailDirection == "Intra-org" | where Subject has "rekeningnummer"`,
  )
  // on 1 and 2a the sessions were revoked before 13:30: the token is refused and the fake never goes out
  const inTime = level !== '2b'
  expect(fake.length).toBe(inTime ? 0 : 1)
  expect(s.run!.flags.has('fraud-prevented')).toBe(inTime)
  if (inTime) {
    const refused = p.query(
      `AADNonInteractiveUserSignInLogs | where UserPrincipalName == "${c.victim}" and IPAddress == "${c.replayIp}" and ResultType == "50173" | project SessionId, ResultDescription`,
    )
    expect(refused.length).toBeGreaterThanOrEqual(1)
    expect(refused.every((r) => r.SessionId === proxySession)).toBe(true)
    expect(String(refused[0].ResultDescription)).toContain('revoked')
    expect(
      p.query(`OfficeActivity | where UserId == "${c.victim}" and Operation == "Send"`),
    ).toEqual([])
  }
  st().sendMail(
    [s.dataset.world.employeeByUpn.get(c.apClerk)!.email],
    'Niet uitvoeren: rekeningwijziging Fiberwerken',
    `De mail van ${c.victimName} over een nieuw rekeningnummer van Fiberwerken komt niet van ${c.victimName}. Niet doorvoeren in de betaalrun; bel Fiberwerken op het nummer uit het contract.`,
    null,
  )

  p.at(level === '2b' ? 90 : 50)
  const ack = st().mails.find((m) => m.subject.startsWith('RE: Niet uitvoeren'))
  expect(ack?.fromName).toBe(c.apClerkName)
  expect(ack?.body).toContain('betaalrun')

  for (const min of [70, 100, 125, 150, 185, 200]) {
    p.at(min)
    p.triage()
  }
  // crediteuren knows already, so nobody comes asking at 14:40
  expect(p.chat('servicedesk').some((m) => m.text.includes('van crediteuren vraagt'))).toBe(false)
  if (level !== '1') {
    const own = p.incidentOf('Inbox rule', c.ruleMakerSam)
    expect(own, 'own rule incident').toBeTruthy()
    st().closeIncident(
      own!.number,
      'BenignPositive',
      'SuspiciousButExpected',
      'eigen regel, vanaf kantoor',
    )
  }

  p.at(205)
  st().setTicket({
    incident: bec!.number,
    who: `${c.victim}, aanvaller via ${c.proxyIp} en ${c.replayIp}; valse mail aan ${c.apClerk}`,
    what: 'True positive: phishing met een proxy, postvak overgenomen, regel die betalingsmail verstopt, valse rekeningwijziging.',
    when: 'Phishing 10:32 UTC, regel 11:22 UTC, valse mail 12:34 UTC',
    where: 'EmailEvents, EmailPostDeliveryEvents, SigninLogs, OfficeActivity',
    impact: 'Een postvak van Finance ingezien, poging tot betalingsfraude.',
    nextStep: 'Crediteuren gewaarschuwd, sessies ingetrokken, regel verwijderd, CERT neemt over.',
  })
  st().saveTicket()
  p.at(215)
  st().setHandover({
    open: `Incident ${bec!.number} bij CERT.`,
    done: 'Crediteuren gewaarschuwd, sessies ingetrokken, regel verwijderd, geescaleerd naar CERT.',
    pending: 'CERT kijkt naar de andere klikkers; privacy officer over de AVG.',
    first: 'Controleer in OfficeActivity de regels van de andere ontvangers.',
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
  // the debrief keeps the step, and says it did not happen
  expect(!!g.attack.find((a) => a.id === 'fraud-mail')?.prevented).toBe(inTime)
  return { s, g }
}

describe('vrijdagmiddag, played through', () => {
  for (const [level, seed] of runs('vrijdag', ['1', '2a', '2b'] as const, [
    ['1', 'vrijdag-01'],
    ['2a', 'vrijdag-02'],
    ['2a', 'vrijdag-05'],
    ['2b', 'vrijdag-03'],
  ])) {
    it(`a careful analyst stops the payment and scores full marks (${level}, ${seed})`, () => {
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

  it('crediteuren comes asking on level 1 when nobody warned them, and the shared box answers', () => {
    const s = session('vrijdag-01', '1')
    const p = play(s)
    const c = s.run!.cast
    p.at(101)
    const ask = p.chat('servicedesk').find((m) => m.text.includes('van crediteuren vraagt'))
    expect(ask?.text).toContain(c.apClerkName)
    st().sendMail(
      ['crediteuren@noordkabel.example'],
      'Rekeningwijziging Fiberwerken',
      'Niet doen.',
      null,
    )
    p.at(108)
    const ack = st().mails.find((m) => m.subject === 'RE: Rekeningwijziging Fiberwerken')
    expect(ack?.fromName).toBe(c.apClerkName)
    expect(ack?.from).toBe('crediteuren@noordkabel.example')
  })

  it('level 0: every tour step can be done, in order, with what is on screen', () => {
    const s = session('vrijdag-01', '0')
    const p = play(s)
    const c = s.run!.cast
    const steps = s.run!.tourSteps
    expect(steps.length).toBe(10)
    expect(s.run!.spec.factor).toBe(2)
    // no friction, no second incident
    expect(s.run!.injects.some(({ inject }) => inject.kind === 'outage')).toBe(false)
    p.at(2)
    st().focusMail(st().mails.find((m) => m.subject.startsWith('Gemeld als phishing'))!.id)
    // the tour's own queries find the chain
    for (const q of s.run!.shift.tour!.queries)
      expect(p.query(q.query).length, q.title).toBeGreaterThan(0)
    p.at(20)
    p.it('revoke', c.victimSam, 0)
    st().sendMail(
      ['crediteuren@noordkabel.example'],
      'Rekeningwijziging Fiberwerken',
      'Niet uitvoeren.',
      null,
    )
    st().setTicket({
      incident: null,
      who: c.victim,
      what: 'Phishing, postvak overgenomen.',
      when: '10:32 UTC',
      where: 'OfficeActivity',
      impact: 'Postvak ingezien.',
      nextStep: 'Crediteuren gewaarschuwd.',
    })
    st().saveTicket()
    const done = tourProgress(steps, st().journal)
    expect(done.every(Boolean), JSON.stringify(done)).toBe(true)
    // every task fits the footer line: short enough to read at a glance
    for (const t of steps) expect(t.task.length, t.task).toBeLessThanOrEqual(160)
  })

  it('IT refuses what cannot be done: a session of an outside sender, an unknown account, blocking our own address', () => {
    const s = session('vrijdag-01', '2a')
    const p = play(s)
    const c = s.run!.cast
    p.at(14)
    p.triage()
    const bec = p.incidentOf('Inbox rule', c.victimSam)!
    p.it('revoke', `no-reply@${c.lookalike}`, bec.number)
    p.it('inbox-rule', 'nobody.here', bec.number)
    p.it('block-sender', c.victim, bec.number)
    p.at(30)
    const said = p.chat('servicedesk').map((m) => m.text)
    expect(said.some((t) => t.includes('geen account van ons'))).toBe(true)
    expect(said.some((t) => t.includes('Ik vind geen account nobody.here'))).toBe(true)
    expect(said.some((t) => t.includes('een van onze eigen adressen'))).toBe(true)
    // and nothing claims it was done
    expect(said.some((t) => t.includes(`no-reply@${c.lookalike} is uitgevoerd`))).toBe(false)
  })

  it('IT knows admin and service accounts, with or without the domain', () => {
    const s = session('vrijdag-01', '2a')
    const p = play(s)
    const c = s.run!.cast
    const admin = s.dataset.world.employees.find((e) => e.adminAccount)!.adminAccount!
    p.at(14)
    p.triage()
    const bec = p.incidentOf('Inbox rule', c.victimSam)!
    p.it('revoke', admin, bec.number)
    p.it('revoke', `${admin}@noordkabel.example`, bec.number)
    p.it('revoke', 'svc_backup', bec.number)
    p.at(30)
    const said = p.chat('servicedesk').map((m) => m.text)
    expect(said.some((t) => t.includes('Ik vind geen account'))).toBe(false)
    expect(said.some((t) => t.includes(`voor ${admin}: opgepakt`))).toBe(true)
  })

  it('revoking in time stops the fake change, even without a word to crediteuren', () => {
    const s = session('vrijdag-06', '2a')
    const p = play(s)
    const c = s.run!.cast
    p.at(14)
    p.triage()
    const bec = p.incidentOf('Inbox rule', c.victimSam)!
    p.it('revoke', c.victimSam, bec.number)
    p.it('inbox-rule', c.victim, bec.number)
    p.at(200)
    st().setHandover({ open: '-', done: '-', pending: '-', first: '-' })
    st().submitHandover()
    const g = gradeFromStore(st())!
    const ids = g.consequences.map((x) => x.id)
    expect(ids).not.toContain('payment-gone')
    expect(ids).not.toContain('still-in')
    expect(g.attack.find((a) => a.id === 'fraud-mail')?.prevented?.text).toContain('50173')
    // the warning is still part of the job
    expect(g.correctness.items.find((i) => i.id === 'warn-ap')?.ok).toBe(false)
  })

  it('a warning before the fake arrives gets an honest answer, and the clerk reports it when it comes', () => {
    const s = session('vrijdag-06', '1')
    const p = play(s)
    const c = s.run!.cast
    p.at(5)
    st().sendMail(
      ['crediteuren@noordkabel.example'],
      'Let op met rekeningwijzigingen',
      'Postvak overgenomen.',
      null,
    )
    p.at(12)
    const early = st().mails.find((m) => m.subject === 'RE: Let op met rekeningwijzigingen')
    expect(early?.body).toContain('Er ligt nu geen wijziging')
    expect(early?.body).not.toContain('staat stil')
    // nobody revoked: the fake goes out at 13:34 and the warned clerk sends it on
    p.at(45)
    const fw = st().mails.find((m) => m.subject.startsWith('FW: Fiberwerken'))
    expect(fw?.fromName).toBe(c.apClerkName)
    expect(fw?.body).toContain(c.fraudIban)
    // a warning after it arrived gets the other answer
    st().sendMail(
      [s.dataset.world.employeeByUpn.get(c.apClerk)!.email],
      'Niet uitvoeren',
      'Niet doen.',
      null,
    )
    p.at(55)
    expect(st().mails.find((m) => m.subject === 'RE: Niet uitvoeren')?.body).toContain('staat stil')
  })

  it('IT acts on a request without an incident, and the servicedesk calls the user back', () => {
    const s = session('vrijdag-06', '2b')
    const p = play(s)
    const c = s.run!.cast
    p.at(5)
    st().setChannel('servicedesk')
    st().sendChat('', {
      kind: 'it-request',
      incident: 0,
      subtype: 'block-sender',
      target: c.lookalike,
      text: '',
    })
    st().sendChat(`Heeft ${c.clicker3Name} op die pagina iets ingevuld?`, null)
    p.at(20)
    const said = p.chat('servicedesk').map((m) => m.text)
    expect(said.some((t) => t.includes('graag het incidentnummer'))).toBe(false)
    expect(said.some((t) => t.includes('servicedeskticket'))).toBe(true)
    expect(said.some((t) => t.includes(`${c.clicker3Name} teruggebeld`))).toBe(true)
    expect(said.some((t) => t.startsWith('Niets bijzonders'))).toBe(false)
    // the colleague who took the call is the one who calls back
    const msgs = p.chat('servicedesk')
    const call = msgs.find((m) => m.text.includes('belt:'))
    const back = msgs.find((m) => m.text.includes('teruggebeld'))
    expect(back?.from).toBe(call?.from)
  })

  it('revoking after the fake went out does not take it back: the money goes without a warning', () => {
    const s = session('vrijdag-06', '2a')
    const p = play(s)
    const c = s.run!.cast
    p.at(40)
    p.triage()
    const bec = p.incidentOf('Inbox rule', c.victimSam)!
    p.it('revoke', c.victimSam, bec.number)
    p.it('inbox-rule', c.victim, bec.number)
    p.at(200)
    st().setHandover({ open: '-', done: '-', pending: '-', first: '-' })
    st().submitHandover()
    const ids = gradeFromStore(st())!.consequences.map((x) => x.id)
    expect(ids).toContain('payment-gone')
    expect(ids).not.toContain('still-in')
    expect(ids).not.toContain('rule-stays')
  })

  for (const seed of seeds('vrijdag', ['vrijdag-04']))
    it(`a hasty analyst closes the rule as noise and the money goes (${seed})`, () => {
      const s = session(seed, '2a')
      const p = play(s)
      const c = s.run!.cast
      p.at(14)
      p.triage()
      const bec = p.incidentOf('Inbox rule', c.victimSam)!
      st().closeIncident(
        bec.number,
        'FalsePositive',
        'IncorrectAlertLogic',
        'eigen regel van de gebruiker',
      )
      // and resets the colleague with the honest rule, to be safe
      p.at(130)
      p.triage()
      const own = p.incidentOf('Inbox rule', c.ruleMakerSam)!
      p.it('revoke', c.ruleMaker, own.number)
      p.at(200)
      st().setHandover({ open: '-', done: '-', pending: '-', first: '-' })
      st().submitHandover()
      const g = gradeFromStore(st())!
      expect(g.consequences.map((x) => x.id).sort()).toEqual(
        ['maker-reset', 'payment-gone', 'rule-stays', 'still-in'].sort(),
      )
      expect(g.consequences.find((x) => x.id === 'payment-gone')!.text).toContain(c.fraudIban)
      noteScore(g.total)
      expect(g.total).toBeLessThan(40)
    })

  it('the NK-013 query finds the mailbox of every NK-013 alert', () => {
    const s = session('vrijdag-01', '2a')
    const now = s.options.shiftStart + 90 * MINUTE
    s.dataset.ensure(now)
    const rule = ALL_RULES.find((r) => r.id === 'NK-013')!
    const q = (text: string) => runQuery(text, { dataset: s.dataset, now }).rows
    const alerted = new Set(
      q(`SecurityAlert | where AlertName == "${rule.name}" | project CompromisedEntity`).map((r) =>
        String(r.CompromisedEntity).toLowerCase(),
      ),
    )
    expect(alerted.size).toBeGreaterThan(0)
    const found = new Set(
      q(rule.query.replace('ago(2h)', 'ago(7d)')).map((r) => String(r.UserId).toLowerCase()),
    )
    for (const upn of alerted) expect(found.has(upn), upn).toBe(true)
  })
})
