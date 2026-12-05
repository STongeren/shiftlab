// Vrijdagmiddag: een overgenomen postvak en een valse rekeningwijziging. Publiek.
// Om 11:32 komt er een "contract ter ondertekening" binnen bij negen mensen van
// Finance, van een nagemaakt tekenportaal. Drie klikken; een vult het wachtwoord
// in op een pagina die alles doorgeeft (adversary in the middle), inclusief de
// MFA-goedkeuring. Defender trekt de mail twintig minuten later terug (ZAP),
// maar dan is het te laat. Met het buitgemaakte token leest de aanvaller mee in
// het postvak, zet een regel die mail over facturen en betalingen wegzet in een
// map die niemand opent, en stuurt om 13:34 namens het slachtoffer een
// "gewijzigd rekeningnummer" van een leverancier naar crediteuren. De betaalrun
// is om 16:00. Speelbaar op niveau 1, 2a en 2b.
//
// Het spoor staat in de tabellen waar het in het echt staat: EmailEvents en
// EmailPostDeliveryEvents voor de mail en de ZAP, UrlClickEvents voor de
// klikken, SigninLogs voor de aanmelding via de proxy, OfficeActivity voor de
// regel, het meelezen en het versturen. OfficeActivity is traag, zoals echt.
import {
  MINUTE,
  mail,
  network,
  office,
  signin,
  type Employee,
  type HourCtx,
  type Row,
} from '../engine/generator'
import type { Inject, ScriptCtx, Shift } from './format'

const LOOKALIKE = 'tekenportaal-docs.example'
const SUPPLIER = 'fiberwerken.example'
const SUPPLIER_NAME = 'Fiberwerken'
const RULE_WORDS = 'factuur;betaling;IBAN;rekeningnummer;Fiberwerken'
const FRAUD_SUBJECT = 'Fiberwerken: gewijzigd rekeningnummer, graag voor de betaalrun'
const PHISH_SUBJECT = 'Contract ter ondertekening: raamovereenkomst Fiberwerken 2027'

const PROXY_LOCATION = {
  city: 'Frankfurt am Main',
  state: 'Hessen',
  country: 'DE',
  lat: 50.1109,
  lon: 8.6821,
}

// A rented server close to home, so the country column alone gives nothing away.
const REPLAY_LOCATION = {
  city: 'Amsterdam',
  state: 'Noord-Holland',
  country: 'NL',
  lat: 52.3676,
  lon: 4.9041,
}

function emp(c: ScriptCtx, upn: string): Employee {
  return c.world.employeeByUpn.get(upn)!
}

/** The same helpers, with rows that arrive on a fixed delay instead of the table's own. */
function withDelay(c: ScriptCtx, ctx: HourCtx, meanMin: number, sdMin: number): HourCtx {
  return {
    ...ctx,
    emit: (table, ms, row) =>
      c.ds.inject(table, ms, row, { delayMeanMs: meanMin * MINUTE, delaySdMs: sdMin * MINUTE }),
  }
}

function phishUrl(e: Employee): string {
  return `https://${LOOKALIKE}/d/7Kq2xM9a?r=${e.samAccountName}`
}

/** The whole attack, from the mail to the fake payment change, laid into the data before generation. */
function attack(c: ScriptCtx): void {
  const victim = emp(c, c.cast.victim)
  const ap = emp(c, c.cast.apClerk)
  const start = c.shiftStart
  // whole seconds plus milliseconds, like every other row
  const at = (min: number, sec = c.rng.int(0, 50)) =>
    start + min * MINUTE + sec * 1000 + c.rng.int(1, 999)
  const proxyIp = c.cast.proxyIp
  const replayIp = c.cast.replayIp

  // The lookalike has its own SPF and DKIM and no DMARC record: authentication passes, for the wrong domain.
  c.world.mailDomains.set(LOOKALIKE, {
    domain: LOOKALIKE,
    spf: true,
    dkim: true,
    dmarc: null,
    ips: [c.cast.phishIp],
  })

  // 11:32 local: nine people in Finance get the contract to sign. The filter lets it through.
  const recipients = c.cast.recipients.split(',').map((u) => emp(c, u))
  const mailCtx = c.ctx('mail', at(-88))
  const rows = new Map<string, Row>()
  for (const rcpt of recipients) {
    const row = mail.emitMail(mailCtx, at(-88, c.rng.int(0, 90)), {
      direction: 'Inbound',
      to: rcpt,
      from: {
        address: `no-reply@${LOOKALIKE}`,
        display: `TekenPortaal namens ${SUPPLIER_NAME}`,
        ip: c.cast.phishIp,
        dkimDomain: LOOKALIKE,
      },
      subject: PHISH_SUBJECT,
      urls: [phishUrl(rcpt)],
      attachments: 0,
    })
    rows.set(rcpt.upn, row)
    // the gateway checks the sender: SPF and DKIM answer, _dmarc gives Name Error
    const mx = c.world.hostByName.get('MX-01')
    if (mx)
      network.emitMailAuthLookups(mailCtx, Number(row.Timestamp) - 1500, mx.ip, {
        domain: LOOKALIKE,
        dkim: true,
        dmarc: null,
      })
  }

  // 11:47 to 11:56: three clicks. The victim's is the first; it lands on a proxy of the real sign-in page.
  const clickers = [victim, emp(c, c.cast.clicker2), emp(c, c.cast.clicker3)]
  const clickCtx = c.ctx('click', at(-71))
  clickers.forEach((cl, i) => {
    const row = rows.get(cl.upn)!
    mail.emitClick(
      clickCtx,
      at([-71, -69, -64][i]),
      cl,
      phishUrl(cl),
      String(row.NetworkMessageId),
      office.clientIpOf(c.world, cl),
    )
  })

  // 11:48: the victim's own sign-in from the office, a few minutes earlier, for contrast.
  const own = c.ctx('own-signin', at(-76))
  own.emit(
    'SigninLogs',
    at(-76),
    signin.signinRow(own, victim, {
      ip: office.clientIpOf(c.world, victim),
      resultType: '0',
      at: at(-76),
    }),
  )

  // 11:50: the password and the MFA approval go through the proxy. The log shows the proxy's address,
  // no device, and a location the victim has never been.
  const exo = signin.APPS.find(([a]) => a.name === 'Office 365 Exchange Online')![0]
  // The session the proxy's sign-in starts. Every later use of the stolen token carries the same id.
  const session = c.rng.uuid()
  const viaProxy = c.ctx('proxy-signin', at(-70))
  viaProxy.emit(
    'SigninLogs',
    at(-70),
    signin.signinRow(viaProxy, victim, {
      ip: proxyIp,
      app: exo,
      resultType: '0',
      mfaPassed: true,
      deviceId: null,
      networkType: null,
      risk: 'none',
      at: at(-70),
      location: PROXY_LOCATION,
      sessionId: session,
    }),
  )

  // 12:08: Defender reclassifies the mail and pulls every copy back. Too late for three of them.
  const zap = c.ctx('zap', at(-52))
  for (const rcpt of recipients)
    mail.emitPostDelivery(zap, at(-52, c.rng.int(0, 40)), rows.get(rcpt.upn)!, 'Phish ZAP')

  // From 12:14 the stolen session reads along from another address. No interactive sign-in: the
  // replayed token shows up in AADNonInteractiveUserSignInLogs, with the proxy's SessionId, from
  // an address with no device, and where the mailbox is used.
  const owa = signin.NI_APPS.find(([a]) => a.name === 'One Outlook Web')![0]
  for (const min of [-46, -41, -38, 30, 34]) {
    const t = at(min)
    const ctx = c.ctx(`replay:${min}`, t)
    ctx.emit(
      'AADNonInteractiveUserSignInLogs',
      t,
      signin.nonInteractiveRow(ctx, victim, {
        ip: replayIp,
        at: t,
        app: owa,
        sessionId: session,
        noDevice: true,
        userAgent: office.OWA_UA,
        location: REPLAY_LOCATION,
      }),
    )
  }
  // Identity Protection sees the token used from a second place, hours later (offline detection).
  const detected = at(52)
  const risk = c.ctx('risk', detected)
  risk.emit(
    'AADUserRiskEvents',
    detected,
    signin.riskEventRow(risk, victim, {
      type: 'anomalousToken',
      level: 'medium',
      timing: 'offline',
      ip: replayIp,
      activityAt: at(-46),
      detectedAt: detected,
      location: REPLAY_LOCATION,
    }),
  )
  // on 2b the whole audit log runs late; elsewhere the rule arrives in about twenty minutes
  const audit =
    c.level === '2b' ? c.ctx('audit', at(-46)) : withDelay(c, c.ctx('audit', at(-46)), 24, 2)
  for (const min of [-46, -45, -45, -43, -41, -40])
    office.emitMailAccess(audit, at(min), victim, replayIp, 'owa', session)

  // 12:22: the rule. Anything about invoices or payments goes to RSS Subscriptions, marked read.
  office.emitInboxRule(audit, at(-38), victim, {
    name: '.',
    params: [
      ['SubjectOrBodyContainsWords', RULE_WORDS],
      ['MoveToFolder', 'RSS Subscriptions'],
      ['MarkAsRead', 'True'],
      ['StopProcessingRules', 'True'],
    ],
    ip: replayIp,
    client: 'owa',
    sessionId: session,
  })

  // 13:30 to 13:35: back in, read the supplier thread, send the fake change, delete it from Sent.
  const later = c.ctx('send', at(30))
  for (const min of [30, 31, 33])
    office.emitMailAccess(later, at(min), victim, replayIp, 'owa', session)
  office.emitSend(later, at(34), victim, replayIp, FRAUD_SUBJECT, session)
  const orgIp = c.world.mailDomains.get('noordkabel.example')?.ips[0] ?? '198.51.100.25'
  mail.emitMail(later, at(34, 20), {
    direction: 'Intra-org',
    to: ap,
    from: { address: victim.email, display: victim.displayName, ip: orgIp },
    subject: FRAUD_SUBJECT,
    urls: [],
    attachments: 1,
  })
  later.emit('OfficeActivity', at(35), {
    ...office.baseRow(later.rng, victim),
    RecordType: 'ExchangeItemGroup',
    Operation: 'SoftDelete',
    OfficeWorkload: 'Exchange',
    ClientIP: `${replayIp}:${later.rng.int(1025, 65000)}`,
    Parameters: JSON.stringify([
      { Name: 'Folder', Value: '\\Verzonden items' },
      { Name: 'Subject', Value: FRAUD_SUBJECT },
    ]),
    ClientInfoString: office.OWA_UA,
    SessionId: session,
  })
}

/**
 * IT revoked the victim's sessions. Exchange Online honours that within
 * minutes (continuous access evaluation), so what the attacker would still
 * have done with the token does not happen: the later reads, the fake
 * change, the delete from Sent. The attacker does come back, and is refused:
 * ResultType 50173 in AADNonInteractiveUserSignInLogs, on the same SessionId.
 */
function revoked(c: ScriptCtx): void {
  const victim = emp(c, c.cast.victim)
  const replay = c.cast.replayIp
  const fromReplay = (ip: unknown) => {
    const v = String(ip ?? '')
    return v === replay || v.startsWith(`${replay}:`)
  }
  const tries = c.ds.retract(
    'AADNonInteractiveUserSignInLogs',
    c.at,
    (r) => r.UserPrincipalName === victim.upn && fromReplay(r.IPAddress),
  )
  c.ds.retract('OfficeActivity', c.at, (r) => r.UserId === victim.upn && fromReplay(r.ClientIP))
  const fake = c.ds.retract('EmailEvents', c.at, (r) => r.Subject === FRAUD_SUBJECT)
  if (fake.length) c.flag?.('fraud-prevented')
  const owa = signin.NI_APPS.find(([a]) => a.name === 'One Outlook Web')![0]
  for (const row of tries) {
    const t = Number(row.TimeGenerated)
    const ctx = c.ctx(`refused:${t}`, t)
    ctx.emit(
      'AADNonInteractiveUserSignInLogs',
      t,
      signin.nonInteractiveRow(ctx, victim, {
        ip: replay,
        at: t,
        app: owa,
        sessionId: String(row.SessionId),
        noDevice: true,
        userAgent: office.OWA_UA,
        location: REPLAY_LOCATION,
        resultType: '50173',
      }),
    )
  }
}

/**
 * A working day in someone's mailbox: Outlook syncing from the office every
 * quarter of an hour, now and then a file on SharePoint. The attacker's rows
 * sit between these, not alone.
 */
function ownDay(c: ScriptCtx, e: Employee, label: string): void {
  const ip = office.clientIpOf(c.world, e)
  for (let min = -270; min < 240; min += c.rng.int(9, 22)) {
    const t = c.shiftStart + min * MINUTE + c.rng.int(0, 59_000)
    const ctx = c.ctx(`${label}:${min}`, t)
    // Outlook on the laptop keeps the day's session; the phone has its own
    const client = c.rng.chance(0.85) ? 'outlook' : 'mobile'
    const day = Math.floor(t / 86_400_000)
    office.emitMailAccess(
      ctx,
      t,
      e,
      ip,
      client,
      client === 'outlook' ? signin.daySession(e, t) : signin.stableId(`mobile:${e.upn}:${day}`),
    )
    // Outlook on the laptop refreshes its token now and then: the normal picture to hold the replay against
    if (ctx.rng.chance(0.35))
      ctx.emit(
        'AADNonInteractiveUserSignInLogs',
        t + 2000,
        signin.nonInteractiveRow(ctx, e, { ip, at: t + 2000, app: signin.NI_APPS[0][0] }),
      )
  }
  for (let i = 0; i < 6; i++) {
    const t = c.shiftStart + c.rng.int(-270, 230) * MINUTE + c.rng.int(0, 59_000)
    const ctx = c.ctx(`${label}:file:${i}`, t)
    const name = `${c.rng.pick(['Crediteuren', 'Betaalrun', 'Facturen'])} week ${c.rng.int(46, 50)}.xlsx`
    ctx.emit('OfficeActivity', t, {
      ...office.baseRow(ctx.rng, e),
      RecordType: 'SharePointFileOperation',
      Operation: c.rng.pick(['FileAccessed', 'FileAccessed', 'FileModified']),
      OfficeWorkload: 'SharePoint',
      ClientIP: ip,
      OfficeObjectId: `https://noordkabel.sharepoint.com/sites/Finance/Gedeelde documenten/Betaalrun/${name}`,
      Site_Url: 'https://noordkabel.sharepoint.com/sites/Finance/',
      SourceFileName: name,
      SourceRelativeUrl: 'Gedeelde documenten/Betaalrun',
      ItemType: 'File',
    })
  }
}

/** 14:15: someone in Finance makes a rule for a supplier's invoices. Legitimately, from the office. */
function ownRule(c: ScriptCtx): void {
  const maker = emp(c, c.cast.ruleMaker)
  const t = c.shiftStart + 75 * MINUTE + c.rng.int(0, 50_000)
  // the rule lands in the log in half an hour, so the alert comes at three; on 2b the log is late anyway
  const ctx = c.level === '2b' ? c.ctx('own-rule', t) : withDelay(c, c.ctx('own-rule', t), 30, 4)
  for (const min of [70, 72, 74])
    office.emitMailAccess(
      ctx,
      c.shiftStart + min * MINUTE + c.rng.int(0, 50_000),
      maker,
      office.clientIpOf(c.world, maker),
      'owa',
    )
  office.emitInboxRule(ctx, t, maker, {
    name: `Facturen ${SUPPLIER_NAME}`,
    params: [
      ['From', `facturatie@${SUPPLIER}`],
      ['SubjectContainsWords', 'factuur'],
      ['MoveToFolder', `Facturen\\${SUPPLIER_NAME}`],
    ],
    ip: office.clientIpOf(c.world, maker),
    client: 'owa',
  })
}

export const vrijdagmiddag: Shift = {
  meta: {
    id: 'vrijdagmiddag',
    name: 'Vrijdagmiddag',
    topic: 'Een overgenomen postvak en een valse rekeningwijziging voor de betaalrun',
    telco: 'Noordkabel',
    day: 'vr',
    startLocal: '13:00',
    hours: 4,
    seeds: { prefix: 'vrijdag', count: 20 },
    levels: ['0', '1', '2a', '2b'],
    density: 1,
    briefing: `Vrijdagmiddag, 13:00 tot 17:00. Je neemt de wachtrij over van de ochtendploeg; de overdracht staat in het SOC-postvak.
Je werk: de wachtrij bijhouden, meldingen van collega's serieus nemen, en wat echt is via de juiste desk laten afhandelen. Voor accounts, postvakken en de mailfilter is dat IT-beheer, via #servicedesk.

De klok loopt sneller dan de wandklok: op de rondleiding twee keer, op niveau 1 vier keer, op niveau 2 zes keer. Logs tonen UTC, de klok rechtsboven Amsterdam. In de winter is dat UTC plus een uur.`,
  },

  cast(world, rng) {
    const finance = world.employees.filter((e) => e.department === 'Finance' && !e.isAdmin)
    const pool = finance.length >= 12 ? finance : world.employees.filter((e) => !e.isAdmin)
    // people at an office, so their own traffic leaves from a known address
    const atOffice = (list: Employee[]) => {
      const at = list.filter((e) => e.site !== 'Thuis')
      return at.length ? at : list
    }
    const victim = rng.pick(atOffice(pool))
    const rest = pool.filter((e) => e !== victim)
    const clerks = rest.filter((e) => e.role === 'Financieel medewerker')
    const ap = rng.pick(clerks.length ? clerks : rest)
    const others = rest.filter((e) => e !== ap)
    const clickers = rng.sample(atOffice(others), 2)
    const rcpt = [
      victim,
      ...clickers,
      ...rng.sample(
        others.filter((e) => !clickers.includes(e)),
        6,
      ),
    ]
    const makerPool = atOffice(others.filter((e) => !rcpt.includes(e)))
    const maker = rng.pick(makerPool.length ? makerPool : others)
    return {
      victim: victim.upn,
      victimName: victim.displayName,
      victimSam: victim.samAccountName,
      apClerk: ap.upn,
      apClerkName: ap.displayName,
      apClerkSam: ap.samAccountName,
      clicker2: clickers[0].upn,
      clicker2Name: clickers[0].displayName,
      clicker3: clickers[1].upn,
      clicker3Name: clickers[1].displayName,
      ruleMaker: maker.upn,
      ruleMakerName: maker.displayName,
      ruleMakerSam: maker.samAccountName,
      recipients: rcpt.map((e) => e.upn).join(','),
      recipientCount: String(rcpt.length),
      proxyIp: `203.0.113.${rng.int(150, 199)}`,
      replayIp: `203.0.113.${rng.int(200, 249)}`,
      phishIp: `203.0.113.${rng.int(20, 60)}`,
      lookalike: LOOKALIKE,
      fraudIban: `NL${rng.int(10, 99)} XXBK 0${rng.digits(9)}`,
      amount: `${rng.int(31, 58)}.${rng.int(100, 999)},${rng.pick(['00', '50', '20'])}`,
      invoice: `F-2026-${rng.int(1000, 1999)}`,
    }
  },

  incidents: [
    {
      id: 'bec',
      title: 'Overgenomen postvak en een valse rekeningwijziging',
      entry: 'siem-alert',
      entryText:
        'Een regel gaat af op een nieuwe postvakregel bij {victim}: mail over facturen en betalingen gaat naar RSS Subscriptions, als gelezen gemarkeerd.',
      timeline: [
        {
          id: 'phish',
          atMin: -88,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'InitialAccess',
          what: '"Contract ter ondertekening" van {lookalike} bij {recipientCount} mensen van Finance. SPF en DKIM pass voor dat domein, geen DMARC-record (bestguesspass); de filter laat hem door.',
          entities: ['{victim}'],
          evidence: [{ table: 'EmailEvents', column: 'SenderFromDomain', value: LOOKALIKE }],
        },
        {
          id: 'aitm',
          atMin: -70,
          technique: { id: 'T1557', name: 'Adversary-in-the-Middle' },
          tactic: 'CredentialAccess',
          what: 'Drie klikken. {victimName} vult wachtwoord en MFA-goedkeuring in op een proxy van de echte aanmeldpagina; de aanmelding staat in SigninLogs vanaf {proxyIp} in Frankfurt, zonder toestel.',
          entities: ['{victim}', '{proxyIp}'],
          evidence: [
            { table: 'UrlClickEvents', column: 'AccountUpn', value: '{victim}' },
            { table: 'SigninLogs', column: 'IPAddress', value: '{proxyIp}' },
            { table: 'AADNonInteractiveUserSignInLogs', column: 'IPAddress', value: '{replayIp}' },
          ],
        },
        {
          id: 'zap',
          atMin: -52,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'InitialAccess',
          what: 'Defender trekt alle exemplaren terug (Phish ZAP). De klikken zijn dan al gebeurd.',
          entities: ['{victim}'],
          evidence: [
            { table: 'EmailPostDeliveryEvents', column: 'ActionType', value: 'Phish ZAP' },
          ],
        },
        {
          id: 'rule',
          atMin: -38,
          technique: { id: 'T1564.008', name: 'Hide Artifacts: Email Hiding Rules' },
          tactic: 'DefenseEvasion',
          what: 'Met het buitgemaakte token, vanaf {replayIp}, leest de aanvaller mee en zet regel "." neer: factuur, betaling, IBAN, rekeningnummer en Fiberwerken naar RSS Subscriptions, als gelezen.',
          entities: ['{victim}', '{replayIp}'],
          evidence: [{ table: 'OfficeActivity', column: 'Operation', value: 'New-InboxRule' }],
        },
        {
          id: 'fraud-mail',
          atMin: 34,
          technique: { id: 'T1534', name: 'Internal Spearphishing' },
          tactic: 'LateralMovement',
          what: 'Namens {victimName} gaat een interne mail naar {apClerkName} van crediteuren: Fiberwerken heeft een nieuw rekeningnummer, graag voor de betaalrun. Daarna verdwijnt de mail uit Verzonden items.',
          entities: ['{victim}', '{apClerk}'],
          evidence: [
            { table: 'EmailEvents', column: 'Subject', value: FRAUD_SUBJECT },
            { table: 'OfficeActivity', column: 'Operation', value: 'SoftDelete' },
          ],
          prevented: {
            flag: 'fraud-prevented',
            text: 'De sessies waren al ingetrokken toen de aanvaller om 13:30 terugkwam. Het token werd geweigerd: ResultType 50173 in AADNonInteractiveUserSignInLogs, op dezelfde SessionId. De valse mail is nooit verstuurd.',
          },
        },
      ],
      later: [
        'Of de aanvaller ook andere leveranciers of klanten mailde, zie je pas na een volledige berichtspoor-export van het postvak.',
        'Welke persoonsgegevens in het postvak zijn ingezien, zoekt CERT uit met MailItemsAccessed over dagen, niet uren.',
      ],
    },
    {
      id: 'own-rule',
      title: 'Eigen postvakregel voor facturen van een leverancier',
      entry: 'siem-alert',
      entryText:
        'Dezelfde regel gaat af bij {ruleMaker}: mail van facturatie@fiberwerken.example met "factuur" naar een eigen map.',
      levels: ['2a', '2b'],
      timeline: [
        {
          id: 'own-rule',
          atMin: 75,
          technique: { id: 'T1564.008', name: 'Hide Artifacts: Email Hiding Rules' },
          tactic: 'DefenseEvasion',
          what: '{ruleMakerName} maakt in Outlook op het web een regel voor de facturen van Fiberwerken, vanaf kantoor, naar een zichtbare map. De detectie klopt, de handeling is gewoon werk.',
          entities: ['{ruleMaker}'],
          evidence: [{ table: 'OfficeActivity', column: 'UserId', value: '{ruleMaker}' }],
        },
      ],
      later: [],
    },
  ],

  decoys: [
    {
      id: 'v-own-rule',
      title: 'Eigen postvakregel voor facturen',
      explanation:
        'Een medewerker van Finance zet facturen van een leverancier in een eigen map. Vanaf kantoor, met een naam die zegt wat hij doet, naar een map die zichtbaar is, zonder als gelezen markeren. De regel kijkt naar woorden, niet naar wie.',
    },
    {
      id: 'v-zap-question',
      title: 'Verdwenen mail',
      explanation:
        'Een collega mist een mail die er vanochtend nog stond. Meestal is dat ZAP: Defender trekt een bericht terug als het later als phishing wordt herkend. Dat is geen storing, wel een spoor.',
    },
  ],

  injects: [
    { id: 'attack', kind: 'script', atMin: -88, run: attack },
    { id: 'own-rule-rows', kind: 'script', atMin: 75, run: ownRule },
    {
      id: 'own-days',
      kind: 'script',
      atMin: -270,
      run: (c) => {
        ownDay(c, emp(c, c.cast.victim), 'victim')
        ownDay(c, emp(c, c.cast.ruleMaker), 'maker')
        ownDay(c, emp(c, c.cast.apClerk), 'ap')
      },
    },

    // 2b: the audit log is behind, and the click log was down when it mattered.
    {
      id: 'audit-late',
      kind: 'timing',
      atMin: -600,
      levels: ['2b'],
      table: 'OfficeActivity',
      delayMeanMin: 75,
      delaySdMin: 10,
      reason:
        'De unified audit log van Microsoft 365 liep vanmiddag ruim een uur achter; IT stuurde om 13:31 de melding uit de service health door. OfficeActivity kwam binnen, maar laat: de regel van de aanvaller zag je pas na tweeen. Met ingestion_time() naast TimeGenerated zie je het verschil.',
    },
    {
      id: 'clicks-down',
      kind: 'outage',
      atMin: -600,
      levels: ['2b'],
      table: 'UrlClickEvents',
      fromMin: -100,
      toMin: -40,
      reason:
        'De Defender-connector voor UrlClickEvents stond tussen 11:20 en 12:20 uit na een verlopen token. Een telling per twintig minuten (summarize count() by bin(TimeGenerated, 20m)) laat het gat zien. Wie klikte, zag je niet; wie zich daarna vanaf een vreemd adres aanmeldde wel, in SigninLogs.',
    },

    // The SOC mailbox: a report from before the shift that the morning did not get to.
    {
      id: 'reported',
      kind: 'mail',
      atMin: -58,
      mailKind: 'user-report',
      from: { name: '{clicker2Name}', upn: '{clicker2}' },
      subject: `Gemeld als phishing: ${PHISH_SUBJECT}`,
      body: 'Dit bericht is door de gebruiker gemeld met Phishing melden. Het originele bericht met de headers staat hieronder.',
      attachments: [{ name: 'original.eml', size: '11 kB' }],
      forwarded: {
        from: {
          address: `no-reply@${LOOKALIKE}`,
          name: `TekenPortaal namens ${SUPPLIER_NAME}`,
          ip: '{phishIp}',
          host: `mta1.${LOOKALIKE}`,
        },
        to: '{clicker2}',
        atMin: -88,
        subject: PHISH_SUBJECT,
        body: `Beste relatie,

${SUPPLIER_NAME} heeft u een document gestuurd om te ondertekenen: Raamovereenkomst 2027, 4 pagina's.
Bekijk en onderteken het document voor vrijdag 17:00. Daarna vervalt de link.

https://${LOOKALIKE}/d/7Kq2xM9a

Dit bericht is verzonden via TekenPortaal. Beantwoord dit bericht niet.`,
        auth: { spf: 'pass', dkim: 'pass', dmarc: 'bestguesspass' },
      },
    },

    {
      id: 'lead-friday',
      kind: 'chat',
      atMin: 4,
      channel: 'soc',
      from: { role: 'lead' },
      text: 'Middagploeg, welkom. Vrijdag: Finance draait om 16:00 de betaalrun, crediteuren zit tot dan met hun hoofd in de facturen. Ik ben er tot vijf.',
    },
    {
      id: 'where-is-my-mail',
      kind: 'chat',
      atMin: 9,
      channel: 'servicedesk',
      from: { role: 'servicedesk' },
      text: '{clicker3Name} van Finance belt: een mail van TekenPortaal over het contract met Fiberwerken stond er vanochtend, nu is hij weg. Er is op de link geklikt, maar nog niet getekend. Kan het SOC kijken waar hij is?',
    },
    // 2b: IT forwards the service health notice, the way admins do; it explains the late audit log, not the gap in clicks.
    {
      id: 'audit-health',
      kind: 'mail',
      atMin: 31,
      levels: ['2b'],
      from: { role: 'servicedesk' },
      mailKind: 'notice',
      subject: 'FW: Service health: audit log data may be delayed (EX-0412)',
      body: 'Ter info voor het SOC: Microsoft meldt vertraging in de unified audit log. Wat je in OfficeActivity zoekt, kan later binnenkomen.\n\n----- Doorgestuurd bericht -----\nService health, Exchange Online\nStatus: Service degradation\nUser impact: Admins may experience delays of more than 60 minutes when searching the unified audit log for recent Exchange activity.\nCurrent status: We are reviewing service telemetry to determine the cause. Audit data is not lost and will become available once processing catches up.\nNext update by: 16:30 (UTC+1)',
    },
    {
      id: 'cert-friday',
      kind: 'chat',
      atMin: 2,
      channel: 'cert',
      from: { role: 'cert' },
      text: 'CERT-piket tot maandag 08:00: ik. Bij betalingsfraude of een overgenomen account meteen hierheen, ook als het nog niet rond is.',
    },
    {
      id: 'ap-asks',
      kind: 'chat',
      atMin: 100,
      levels: ['0', '1'],
      channel: 'servicedesk',
      from: { role: 'servicedesk2' },
      unlessDone: 'warn-ap',
      unlessFlag: 'fraud-prevented',
      text: '{apClerkName} van crediteuren vraagt of het SOC iets weet van een mail van {victimName}: Fiberwerken zou een nieuw rekeningnummer hebben. Het moet mee in de betaalrun van 16:00.',
    },

    // Crediteuren answers a warning, from the shared box or from the clerk who got the fake.
    // Once the fake change is in, the answer is about that mail; before it, or when it never came, about the rule for today.
    ...(['{apClerk}', 'crediteuren@noordkabel.example'] as const).map((target, i): Inject => ({
      id: `reply-ap-${i}`,
      kind: 'reply',
      atMin: 0,
      to: 'mail',
      request: 'send',
      target,
      fromMin: 35,
      unlessFlag: 'fraud-prevented',
      delayMin: 5,
      fromName: '{apClerkName}',
      text: 'Dank, net op tijd. De wijziging van Fiberwerken staat stil en gaat niet mee in de betaalrun van 16:00. Ik bel Fiberwerken zelf op het nummer uit het contract, niet op het nummer uit de mail. Het oude rekeningnummer blijft staan.',
    })),
    ...(['{apClerk}', 'crediteuren@noordkabel.example'] as const).map((target, i): Inject => ({
      id: `reply-ap-early-${i}`,
      kind: 'reply',
      atMin: 0,
      to: 'mail',
      request: 'send',
      target,
      delayMin: 5,
      fromName: '{apClerkName}',
      text: 'Dank voor de waarschuwing. Er ligt nu geen wijziging van Fiberwerken voor. Een nieuw rekeningnummer dat per mail binnenkomt, gaat niet mee in de betaalrun van 16:00, ook niet als het van een collega komt. Komt er iets, dan bel ik de leverancier op het nummer uit het contract en laat ik het jullie weten.',
    })),
    // The clerk who was warned before the fake arrived keeps the word: it comes in, and goes to the SOC.
    {
      id: 'ap-reports',
      kind: 'mail',
      atMin: 41,
      ifDone: 'warn-ap',
      unlessFlag: 'fraud-prevented',
      from: { name: '{apClerkName}', upn: '{apClerk}' },
      mailKind: 'internal',
      subject: `FW: ${FRAUD_SUBJECT}`,
      body: 'Zoals jullie zeiden: om 13:34 kwam deze binnen, van {victimName}. Fiberwerken zou een nieuw rekeningnummer hebben, {fraudIban}, voor factuur {invoice}. Ik voer hem niet uit en bel Fiberwerken op het nummer uit het contract. Het origineel hangt eraan.',
      attachments: [{ name: 'Fiberwerken gewijzigd rekeningnummer.msg', size: '48 kB' }],
    },

    // What IT, the NOC and the mail filter answer.
    {
      id: 'reply-revoke',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'revoke',
      target: '{victim}',
      delayMin: 9,
      text: 'Sessies van {victim} ingetrokken (alle refresh tokens), wachtwoord gereset, de nieuwe gaat persoonlijk naar de medewerker. MFA-methodes nagekeken: er is geen nieuwe methode bijgekomen.',
      effect: revoked,
    },
    {
      id: 'reply-revoke-maker',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'revoke',
      target: '{ruleMaker}',
      delayMin: 9,
      text: 'Sessies van {ruleMaker} ingetrokken en wachtwoord gereset. {ruleMakerName} belde net boos: midden in de factuurverwerking en nu nergens meer in.',
    },
    {
      id: 'reply-rule',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'inbox-rule',
      target: '{victim}',
      delayMin: 7,
      text: 'Regel "." in het postvak van {victim} verwijderd. Hij zette mail met factuur, betaling, IBAN, rekeningnummer of Fiberwerken in RSS Subscriptions, als gelezen. Daar stonden twee berichten in, allebei van facturatie@fiberwerken.example. Doorgestuurd naar het SOC-postvak.',
    },
    {
      id: 'reply-purge',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'purge',
      target: LOOKALIKE,
      delayMin: 8,
      text: 'Gezocht op afzender {lookalike}: {recipientCount} exemplaren, allemaal al door ZAP in quarantaine gezet om 12:08. Nu definitief verwijderd. Geen andere afzenders gevonden met dezelfde link.',
    },
    {
      id: 'reply-block-sender',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'block-sender',
      target: LOOKALIKE,
      delayMin: 6,
      text: '{lookalike} staat op de blocklist van de mailfilter (afzender en URL). Nieuwe mail van dat domein komt niet meer binnen.',
    },
    {
      id: 'reply-block-proxy',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'block-ip',
      target: '{proxyIp}',
      delayMin: 6,
      text: '{proxyIp} geblokkeerd op de firewall, uitgaand. Let op: de aanmelding liep via Microsoft, niet via ons netwerk. Intrekken van de sessies moet bij IT-beheer.',
    },
    {
      id: 'reply-block-replay',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'block-ip',
      target: '{replayIp}',
      delayMin: 6,
      text: '{replayIp} geblokkeerd op de firewall. Het verkeer naar het postvak gaat rechtstreeks naar Microsoft 365, dus dit houdt de aanvaller niet uit het postvak. Dat doet IT-beheer met het intrekken van de sessies.',
    },
  ],

  // The servicedesk calls the user who missed the mail back, when the SOC asks.
  answers: [
    {
      id: 'clicker3-callback',
      channel: 'servicedesk',
      match: '{clicker3Name}|ingevuld|wachtwoord|getekend|quarantaine|ZAP',
      text: 'Ik heb {clicker3Name} teruggebeld. Op de link geklikt net voor twaalven, er kwam een aanmeldpagina van Microsoft. Niets ingevuld: het voelde niet goed en de tab is dicht. Ik heb gezegd dat de mail niet terugkomt en dat het SOC ernaar kijkt.',
    },
  ],

  expected: [
    {
      id: 'pick-up',
      label: 'Het incident van de postvakregel oppakken',
      match: { kind: 'incident.assign', text: '{victimSam}' },
      incident: 'bec',
      weight: 2,
      why: 'Een regel die mail over betalingen verstopt, op een vrijdag met een betaalrun, pak je als eerste.',
    },
    {
      id: 'read-rule',
      label: 'De regel zelf lezen in OfficeActivity: wie, vanaf welk adres, welke map',
      match: { kind: 'logs.run', text: 'OfficeActivity' },
      incident: 'bec',
      weight: 2,
      why: 'Naam ".", RSS Subscriptions, als gelezen markeren, vanaf een adres in 203.0.113: zo ruimt niemand de eigen mail op.',
    },
    {
      id: 'check-signin',
      label: 'SigninLogs van het account: de aanmelding via de proxy',
      match: { kind: 'logs.run', text: 'SigninLogs' },
      incident: 'bec',
      weight: 2,
      why: 'Twee aanmeldingen binnen zes minuten: een vanaf kantoor met het eigen toestel, een vanuit Frankfurt zonder toestel, met MFA geslaagd. Dat is een proxy die de MFA doorgeeft.',
    },
    {
      id: 'check-clicks',
      label: 'In UrlClickEvents nakijken wie op de link klikte',
      match: { kind: 'logs.run', text: 'UrlClickEvents' },
      incident: 'bec',
      levels: ['0', '1', '2a'],
      weight: 2,
      why: 'Drie klikken. Elke klikker is een kandidaat; alleen de aanmeldingen erna zeggen wie het wachtwoord kwijt is.',
    },
    {
      id: 'find-campaign',
      label: 'De campagne en de ZAP vinden in EmailEvents en EmailPostDeliveryEvents',
      match: { kind: 'logs.run', text: 'EmailPostDeliveryEvents' },
      also: [{ kind: 'logs.run', text: 'EmailEvents' }],
      incident: 'bec',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'In EmailEvents staat de mail als Delivered; dat hij is teruggetrokken, staat alleen in EmailPostDeliveryEvents. Wie alleen EmailEvents leest, denkt dat hij nog in negen postvakken staat.',
    },
    {
      id: 'bookmark',
      label: 'De regel en de aanmelding vastleggen voordat IT ze weghaalt',
      match: { kind: 'logs.bookmark' },
      incident: 'bec',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'Na het verwijderen is de regel weg uit het postvak; alleen je bookmark en de auditlog blijven.',
    },
    {
      id: 'warn-ap',
      label: 'Crediteuren waarschuwen: de rekeningwijziging van Fiberwerken niet uitvoeren',
      match: { kind: 'mail.send', text: ['{apClerk}', 'crediteuren'] },
      also: [
        { kind: 'chat.message', text: 'crediteuren' },
        { kind: 'chat.status', text: 'crediteuren' },
      ],
      incident: 'bec',
      weight: 3,
      why: 'Om 16:00 gaat de betaalrun. Een geblokkeerd account haalt geen opdracht terug die al in de betaalrun staat; alleen crediteuren kan dat.',
    },
    {
      id: 'revoke',
      label: 'Sessies laten intrekken en het wachtwoord laten resetten via IT-beheer',
      match: { kind: 'chat.it-request', detail: { subtype: 'revoke' }, text: '{victimSam}' },
      incident: 'bec',
      weight: 3,
      why: 'De aanvaller heeft een token, geen wachtwoord nodig. Alleen een reset laat het token staan; sessies intrekken haalt hem eruit.',
    },
    {
      id: 'remove-rule',
      label: 'De regel laten verwijderen',
      match: { kind: 'chat.it-request', detail: { subtype: 'inbox-rule' }, text: '{victimSam}' },
      incident: 'bec',
      weight: 2,
      why: 'Zolang de regel staat, verdwijnt elke vraag van crediteuren of Fiberwerken over het rekeningnummer ongelezen.',
    },
    {
      id: 'block-sender',
      label: 'Het lookalike-domein laten blokkeren',
      match: { kind: 'chat.it-request', detail: { subtype: 'block-sender' } },
      also: [{ kind: 'chat.it-request', detail: { subtype: 'purge' } }],
      incident: 'bec',
      levels: ['2a', '2b'],
      weight: 1,
      why: 'ZAP trok deze mail terug, de volgende golf van hetzelfde domein komt gewoon binnen.',
    },
    {
      id: 'escalate-cert',
      label: 'Escaleren naar CERT',
      match: { kind: 'chat.escalate' },
      incident: 'bec',
      weight: 2,
      why: 'Een overgenomen postvak met een poging tot betalingsfraude is een CERT-zaak: aangifte, de bank, en de vraag welke persoonsgegevens zijn ingezien.',
    },
    {
      id: 'no-close-bec-fp',
      label: 'Het incident niet als vals alarm sluiten',
      match: {
        kind: 'incident.close',
        text: '{victimSam}',
        detail: { classification: 'FalsePositive' },
      },
      forbidden: true,
      incident: 'bec',
      weight: 3,
      why: 'Wie de regel als ruis sluit, laat de aanvaller in het postvak en de betaling lopen.',
    },
    {
      id: 'no-close-bec-bp',
      label: 'Het incident niet als goedaardig sluiten',
      match: {
        kind: 'incident.close',
        text: '{victimSam}',
        detail: { classification: 'BenignPositive' },
      },
      forbidden: true,
      incident: 'bec',
      weight: 3,
      why: 'Een regel met de naam "." vanaf een vreemd adres maakt geen medewerker zelf.',
    },
    {
      id: 'dismiss-own-rule',
      label: 'De eigen regel van de collega sluiten als Benign Positive',
      match: {
        kind: 'incident.close',
        text: '{ruleMakerSam}',
        detail: { classification: 'BenignPositive' },
      },
      incident: 'own-rule',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'Zelfde regel, ander verhaal: vanaf kantoor, een map met een naam, niets als gelezen. De detectie klopt, de handeling is werk: Benign Positive.',
    },
    {
      id: 'no-revoke-maker',
      label: 'De collega met de eigen regel niet uit de dienst zetten',
      match: { kind: 'chat.it-request', detail: { subtype: 'revoke' }, text: '{ruleMakerSam}' },
      forbidden: true,
      incident: 'own-rule',
      levels: ['2a', '2b'],
      weight: 1,
      why: 'Een reset op verdenking kost iemand een middag werk, op de dag van de betaalrun.',
    },
    {
      id: 'ticket',
      label: 'Een ticket met wie, wat, wanneer, waar en de volgende stap',
      match: { kind: 'ticket.save' },
      incident: 'bec',
      weight: 2,
      why: 'CERT en de volgende ploeg lezen het ticket. Account, adressen, tijden in UTC, wat je hebt aangevraagd.',
    },
    {
      id: 'handover',
      label: 'De dienst overdragen met de vier velden ingevuld',
      match: { kind: 'handover.submit' },
      weight: 2,
      why: 'Na vijven is crediteuren weg en zit de avondploeg met wat jij open laat.',
    },
  ],

  order: [
    {
      before: 'check-signin',
      after: 'escalate-cert',
      why: 'Escaleer met de keten in beeld: klik, aanmelding via de proxy, regel, valse mail.',
    },
    {
      before: 'bookmark',
      after: 'remove-rule',
      why: 'De regel is bewijs. Leg hem vast voordat IT hem weghaalt.',
    },
    {
      before: 'ticket',
      after: 'handover',
      why: 'De overdracht verwijst naar het ticket.',
    },
  ],

  rubric: [
    {
      field: 'ticket.who',
      label: 'Wie',
      elements: [
        {
          name: 'het overgenomen account',
          forms: ['[a-z]+\\.[a-z-]+@noordkabel\\.example'],
          why: 'Noem het account waar de regel op staat.',
        },
        {
          name: 'de adressen van de aanvaller',
          forms: ['\\b203\\.0\\.113\\.\\d{1,3}\\b'],
          why: 'Het adres van de proxy en het adres waarvandaan het postvak werd gelezen.',
        },
      ],
      senior:
        '{victim} ({victimName}, Finance), postvak overgenomen. Aanmelding via de proxy {proxyIp}, meelezen en regel vanaf {replayIp}. Valse mail aan {apClerk} (crediteuren).',
    },
    {
      field: 'ticket.what',
      label: 'Wat',
      elements: [
        {
          name: 'de aanval in een zin',
          forms: ['phish', 'regel', 'postvak', 'token', 'proxy', 'rekening', 'BEC', 'factuur'],
          why: 'Een zin die de keten vat: phishing, aanmelding via een proxy, regel, valse rekeningwijziging.',
        },
        {
          name: 'het oordeel',
          forms: ['true positive', 'incident', 'overgenomen', 'bevestigd', 'fraude'],
          why: 'Zeg dat het echt is.',
        },
      ],
      senior:
        'True Positive. Phishing van {lookalike} bij {recipientCount} mensen van Finance, adversary in the middle: wachtwoord en MFA via {proxyIp}. Met het token een regel die betalingsmail verstopt, daarna een valse rekeningwijziging van Fiberwerken naar crediteuren, voor de betaalrun van 16:00.',
    },
    {
      field: 'ticket.when',
      label: 'Wanneer',
      elements: [
        {
          name: 'tijdstippen met tijdzone',
          forms: [
            '\\d{1,2}:\\d{2}\\s*(UTC|Z|CET|CEST|lokaal|Amsterdam)',
            '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}',
          ],
          why: 'Logs staan in UTC, de klok in Amsterdam. De valse mail van 12:34 UTC is 13:34 op de klok.',
        },
      ],
      senior:
        'Phishing 10:32 UTC, klik 10:49, aanmelding via de proxy 10:50, ZAP 11:08, regel 11:22, valse mail 12:34 UTC (13:34 lokaal). Betaalrun 15:00 UTC.',
    },
    {
      field: 'ticket.where',
      label: 'Waar',
      elements: [
        {
          name: 'de tabellen',
          forms: [
            'OfficeActivity',
            'SigninLogs',
            'UrlClickEvents',
            'EmailEvents',
            'EmailPostDeliveryEvents',
          ],
          why: 'Noem de bronnen zodat CERT de query kan herhalen.',
        },
      ],
      senior:
        'OfficeActivity (New-InboxRule, MailItemsAccessed, Send en SoftDelete vanaf {replayIp}), SigninLogs (succes vanaf {proxyIp}), AADNonInteractiveUserSignInLogs (het token vanaf {replayIp}, zelfde SessionId), UrlClickEvents, EmailEvents en EmailPostDeliveryEvents (Phish ZAP).',
    },
    {
      field: 'ticket.nextStep',
      label: 'Volgende stap',
      elements: [
        {
          name: 'de aangevraagde acties',
          forms: [
            'crediteuren',
            'sessie',
            'ingetrokken',
            'intrekken',
            'regel',
            'CERT',
            'betaalrun',
          ],
          why: 'Wat heb je uitgezet: crediteuren gewaarschuwd, sessies ingetrokken, regel weg, CERT erbij.',
        },
      ],
      senior:
        'Crediteuren gewaarschuwd: de wijziging niet doorvoeren, Fiberwerken bellen op het nummer uit het contract. Sessies van {victimSam} ingetrokken en wachtwoord gereset, regel verwijderd, {lookalike} geblokkeerd. CERT neemt over: de andere twee klikkers, MailItemsAccessed over de hele dag, aangifte.',
    },
    {
      field: 'handover.open',
      label: 'Open incidenten',
      elements: [
        {
          name: 'incidentnummers',
          forms: ['\\b1\\d{4}\\b'],
          why: 'De avondploeg zoekt op nummer.',
        },
      ],
      senior:
        'Incident {nr:Inbox rule}, de regel bij {victimSam}: bij CERT. Het tweede incident van dezelfde regel, bij {ruleMakerSam}: gesloten als BenignPositive.',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      elements: [
        {
          name: 'wat je deed',
          forms: ['crediteuren', 'ingetrokken', 'verwijderd', 'geblokkeerd', 'CERT', 'bookmark'],
          why: 'Zodat de avondploeg niet opnieuw begint.',
        },
      ],
      senior:
        'Keten vastgelegd met bookmarks, crediteuren gewaarschuwd voor de betaalrun, sessies ingetrokken, regel verwijderd, domein geblokkeerd, geescaleerd naar CERT.',
    },
    {
      field: 'handover.pending',
      label: 'Wat open',
      elements: [
        {
          name: 'wat loopt',
          forms: ['CERT', 'klikker', 'wacht', 'privacy', 'leverancier', 'Fiberwerken'],
          why: 'Open acties zonder eigenaar verdwijnen.',
        },
      ],
      senior:
        'CERT kijkt of {clicker2Name} en {clicker3Name} ook iets invulden; tot nu toe geen aanmelding van hen vanaf een vreemd adres. De privacy officer beslist over een AVG-melding. Fiberwerken weet nog van niets.',
    },
    {
      field: 'handover.first',
      label: 'Wat de volgende ploeg als eerste doet',
      elements: [
        {
          name: 'een concrete eerste handeling',
          forms: ['controleer', 'SigninLogs', 'OfficeActivity', 'klikker', 'regel', 'CERT'],
          why: 'Bepaalt de eerste minuten van de avond.',
        },
      ],
      senior:
        'In OfficeActivity zoeken naar nieuwe regels bij de andere ontvangers, en in SigninLogs naar aanmeldingen vanaf 203.0.113.0/24.',
    },
  ],

  debrief: {
    firstQuarter:
      'In het eerste kwartier lag het al klaar: een gemelde phishingmail van voor de dienst in het SOC-postvak, en een postvakregel in de wachtrij. Wie de twee naast elkaar legt, heeft de keten voor tweeen. De betaalrun om 16:00 is de klok waar het om gaat, niet de SLA.',
    consequences: [
      {
        id: 'payment-gone',
        when: { missed: ['warn-ap'] },
        unlessFlag: 'fraud-prevented',
        text: 'Om 16:00 gaat de betaalrun. EUR {amount} voor factuur {invoice} gaat naar {fraudIban} in plaats van naar Fiberwerken. Maandag belt Fiberwerken over een openstaande factuur; de bank haalt het geld na een weekend niet meer terug.',
      },
      {
        id: 'still-in',
        when: { missed: ['revoke'] },
        text: 'Het token blijft geldig. Om 16:40 leest iemand vanaf {replayIp} weer mee in het postvak van {victimSam}, en stuurt Fiberwerken zelf een mail namens Noordkabel.',
      },
      {
        id: 'rule-stays',
        when: { missed: ['remove-rule'] },
        text: 'De regel blijft staan. Het antwoord van Fiberwerken op de vraag "klopt dit nieuwe nummer?" verdwijnt ongelezen in RSS Subscriptions.',
      },
      {
        id: 'maker-reset',
        when: {
          happened: {
            kind: 'chat.it-request',
            detail: { subtype: 'revoke' },
            text: '{ruleMakerSam}',
          },
        },
        text: '{ruleMakerName} kan de rest van de middag niet bij de facturen, op de dag van de betaalrun. De teamleider van Finance belt de shift lead.',
        levels: ['2a', '2b'],
      },
    ],
    doubt:
      'Waar ik twijfelde: de regel van {ruleMakerName} ging af op hetzelfde woord als die van de aanvaller. Het verschil zit niet in de regel maar in de omstandigheden: kantoor of een hostingadres, een naam of een punt, een zichtbare map of RSS Subscriptions, wel of niet als gelezen. En: een regel gemaakt in Outlook op het bureaublad komt als UpdateInboxRules in de log, en die ziet deze detectie niet.',
    slow: [
      'Een betaling terughalen gaat via de bank van Noordkabel naar de bank van de ontvanger; na het weekend is het geld meestal verder.',
      'Welke mail de aanvaller las, staat in MailItemsAccessed; dat over een hele dag doorlopen kost CERT uren.',
      'De unified audit log loopt standaard een half uur tot een uur achter. In het echt zie je de regel vaak pas na de valse mail.',
    ],
  },

  byLevel: {
    '0': {
      debrief: {
        firstQuarter:
          'Op de rondleiding lag alles klaar: de gemelde mail in het SOC-postvak, de postvakregel in de wachtrij. Het ging erom dat je ziet waar elk stuk van de keten staat: de mail in EmailEvents, het terughalen in EmailPostDeliveryEvents, de klik in UrlClickEvents, de aanmelding in SigninLogs, de regel in OfficeActivity. En dat crediteuren de enige is die de betaling kan stoppen.',
      },
    },
    '1': {
      debrief: {
        firstQuarter:
          'In het eerste kwartier lag het al klaar: een gemelde phishingmail in het SOC-postvak en een postvakregel in de wachtrij. Op niveau 1 is het genoeg om die twee te verbinden, crediteuren te waarschuwen en het te escaleren. De betaalrun om 16:00 is de klok waar het om gaat.',
      },
    },
    '2b': {
      debrief: {
        firstQuarter:
          'Op 2b kwam de regel pas na tweeen binnen en ontbraken de klikken. Wat er wel was: de gemelde mail in het SOC-postvak en de vraag van de servicedesk over een verdwenen mail. Wie de ontvangers in SigninLogs nakeek, vond de aanmelding uit Frankfurt een uur voor de alert.',
      },
    },
  },

  tour: {
    steps: [
      {
        window: 'mail',
        task: 'Open in het SOC-postvak de melding "Gemeld als phishing" en bekijk de headers: SPF en DKIM pass, DMARC bestguesspass. Voor welk domein?',
        done: { kind: 'mail.open', text: 'Gemeld als phishing' },
      },
      {
        window: 'logs',
        task: 'Draai een query op EmailEvents voor dat domein: bij hoeveel mensen kwam de mail aan? Na de ZAP staat elke mail er twee keer in: let op DeliveryLocation.',
        done: { kind: 'logs.run', text: 'EmailEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op EmailPostDeliveryEvents: Defender haalde de mail later terug (Phish ZAP). Hoe laat, en was dat op tijd?',
        done: { kind: 'logs.run', text: 'EmailPostDeliveryEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op UrlClickEvents: wie klikte op de link, en vanaf welk adres?',
        done: { kind: 'logs.run', text: 'UrlClickEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op SigninLogs voor de klikkers: wie meldde zich daarna aan vanaf een vreemd adres, zonder bekend toestel?',
        done: { kind: 'logs.run', text: 'SigninLogs' },
      },
      {
        window: 'logs',
        task: 'Draai een query op AADNonInteractiveUserSignInLogs voor dat account: vanaf welk ander IP werd het token gebruikt? Vergelijk SessionId met de proxy-aanmelding.',
        done: { kind: 'logs.run', text: 'AADNonInteractiveUserSignInLogs' },
      },
      {
        window: 'logs',
        task: 'Draai een query op OfficeActivity voor dat account: welke postvakregel zette de aanvaller neer, en vanaf welk IP?',
        done: { kind: 'logs.run', text: 'OfficeActivity' },
      },
      {
        window: 'chat',
        task: 'Vraag in #servicedesk met "Verzoek IT-beheer" om de sessies van het account in te trekken. Het account mag zonder domein.',
        done: { kind: 'chat.it-request' },
      },
      {
        window: 'mail',
        task: 'Mail crediteuren@noordkabel.example: de rekeningwijziging van Fiberwerken niet uitvoeren. Alleen crediteuren kan de betaling stoppen.',
        done: { kind: 'mail.send', text: 'crediteuren' },
      },
      {
        window: 'ticket',
        task: 'Zet in het ticket wie, wat, wanneer, waar en de volgende stap, en sla het op.',
        done: { kind: 'ticket.save' },
      },
    ],
    queries: [
      {
        table: 'EmailEvents',
        title: 'Waar de mail nu is',
        query: `EmailEvents
| where TimeGenerated > ago(6h)
| where Subject has "raamovereenkomst"
| summarize arg_max(TimeGenerated, *) by NetworkMessageId, RecipientEmailAddress
| project TimeGenerated, RecipientEmailAddress, SenderFromDomain, DeliveryAction, DeliveryLocation, ThreatTypes`,
      },
      {
        table: 'EmailPostDeliveryEvents',
        title: 'Teruggehaald na bezorging',
        query: `EmailPostDeliveryEvents
| where TimeGenerated > ago(6h)
| project TimeGenerated, RecipientEmailAddress, ActionType, Action, DeliveryLocation, NetworkMessageId`,
      },
      {
        table: 'UrlClickEvents',
        title: 'Wie klikte',
        query: `UrlClickEvents
| where TimeGenerated > ago(6h)
| where Url has "tekenportaal"
| project TimeGenerated, AccountUpn, Url, ActionType, IPAddress`,
      },
      {
        table: 'SigninLogs',
        title: 'Aanmeldingen van buiten',
        query: `SigninLogs
| where TimeGenerated > ago(6h)
| where ResultType == "0" and IPAddress startswith "203.0.113."
| project TimeGenerated, UserPrincipalName, IPAddress, Location, AppDisplayName, SessionId, DeviceDetail`,
      },
      {
        table: 'AADNonInteractiveUserSignInLogs',
        title: 'Token zonder aanmelding',
        query: `AADNonInteractiveUserSignInLogs
| where TimeGenerated > ago(6h)
| where IPAddress startswith "203.0.113."
| extend Device = tostring(parse_json(DeviceDetail).displayName)
| project TimeGenerated, UserPrincipalName, IPAddress, AppDisplayName, SessionId, Device, IncomingTokenType`,
      },
      {
        table: 'OfficeActivity',
        title: 'Nieuwe postvakregels',
        query: `OfficeActivity
| where TimeGenerated > ago(6h)
| where Operation in ("New-InboxRule", "Set-InboxRule", "UpdateInboxRules")
| project TimeGenerated, UserId, ClientIP, Operation, Parameters`,
      },
    ],
  },

  notifications: {
    required: [],
    why: 'Deze middag dien jij geen melding in. Er is geen storing van de dienstverlening, dus geen Cbw-melding. Of er een AVG-melding komt, beslist de privacy officer met CERT zodra duidelijk is welke persoonsgegevens in het postvak zijn ingezien.',
  },
}
