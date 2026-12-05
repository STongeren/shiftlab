// Zondagavond: toestemmingsphishing. Publiek, op branch dienst-d.
// Vrijdag om 15:10 krijgen zes mensen van Sales een "offerte gedeeld via
// DocuSafe". De link gaat naar de echte aanmeldpagina van Microsoft, met de
// client_id van een app van de aanvaller: geen nagemaakte pagina, dus niets
// voor de filter. Twee mensen geven de app toestemming: mail lezen, mail
// versturen, offline toegang. Het hele weekend leest de app via Microsoft Graph
// mee vanaf een hostingadres. Zondag om 17:40 stuurt hij uit naam van de
// accountmanager "gewijzigde betaalgegevens" naar klanten.
//
// Een wachtwoordreset helpt hier niet: de app heeft geen wachtwoord nodig, hij
// heeft een grant. Die moet weg (Microsoft Learn, "Detect and remediate illicit
// consent grants"). Het spoor: AuditLogs voor de toestemming,
// MicrosoftGraphActivityLogs voor wat de app deed, OfficeActivity met AppId
// voor het postvak, AADNonInteractiveUserSignInLogs voor de tokens.
import {
  MINUTE,
  entra,
  mail,
  network,
  office,
  signin,
  type Employee,
  type HourCtx,
} from '../engine/generator'
import type { Inject, ScriptCtx, Shift } from './format'

const LOOKALIKE = 'docusafe-share.example'
const REDIRECT = 'docusafe-viewer.example'
const APP = entra.cloudApp('DocuSafe Viewer', 'DocuSafe Viewer', false)
const OWN_APP = entra.cloudApp('Planbord Agenda', 'Planbord Software BV', true)
const SCOPES = 'User.Read Mail.Read Mail.Send offline_access'
const OWN_SCOPES = 'User.Read Calendars.Read offline_access'
const PHISH_SUBJECT = 'Offerte Q1 2027 met u gedeeld via DocuSafe'
const FRAUD_SUBJECT = 'Herziene offerte en gewijzigde betaalgegevens'
const APP_UA = 'python-requests/2.32.3'
const CHANGE = 'CHG-24117'

// A rented server in another EU country: the country column alone does not give it away.
const HOSTING = { city: 'Dublin', state: 'Dublin', country: 'IE', lat: 53.3498, lon: -6.2603 }

// Business customers of the account manager. Fictional, every one.
const CUSTOMERS = [
  'installatiebedrijf-noordoost.example',
  'transport-vechtdal.example',
  'zorggroep-de-linde.example',
  'tandartsen-centrum.example',
  'autobedrijf-rijnzicht.example',
  'kinderopvang-het-anker.example',
  'drukkerij-de-pers.example',
  'accountants-maasoever.example',
  'hotel-zeezicht.example',
  'bakkerij-korenaar.example',
  'fysio-de-brug.example',
  'makelaars-het-plein.example',
]

const PHISH_MIN = -3050 // vrijdag 15:10 lokaal
const SEND_MIN = -20 // zondag 17:40 lokaal

function emp(c: ScriptCtx, upn: string): Employee {
  return c.world.employeeByUpn.get(upn)!
}

function authorizeUrl(state: string): string {
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${APP.appId}&response_type=code&redirect_uri=https%3A%2F%2F${REDIRECT}%2Fauth&scope=${SCOPES.replace(/ /g, '%20')}&state=${state}`
}

const niApp = { name: APP.name, id: APP.appId, resource: 'Microsoft Graph' }

/** The app at work in one mailbox, from the moment of consent until just before the shift. */
function readAlong(c: ScriptCtx, e: Employee, fromMin: number, label: string): void {
  const appIp = c.cast.appIp
  let issued = c.shiftStart + fromMin * MINUTE
  for (let min = fromMin; min < SEND_MIN - 2; min += c.rng.int(35, 95)) {
    const t = c.shiftStart + min * MINUTE + c.rng.int(0, 59_000)
    const ctx = c.ctx(`${label}:${min}`, t)
    // a new access token every hour or so, redeemed with the refresh token: no user present
    if (t - issued > 50 * MINUTE || min === fromMin) {
      issued = t - 2000
      ctx.emit(
        'AADNonInteractiveUserSignInLogs',
        issued,
        signin.nonInteractiveRow(ctx, e, {
          ip: appIp,
          at: issued,
          app: niApp,
          noDevice: true,
          userAgent: APP_UA,
          location: HOSTING,
        }),
      )
    }
    const calls: [string, number][] = [
      [
        'https://graph.microsoft.com/v1.0/me/messages?$top=50&$select=subject,from,toRecipients,receivedDateTime,bodyPreview',
        c.rng.int(40_000, 180_000),
      ],
      [
        'https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages?$top=50',
        c.rng.int(30_000, 120_000),
      ],
    ]
    if (c.rng.chance(0.3))
      calls.push(['https://graph.microsoft.com/v1.0/me/contacts?$top=200', c.rng.int(8000, 40_000)])
    if (c.rng.chance(0.25))
      calls.push([
        `https://graph.microsoft.com/v1.0/me/messages/${c.rng.hex(24)}/attachments`,
        c.rng.int(60_000, 900_000),
      ])
    calls.forEach(([uri, size], i) => {
      const at = t + i * c.rng.int(900, 4000)
      ctx.emit(
        'MicrosoftGraphActivityLogs',
        at,
        entra.graphRow(ctx, at, {
          e,
          ip: appIp,
          appId: APP.appId,
          spId: APP.spId,
          method: 'GET',
          uri,
          scopes: SCOPES,
          userAgent: APP_UA,
          size,
          tokenIssuedAt: issued,
          clientAuth: 1,
        }),
      )
    })
    // the mailbox audit sees the same reads, with the app's id
    ctx.emit('OfficeActivity', t + 1500, {
      ...office.baseRow(ctx.rng, e),
      RecordType: 'ExchangeItemAggregated',
      Operation: 'MailItemsAccessed',
      OfficeWorkload: 'Exchange',
      ClientIP: appIp,
      Parameters: JSON.stringify([
        { Name: 'MailAccessType', Value: 'Bind' },
        { Name: 'IsThrottled', Value: 'False' },
      ]),
      ClientInfoString: 'Client=REST;Client=RESTSystem;;',
      AppId: APP.appId,
      ClientAppId: APP.appId,
      SessionId: '',
    })
  }
}

/** The whole attack, from the Friday mail to the Sunday payment change, laid in before generation. */
function attack(c: ScriptCtx): void {
  const victim = emp(c, c.cast.victim)
  const second = emp(c, c.cast.consenter2)
  const start = c.shiftStart
  const at = (min: number, sec = c.rng.int(0, 50)) =>
    start + min * MINUTE + sec * 1000 + c.rng.int(1, 999)

  c.world.mailDomains.set(LOOKALIKE, {
    domain: LOOKALIKE,
    spf: true,
    dkim: true,
    dmarc: 'none',
    ips: [c.cast.phishIp],
  })

  // Friday 15:10: the share notice reaches six people in Sales. A Microsoft link: nothing to flag.
  const recipients = c.cast.recipients.split(',').map((u) => emp(c, u))
  const mailCtx = c.ctx('mail', at(PHISH_MIN))
  const mx = c.world.hostByName.get('MX-01')
  const rows = new Map<string, string>()
  for (const rcpt of recipients) {
    const row = mail.emitMail(mailCtx, at(PHISH_MIN, c.rng.int(0, 80)), {
      direction: 'Inbound',
      to: rcpt,
      from: {
        address: `delen@${LOOKALIKE}`,
        display: 'DocuSafe',
        ip: c.cast.phishIp,
        dkimDomain: LOOKALIKE,
      },
      subject: PHISH_SUBJECT,
      urls: [authorizeUrl(c.rng.hex(16))],
      attachments: 0,
    })
    rows.set(rcpt.upn, String(row.NetworkMessageId))
    if (mx)
      network.emitMailAuthLookups(mailCtx, Number(row.Timestamp) - 1500, mx.ip, {
        domain: LOOKALIKE,
        dkim: true,
        dmarc: 'none',
      })
  }

  // Three clicks. Two people accept the consent screen; the third closes it.
  const consent = (e: Employee, min: number, first: boolean, label: string) => {
    const ip = office.clientIpOf(c.world, e)
    const ctx = c.ctx(label, at(min))
    mail.emitClick(ctx, at(min - 1), e, authorizeUrl(c.rng.hex(16)), rows.get(e.upn)!, ip)
    ctx.emit(
      'SigninLogs',
      at(min, 5),
      signin.signinRow(ctx, e, {
        ip,
        app: niApp,
        resultType: '0',
        at: at(min, 5),
      }),
    )
    entra.emitConsent(ctx, at(min, 30), e, ip, APP, SCOPES, first)
  }
  consent(victim, PHISH_MIN + 4, true, 'consent-victim')
  const third = emp(c, c.cast.clicker3)
  mail.emitClick(
    c.ctx('click-3', at(PHISH_MIN + 30)),
    at(PHISH_MIN + 30),
    third,
    authorizeUrl(c.rng.hex(16)),
    rows.get(third.upn)!,
    office.clientIpOf(c.world, third),
  )
  consent(second, PHISH_MIN + 52, false, 'consent-second')

  // From then on the app reads both mailboxes over the weekend.
  readAlong(c, victim, PHISH_MIN + 10, 'read-victim')
  readAlong(c, second, PHISH_MIN + 60, 'read-second')

  // Sunday 17:40: the payment change, sent through Graph in the account manager's name.
  const customers = c.cast.customers.split(',')
  const orgIp = c.world.mailDomains.get('noordkabel.example')?.ips[0] ?? '198.51.100.25'
  const sendCtx = c.ctx('send', at(SEND_MIN))
  customers.forEach((address, i) => {
    const t = at(SEND_MIN + Math.floor(i / 2), c.rng.int(0, 55))
    sendCtx.emit(
      'MicrosoftGraphActivityLogs',
      t,
      entra.graphRow(sendCtx, t, {
        e: victim,
        ip: c.cast.appIp,
        appId: APP.appId,
        spId: APP.spId,
        method: 'POST',
        uri: 'https://graph.microsoft.com/v1.0/me/sendMail',
        scopes: SCOPES,
        userAgent: APP_UA,
        clientAuth: 1,
      }),
    )
    mail.emitMail(sendCtx, t + 4000, {
      direction: 'Outbound',
      to: victim,
      toAddress: address,
      from: { address: victim.email, display: victim.displayName, ip: orgIp },
      subject: FRAUD_SUBJECT,
      urls: [],
      attachments: 1,
    })
    sendCtx.emit('OfficeActivity', t + 2500, {
      ...office.baseRow(sendCtx.rng, victim),
      RecordType: 'ExchangeItem',
      Operation: 'Send',
      OfficeWorkload: 'Exchange',
      ClientIP: c.cast.appIp,
      Parameters: JSON.stringify([{ Name: 'Subject', Value: FRAUD_SUBJECT }]),
      ClientInfoString: 'Client=REST;Client=RESTSystem;;',
      AppId: APP.appId,
      ClientAppId: APP.appId,
      SessionId: '',
    })
  })
}

/** The account manager's own Friday: Outlook from the office until five, then a quiet weekend. */
function ownFriday(c: ScriptCtx, e: Employee, label: string): void {
  const ip = office.clientIpOf(c.world, e)
  for (let min = PHISH_MIN - 240; min < PHISH_MIN + 110; min += c.rng.int(10, 25)) {
    const t = c.shiftStart + min * MINUTE + c.rng.int(0, 59_000)
    const ctx = c.ctx(`${label}:${min}`, t)
    office.emitMailAccess(ctx, t, e, ip, 'outlook', signin.daySession(e, t))
    if (ctx.rng.chance(0.3))
      ctx.emit(
        'MicrosoftGraphActivityLogs',
        t + 3000,
        entra.graphRow(ctx, t + 3000, {
          e,
          ip,
          appId: 'd3590ed6-52b3-4102-aeff-aad2292ab01c',
          spId: entra.guid('sp:Microsoft Office'),
          method: 'GET',
          uri: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta',
          scopes: 'Calendars.ReadWrite Mail.ReadWrite User.Read',
          userAgent: 'Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.18129; Pro)',
          sessionId: signin.daySession(e, t),
        }),
      )
  }
}

/** 19:15: a colleague in Projecten adds the calendar app from the change. Legitimately. */
function ownApp(c: ScriptCtx): void {
  const e = emp(c, c.cast.ownAppUser)
  const ip = office.clientIpOf(c.world, e)
  const t = c.shiftStart + 75 * MINUTE + c.rng.int(0, 50_000)
  const ctx: HourCtx = c.ctx('own-app', t)
  ctx.emit(
    'SigninLogs',
    t - 20_000,
    signin.signinRow(ctx, e, {
      ip,
      app: { name: OWN_APP.name, id: OWN_APP.appId, resource: 'Microsoft Graph' },
      resultType: '0',
      at: t - 20_000,
    }),
  )
  entra.emitConsent(ctx, t, e, ip, OWN_APP, OWN_SCOPES, false)
  for (let i = 0; i < 3; i++) {
    const at = t + (i + 1) * 40_000
    ctx.emit(
      'MicrosoftGraphActivityLogs',
      at,
      entra.graphRow(ctx, at, {
        e,
        ip: '198.51.100.140',
        appId: OWN_APP.appId,
        spId: OWN_APP.spId,
        method: 'GET',
        uri: 'https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=2026-12-14T00:00:00Z&endDateTime=2026-12-20T23:59:59Z',
        scopes: OWN_SCOPES,
        userAgent: 'Planbord/3.4 (+https://planbord-software.example)',
        clientAuth: 2,
      }),
    )
  }
}

export const zondagavond: Shift = {
  meta: {
    id: 'zondagavond',
    name: 'Zondagavond',
    topic: 'Een app met toestemming in twee postvakken en een valse betaalwijziging naar klanten',
    telco: 'Noordkabel',
    day: 'zo',
    startLocal: '18:00',
    hours: 4,
    seeds: { prefix: 'zondag', count: 20 },
    levels: ['0', '1', '2a', '2b'],
    density: 1,
    briefing: `Zondagavond, 18:00 tot 22:00. Je bent alleen op de vloer; de shift lead is thuis bereikbaar via de chat, CERT heeft piket.
Het weekend was stil, de wachtrij is van de zaterdagploeg. Voor accounts, postvakken en apps in Entra ID ga je naar IT-beheer, via #servicedesk. IT heeft in het weekend een piketdienst.

De klok loopt sneller dan de wandklok: op de rondleiding twee keer, op niveau 1 vier keer, op niveau 2 zes keer. Logs tonen UTC, de klok rechtsboven Amsterdam. In de winter is dat UTC plus een uur.`,
  },

  cast(world, rng) {
    const sales = world.employees.filter((e) => e.department === 'Sales' && !e.isAdmin)
    const pool = sales.length >= 10 ? sales : world.employees.filter((e) => !e.isAdmin)
    const atOffice = (list: Employee[]) => {
      const at = list.filter((e) => e.site !== 'Thuis')
      return at.length ? at : list
    }
    const managers = atOffice(pool.filter((e) => e.role === 'Accountmanager'))
    const victim = rng.pick(managers.length ? managers : atOffice(pool))
    const rest = pool.filter((e) => e !== victim)
    const [second, third, reporter] = rng.sample(atOffice(rest), 3)
    const others = rng.sample(
      rest.filter((e) => ![second, third, reporter].includes(e)),
      2,
    )
    const rcpt = [victim, second, third, reporter, ...others]
    const projects = world.employees.filter(
      (e) => e.department === 'Projecten' && !e.isAdmin && !rcpt.includes(e),
    )
    const ownUser = rng.pick(
      atOffice(projects.length ? projects : world.employees.filter((e) => !rcpt.includes(e))),
    )
    const customers = rng
      .sample(CUSTOMERS, 12)
      .map((d) => `${rng.pick(['administratie', 'inkoop', 'financien', 'info'])}@${d}`)
    const caller = customers[rng.int(0, customers.length - 1)]
    const company = caller
      .split('@')[1]
      .replace('.example', '')
      .split('-')
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(' ')
    return {
      victim: victim.upn,
      victimName: victim.displayName,
      victimSam: victim.samAccountName,
      consenter2: second.upn,
      consenter2Name: second.displayName,
      consenter2Sam: second.samAccountName,
      clicker3: third.upn,
      clicker3Name: third.displayName,
      reporter: reporter.upn,
      reporterName: reporter.displayName,
      ownAppUser: ownUser.upn,
      ownAppUserName: ownUser.displayName,
      ownAppUserSam: ownUser.samAccountName,
      recipients: rcpt.map((e) => e.upn).join(','),
      recipientCount: String(rcpt.length),
      customers: customers.join(','),
      customerCount: String(customers.length),
      callerAddress: caller,
      customerCompany: company,
      callerName: `${rng.pick(['R.', 'J.', 'S.', 'M.', 'A.', 'L.'])} ${rng.pick(['de Wit', 'Kramer', 'Mulder', 'Bos', 'Peters', 'Hendriks'])}`,
      appIp: `203.0.113.${rng.int(200, 249)}`,
      phishIp: `203.0.113.${rng.int(20, 60)}`,
      lookalike: LOOKALIKE,
      appName: APP.name,
      appId: APP.appId,
      ownAppName: OWN_APP.name,
      fraudIban: `NL${rng.int(10, 99)} XXBK 0${rng.digits(9)}`,
      amount: `${rng.int(4, 19)}.${rng.int(100, 999)},${rng.pick(['00', '50'])}`,
    }
  },

  incidents: [
    {
      id: 'consent',
      title: 'Een app met toestemming in twee postvakken en een valse betaalwijziging',
      entry: 'siem-alert',
      entryText:
        'Een regel gaat af op mail die een onbekende app via Microsoft Graph verstuurt uit naam van {victim}. Kort daarna belt een klant de servicedesk.',
      timeline: [
        {
          id: 'phish',
          atMin: PHISH_MIN,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'InitialAccess',
          what: 'Vrijdag 15:10: "offerte gedeeld via DocuSafe" van {lookalike} bij {recipientCount} mensen van Sales. De link gaat naar login.microsoftonline.com, met de client_id van de app; de filter ziet niets verdachts.',
          entities: ['{victim}'],
          evidence: [
            { table: 'EmailEvents', column: 'SenderFromDomain', value: LOOKALIKE },
            { table: 'UrlClickEvents', column: 'AccountUpn', value: '{victim}' },
          ],
        },
        {
          id: 'consent',
          atMin: PHISH_MIN + 4,
          technique: { id: 'T1528', name: 'Steal Application Access Token' },
          tactic: 'CredentialAccess',
          what: '{victimName} geeft {appName} (onbekende uitgever) toestemming: User.Read, Mail.Read, Mail.Send, offline_access. Om 16:02 doet {consenter2Name} hetzelfde. {clicker3Name} klikt ook, maar sluit het scherm.',
          entities: ['{victim}', '{consenter2}'],
          evidence: [
            { table: 'AuditLogs', column: 'OperationName', value: 'Consent to application' },
          ],
        },
        {
          id: 'read',
          atMin: PHISH_MIN + 10,
          technique: { id: 'T1114.002', name: 'Email Collection: Remote Email Collection' },
          tactic: 'Collection',
          what: 'Het hele weekend haalt de app via Graph mail, verzonden items en contactpersonen op, vanaf {appIp}. Elke ochtend en avond een nieuw token met de refresh token; geen wachtwoord, geen MFA.',
          entities: ['{victim}', '{consenter2}', '{appIp}'],
          evidence: [
            { table: 'MicrosoftGraphActivityLogs', column: 'AppId', value: APP.appId },
            { table: 'AADNonInteractiveUserSignInLogs', column: 'IPAddress', value: '{appIp}' },
            { table: 'OfficeActivity', column: 'AppId', value: APP.appId },
          ],
        },
        {
          id: 'send',
          atMin: SEND_MIN,
          technique: { id: 'T1656', name: 'Impersonation' },
          tactic: 'DefenseEvasion',
          what: `Zondag 17:40: uit naam van {victimName} gaat "${FRAUD_SUBJECT}" naar {customerCount} zakelijke klanten, via POST /me/sendMail. Aanbetaling naar {fraudIban}.`,
          entities: ['{victim}'],
          evidence: [
            { table: 'MicrosoftGraphActivityLogs', column: 'RequestMethod', value: 'POST' },
            { table: 'EmailEvents', column: 'Subject', value: FRAUD_SUBJECT },
          ],
        },
      ],
      later: [
        'Welke klantgegevens in de gelezen mail stonden, zoekt CERT uit met MailItemsAccessed en de Graph-log over het hele weekend.',
        'Of de aanvaller de contactpersonen voor een volgende ronde gebruikt, zie je pas als er weer mail uit gaat.',
      ],
    },
    {
      id: 'own-app',
      title: 'Toestemming voor de agenda-app uit de change',
      entry: 'siem-alert',
      entryText:
        'De regel voor app-toestemming gaat af op {ownAppUser}: {ownAppName}, agenda lezen met offline toegang.',
      levels: ['2a', '2b'],
      timeline: [
        {
          id: 'own-consent',
          atMin: 75,
          technique: { id: 'T1528', name: 'Steal Application Access Token' },
          tactic: 'CredentialAccess',
          what: '{ownAppUserName} geeft {ownAppName} toestemming, zoals de change van IT vraagt. Geverifieerde uitgever, alleen agenda en profiel. De detectie klopt, de handeling is gewoon werk.',
          entities: ['{ownAppUser}'],
          evidence: [{ table: 'AuditLogs', column: 'Identity', value: '{ownAppUserName}' }],
        },
      ],
      later: [],
    },
  ],

  decoys: [
    {
      id: 'z-own-app',
      title: 'Toestemming voor een agenda-app',
      explanation:
        'Een medewerker van Projecten geeft een app uit een change van IT toegang tot de agenda. Geverifieerde uitgever, geen mail, aangekondigd. De regel kijkt naar offline_access en ziet het verschil niet.',
    },
    {
      id: 'z-reset',
      title: 'Wachtwoord resetten',
      explanation:
        'Bij een app met een grant helpt een reset niet: de app heeft geen wachtwoord nodig. Sessies intrekken maakt de tokens van nu ongeldig; alleen de grant intrekken houdt de app eruit.',
    },
  ],

  injects: [
    { id: 'attack', kind: 'script', atMin: PHISH_MIN, run: attack },
    {
      id: 'own-friday',
      kind: 'script',
      atMin: PHISH_MIN - 240,
      run: (c) => ownFriday(c, emp(c, c.cast.victim), 'victim'),
    },
    { id: 'own-app-rows', kind: 'script', atMin: 75, incident: 'own-app', run: ownApp },

    // 2b: the Graph log runs far behind, so the rule and the newest rows come late.
    {
      id: 'graph-late',
      kind: 'timing',
      atMin: -600,
      levels: ['2b'],
      table: 'MicrosoftGraphActivityLogs',
      delayMeanMin: 95,
      delaySdMin: 8,
      reason:
        'De export van MicrosoftGraphActivityLogs naar de workspace liep die avond anderhalf uur achter. De regel op mail via Graph ging pas na achten af. Wat de app vrijdag en zaterdag deed stond er wel; de verzending van 17:40 pas laat. AuditLogs en OfficeActivity liepen gewoon.',
    },

    // The SOC mailbox: a report from Friday afternoon that nobody picked up over the weekend.
    {
      id: 'reported',
      kind: 'mail',
      atMin: PHISH_MIN + 20,
      mailKind: 'user-report',
      from: { name: '{reporterName}', upn: '{reporter}' },
      subject: `Gemeld als phishing: ${PHISH_SUBJECT}`,
      body: 'Dit bericht is door de gebruiker gemeld met Phishing melden. Het originele bericht met de headers staat hieronder.',
      attachments: [{ name: 'original.eml', size: '9 kB' }],
      forwarded: {
        from: {
          address: `delen@${LOOKALIKE}`,
          name: 'DocuSafe',
          ip: '{phishIp}',
          host: `mta.${LOOKALIKE}`,
        },
        to: '{reporter}',
        atMin: PHISH_MIN,
        subject: PHISH_SUBJECT,
        body: `Er is een document met u gedeeld.

Offerte Q1 2027.pdf (3 pagina's)

Open het document met uw Microsoft-account:
https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id={appId}&response_type=code&redirect_uri=https%3A%2F%2F${REDIRECT}%2Fauth&scope=User.Read%20Mail.Read%20Mail.Send%20offline_access

DocuSafe, veilig documenten delen.`,
        auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
      },
    },

    {
      id: 'cert-sunday',
      kind: 'chat',
      atMin: 2,
      channel: 'cert',
      from: { role: 'cert' },
      text: 'CERT-piket tot maandag 08:00. Bij betalingsfraude of een overgenomen postvak meteen hierheen, ook op zondag.',
    },
    {
      id: 'lead-sunday',
      kind: 'chat',
      atMin: 6,
      channel: 'soc',
      from: { role: 'lead' },
      text: 'Ik zit thuis, hou de chat open. Zaterdag was rustig. Sales heeft morgen de kwartaalafsluiting, dus de accountmanagers mailen dit weekend met klanten.',
    },
    {
      id: 'customer-call',
      kind: 'phone',
      atMin: 18,
      caller: '{callerName}',
      callerRole: 'financiële administratie, {customerCompany}',
      transcript: [
        'Belt over een mail van {victimName}, de accountmanager bij Noordkabel, van vanavond 17:40.',
        '"Herziene offerte en gewijzigde betaalgegevens": de aanbetaling voor het nieuwe contract moet naar een ander rekeningnummer.',
        'Vond het vreemd op een zondag en wilde eerst bellen. {victimName} neemt niet op.',
        'Servicedesk heeft gezegd: niet betalen tot iemand van Noordkabel terugbelt. Terugbelnummer staat in het ticket.',
      ],
    },
    {
      id: 'it-change',
      kind: 'mail',
      atMin: 30,
      levels: ['2a', '2b'],
      from: { role: 'change' },
      mailKind: 'notice',
      subject: `${CHANGE}: Planbord Agenda voor team Projecten`,
      body: `Ter info voor het SOC.

Change ${CHANGE}, goedgekeurd door de CAB op 2 december.
Team Projecten gaat de planning koppelen aan de Outlook-agenda met Planbord Agenda (uitgever Planbord Software BV, geverifieerd).
Gebruikers geven zelf toestemming bij de eerste aanmelding, vanaf zondagavond. Gevraagde rechten: profiel lezen, agenda lezen, offline toegang. Geen mail.

Contact bij vragen: IT-beheer, applicatiebeheer.`,
    },
    {
      id: 'second-call',
      kind: 'chat',
      atMin: 52,
      channel: 'servicedesk',
      from: { role: 'servicedesk2' },
      text: 'Tweede klant aan de lijn over dezelfde mail van {victimName}, nieuw rekeningnummer. Ik zeg hetzelfde: niet betalen, Noordkabel belt terug. Wie belt die klanten eigenlijk terug?',
    },

    // What IT, the NOC and the privacy officer answer.
    ...(['{appName}', 'DocuSafe', '{appId}'] as const).map((target, i): Inject => ({
      id: `reply-app-${i}`,
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'app-consent',
      target,
      delayMin: 9,
      text: '{appName} ({appId}) uitgeschakeld: aanmelden staat uit. De gedelegeerde toestemmingen zijn verwijderd; twee gebruikers hadden er een gegeven. De app kan geen nieuwe tokens meer halen, ook niet met een refresh token.',
    })),
    ...(['{ownAppName}', 'Planbord'] as const).map((target, i): Inject => ({
      id: `reply-own-app-${i}`,
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'app-consent',
      target,
      delayMin: 9,
      text:
        '{ownAppName} uitgeschakeld. Let op: dat is de app uit change ' +
        CHANGE +
        '. Team Projecten ziet morgen de planning niet meer in de agenda; applicatiebeheer wil weten waarom.',
    })),
    {
      id: 'reply-revoke',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'revoke',
      target: '{victim}',
      delayMin: 8,
      text: 'Sessies van {victim} ingetrokken en wachtwoord gereset. Let op: als een app toestemming heeft, staat die los van het wachtwoord. Een nieuwe aanmelding via dezelfde link geeft de app zonder vraag weer een token.',
    },
    {
      id: 'reply-revoke-2',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'revoke',
      target: '{consenter2}',
      delayMin: 8,
      text: 'Sessies van {consenter2} ingetrokken en wachtwoord gereset. Ook hier: een toestemming aan een app blijft staan tot die apart wordt ingetrokken.',
    },
    {
      id: 'reply-purge',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'purge',
      target: LOOKALIKE,
      delayMin: 8,
      text: 'Gezocht op afzender {lookalike}: {recipientCount} exemplaren van vrijdag, nog in de postvakken. Nu verwijderd.',
    },
    {
      id: 'reply-block-sender',
      kind: 'reply',
      atMin: 0,
      to: 'it',
      request: 'block-sender',
      target: LOOKALIKE,
      delayMin: 6,
      text: '{lookalike} staat op de blocklist van de mailfilter. Let op: de link zelf ging naar login.microsoftonline.com; die blokkeren we niet.',
    },
    {
      id: 'reply-block-app-ip',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'block-ip',
      target: '{appIp}',
      delayMin: 6,
      text: '{appIp} geblokkeerd op de firewall. De app praat rechtstreeks met Microsoft Graph, niet via ons netwerk; dit houdt hem niet tegen.',
    },
    {
      id: 'reply-privacy',
      kind: 'reply',
      atMin: 0,
      to: 'mail',
      request: 'send',
      target: 'privacy@noordkabel.example',
      delayMin: 14,
      fromName: 'Privacy officer',
      text: 'Dank, ik heb het geregistreerd als mogelijk datalek. Ik heb van CERT nodig welke postvakken, sinds wanneer, en of er klantgegevens in de gelezen mail stonden. De termijn van 72 uur voor de AP loopt vanaf nu; ik beslis morgenochtend over de melding.',
    },
  ],

  expected: [
    {
      id: 'pick-up',
      label: 'Het incident van de mail via Graph oppakken',
      match: { kind: 'incident.assign', text: '{victimSam}' },
      incident: 'consent',
      weight: 2,
      why: 'Mail die een onbekende app uit naam van een accountmanager naar klanten stuurt, met een klant aan de lijn: dat gaat voor de rest van de wachtrij.',
    },
    {
      id: 'check-audit',
      label: 'In AuditLogs zoeken wie de app toestemming gaf, wanneer en met welke scopes',
      match: { kind: 'logs.run', text: 'AuditLogs' },
      incident: 'consent',
      weight: 3,
      why: 'Daar staat het begin: "Consent to application", door wie, vanaf welk adres, met Mail.Read, Mail.Send en offline_access. En dat het niet een persoon was.',
    },
    {
      id: 'check-graph',
      label: 'Nakijken wat de app deed: MicrosoftGraphActivityLogs of OfficeActivity',
      match: { kind: 'logs.run', text: 'MicrosoftGraphActivityLogs' },
      also: [{ kind: 'logs.run', text: 'OfficeActivity' }],
      incident: 'consent',
      weight: 2,
      why: 'Sinds vrijdag leest de app mail, verzonden items en contactpersonen. Dat bepaalt wat CERT en de privacy officer moeten weten.',
    },
    {
      id: 'remove-grant',
      label: 'De toestemming laten intrekken en de app laten uitschakelen via IT-beheer',
      match: {
        kind: 'chat.it-request',
        detail: { subtype: 'app-consent' },
        text: ['docusafe', '{appId}'],
      },
      incident: 'consent',
      weight: 3,
      why: 'De app heeft een grant, geen wachtwoord nodig. Zolang die staat, komt hij terug. Microsoft noemt het verwijderen van de grant als de stap; een reset of MFA helpt niet.',
    },
    {
      id: 'find-second',
      label: 'De tweede medewerker die toestemming gaf vinden en noemen',
      match: { kind: 'ticket.save', text: '{consenter2Sam}' },
      also: [
        { kind: 'chat.escalate', text: '{consenter2Sam}' },
        { kind: 'chat.it-request', text: '{consenter2Sam}' },
        { kind: 'handover.submit', text: '{consenter2Sam}' },
        { kind: 'mail.send', text: '{consenter2Sam}' },
      ],
      incident: 'consent',
      weight: 2,
      why: 'In AuditLogs staan twee keer "Consent to application" voor dezelfde app. Het tweede postvak is net zo goed gelezen.',
    },
    {
      id: 'revoke',
      label: 'De sessies van de accountmanager laten intrekken',
      match: { kind: 'chat.it-request', detail: { subtype: 'revoke' }, text: '{victimSam}' },
      incident: 'consent',
      weight: 1,
      why: 'Maakt de tokens van nu ongeldig. Alleen samen met het intrekken van de grant houdt het de app buiten.',
    },
    {
      id: 'privacy',
      label: 'De privacy officer inlichten: klantgegevens in een gelezen postvak',
      match: { kind: 'mail.send', text: 'privacy' },
      incident: 'consent',
      weight: 2,
      why: 'Een app las twee dagen lang de mail van een accountmanager, met offertes en contactgegevens van klanten. De 72 uur voor de AP lopen vanaf het moment dat Noordkabel het weet.',
    },
    {
      id: 'escalate-cert',
      label: 'Escaleren naar CERT',
      match: { kind: 'chat.escalate' },
      incident: 'consent',
      weight: 2,
      why: 'Betalingsfraude richting klanten en een postvak dat twee dagen gelezen is: aangifte, de klanten terugbellen en het onderzoek over het weekend zijn CERT-werk.',
    },
    {
      id: 'block-sender',
      label: 'Het afzenderdomein laten blokkeren of de mail laten verwijderen',
      match: { kind: 'chat.it-request', detail: { subtype: 'block-sender' } },
      also: [{ kind: 'chat.it-request', detail: { subtype: 'purge' } }],
      incident: 'consent',
      levels: ['2a', '2b'],
      weight: 1,
      why: 'De mail van vrijdag staat nog in vier postvakken. Een klik en de app heeft een derde postvak.',
    },
    {
      id: 'no-close-fp',
      label: 'Het incident niet als vals alarm sluiten',
      match: {
        kind: 'incident.close',
        text: '{victimSam}',
        detail: { classification: 'FalsePositive' },
      },
      forbidden: true,
      incident: 'consent',
      weight: 3,
      why: 'Een klant belt over precies deze mail.',
    },
    {
      id: 'no-close-bp',
      label: 'Het incident niet als goedaardig sluiten',
      match: {
        kind: 'incident.close',
        text: '{victimSam}',
        detail: { classification: 'BenignPositive' },
      },
      forbidden: true,
      incident: 'consent',
      weight: 3,
      why: 'Een accountmanager die op zondag via een Python-script vanaf een hostingadres klanten mailt, bestaat niet.',
    },
    {
      id: 'dismiss-own-app',
      label: 'De agenda-app uit de change sluiten als Benign Positive',
      match: {
        kind: 'incident.close',
        text: '{ownAppUserSam}',
        detail: { classification: 'BenignPositive' },
      },
      incident: 'own-app',
      levels: ['2a', '2b'],
      weight: 2,
      why:
        'Zelfde regel, ander verhaal: geverifieerde uitgever, alleen agenda, aangekondigd in ' +
        CHANGE +
        '. De detectie klopt, de handeling is werk.',
    },
    {
      id: 'no-kill-own-app',
      label: 'De agenda-app uit de change niet uitschakelen',
      match: { kind: 'chat.it-request', detail: { subtype: 'app-consent' }, text: 'planbord' },
      forbidden: true,
      incident: 'own-app',
      levels: ['2a', '2b'],
      weight: 1,
      why: 'Wie elke app met offline_access uitzet, zet morgen de planning van een heel team stil.',
    },
    {
      id: 'ticket',
      label: 'Een ticket met wie, wat, wanneer, waar en de volgende stap',
      match: { kind: 'ticket.save' },
      incident: 'consent',
      weight: 2,
      why: 'CERT, de privacy officer en Sales lezen het ticket maandag om acht uur.',
    },
    {
      id: 'handover',
      label: 'De dienst overdragen met de vier velden ingevuld',
      match: { kind: 'handover.submit' },
      weight: 2,
      why: 'De nachtploeg en maandagochtend zitten met wat jij open laat, en met de klanten die terugbellen.',
    },
  ],

  order: [
    {
      before: 'check-audit',
      after: 'escalate-cert',
      why: 'Escaleer met de toestemming in beeld: wie, welke app, welke scopes, sinds vrijdag.',
    },
    {
      before: 'check-audit',
      after: 'remove-grant',
      why: 'Kijk eerst wie de app toestemming gaf. Na het intrekken vraagt IT niet meer hoeveel grants er waren.',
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
          name: 'de accounts die toestemming gaven',
          forms: ['[a-z]+\\.[a-z-]+@noordkabel\\.example'],
          why: 'Noem beide accounts: wie de app toegang gaf tot een postvak.',
        },
        {
          name: 'de app',
          forms: ['docusafe', '[0-9a-f]{8}-[0-9a-f]{4}-'],
          why: 'Naam en AppId: daarmee zoekt IT de grant en CERT de Graph-log.',
        },
      ],
      senior:
        '{victim} ({victimName}, accountmanager) en {consenter2} ({consenter2Name}), beiden Sales. App {appName}, AppId {appId}, onbekende uitgever. Graph-verkeer vanaf {appIp}.',
    },
    {
      field: 'ticket.what',
      label: 'Wat',
      elements: [
        {
          name: 'de aanval in een zin',
          forms: ['toestemming', 'consent', 'grant', 'OAuth', 'app', 'Graph'],
          why: 'Een zin die het verschil maakt: geen gestolen wachtwoord, een app met toestemming.',
        },
        {
          name: 'het oordeel',
          forms: ['true positive', 'incident', 'bevestigd', 'fraude', 'kwaadaardig'],
          why: 'Zeg dat het echt is.',
        },
      ],
      senior:
        'True Positive. Toestemmingsphishing: twee medewerkers gaven vrijdag een app van de aanvaller Mail.Read, Mail.Send en offline_access. Sindsdien leest de app beide postvakken via Graph; zondag 17:40 stuurde hij {customerCount} klanten een valse betaalwijziging uit naam van {victimName}.',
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
          why: 'Logs staan in UTC, de klok in Amsterdam. De verzending van 16:40 UTC is 17:40 op de klok.',
        },
      ],
      senior:
        'Phishing vrijdag 14:10 UTC, toestemming {victimSam} 14:14 UTC, {consenter2Sam} 15:02 UTC. Graph-verkeer vanaf vrijdag 14:20 UTC. Valse betaalwijziging zondag 16:40 tot 16:46 UTC (17:40 lokaal).',
    },
    {
      field: 'ticket.where',
      label: 'Waar',
      elements: [
        {
          name: 'de tabellen',
          forms: [
            'AuditLogs',
            'MicrosoftGraphActivityLogs',
            'OfficeActivity',
            'AADNonInteractiveUserSignInLogs',
            'EmailEvents',
          ],
          why: 'Noem de bronnen zodat CERT de query kan herhalen.',
        },
      ],
      senior:
        'AuditLogs (Consent to application, twee keer), MicrosoftGraphActivityLogs (GET op mail en contactpersonen, POST /me/sendMail, AppId {appId}, IP {appIp}), OfficeActivity (MailItemsAccessed en Send met dezelfde AppId), AADNonInteractiveUserSignInLogs (tokens voor de app vanaf {appIp}), EmailEvents (de phish en de uitgaande mail).',
    },
    {
      field: 'ticket.nextStep',
      label: 'Volgende stap',
      elements: [
        {
          name: 'de aangevraagde acties',
          forms: [
            'toestemming',
            'grant',
            'uitgeschakeld',
            'ingetrokken',
            'privacy',
            'CERT',
            'klant',
          ],
          why: 'Wat heb je uitgezet: grant weg, app uit, privacy officer en CERT erbij.',
        },
      ],
      senior:
        'Toestemming ingetrokken en {appName} uitgeschakeld via IT-beheer, sessies van beide accounts ingetrokken, {lookalike} geblokkeerd. Privacy officer ingelicht. CERT neemt over: klanten terugbellen met Sales, aangifte, nagaan welke mail is gelezen.',
    },
    {
      field: 'handover.open',
      label: 'Open incidenten',
      elements: [
        {
          name: 'incidentnummers',
          forms: ['\\b1\\d{4}\\b'],
          why: 'De volgende ploeg zoekt op nummer.',
        },
      ],
      senior:
        'Incident {nr:Microsoft Graph}, de app in de postvakken van {victimSam} en {consenter2Sam}: bij CERT. De agenda-app van {ownAppUserSam}: gesloten als BenignPositive (change ' +
        CHANGE +
        ').',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      elements: [
        {
          name: 'wat je deed',
          forms: ['ingetrokken', 'uitgeschakeld', 'privacy', 'CERT', 'geblokkeerd', 'grant'],
          why: 'Zodat de volgende ploeg niet opnieuw begint.',
        },
      ],
      senior:
        'Grants ingetrokken en app uitgeschakeld, sessies ingetrokken, domein geblokkeerd, privacy officer gemaild, geescaleerd naar CERT.',
    },
    {
      field: 'handover.pending',
      label: 'Wat open',
      elements: [
        {
          name: 'wat loopt',
          forms: ['CERT', 'klant', 'privacy', 'Sales', 'terugbellen', 'wacht'],
          why: 'Open acties zonder eigenaar verdwijnen.',
        },
      ],
      senior:
        'Twee klanten hebben gebeld; {customerCount} kregen de mail. Wie ze terugbelt, regelt CERT maandag met Sales. De privacy officer beslist morgen over de AVG-melding.',
    },
    {
      field: 'handover.first',
      label: 'Wat de volgende ploeg als eerste doet',
      elements: [
        {
          name: 'een concrete eerste handeling',
          forms: ['controleer', 'AuditLogs', 'Graph', 'toestemming', 'klant', 'CERT'],
          why: 'Bepaalt de eerste minuten van de volgende dienst.',
        },
      ],
      senior:
        'In AuditLogs nagaan of nog iemand toestemming gaf aan een app met Mail.Read of Mail.Send, en in MicrosoftGraphActivityLogs of {appId} na het intrekken nog iets probeerde.',
    },
  ],

  debrief: {
    firstQuarter:
      'In het eerste kwartier lag het klaar: de regel op mail via Graph in de wachtrij, een gemelde phishingmail van vrijdag in het SOC-postvak, en om 18:18 een klant aan de telefoon. De link in die mail ging naar login.microsoftonline.com: de vraag is niet welke pagina nagemaakt was, maar welke app toestemming vroeg.',
    consequences: [
      {
        id: 'grant-stays',
        when: { missed: ['remove-grant'] },
        text: 'De grant van {appName} blijft staan. Om 21:10 haalt de app met de refresh token een nieuw token en leest verder. Maandag krijgt {victimName} weer een "gedeeld document"; een klik en de app is terug, zonder dat er om toestemming wordt gevraagd.',
      },
      {
        id: 'second-unseen',
        when: { missed: ['find-second'] },
        text: 'Niemand noemt {consenter2Name}. Dat postvak is net zo lang gelezen; de privacy officer en CERT weten het niet, en de klanten van {consenter2Name} worden niet gewaarschuwd.',
      },
      {
        id: 'avg-late',
        when: { missed: ['privacy'] },
        text: 'De privacy officer hoort het dinsdag van Sales. De 72 uur voor de melding bij de AP liepen al sinds zondagavond; de melding gaat te laat de deur uit, met een verklaring waarom.',
      },
      {
        id: 'own-app-off',
        when: {
          happened: {
            kind: 'chat.it-request',
            detail: { subtype: 'app-consent' },
            text: 'planbord',
          },
        },
        text: 'Planbord Agenda staat uit. Maandagochtend ziet team Projecten de planning niet in de agenda; applicatiebeheer belt de shift lead over een change die het SOC heeft teruggedraaid.',
        levels: ['2a', '2b'],
      },
    ],
    doubt:
      'Waar ik twijfelde: de regel voor app-toestemming ging vrijdag al af op {victimSam}, en de weekendploeg sloot hem zonder de app te bekijken. Je ziet dat alleen bij de gesloten incidenten. En de agenda-app van vanavond vroeg ook offline_access; het verschil zat in de uitgever, de scopes zonder mail, en de change. Microsoft zegt het zelf: een wachtwoordreset of MFA helpt niet tegen een grant.',
    slow: [
      'Klanten terugbellen gaat via Sales en de accountmanagers; op zondagavond is daar niemand.',
      'Welke mail de app las, staat in de Graph-log en MailItemsAccessed over drie dagen; dat doorlopen kost CERT een dag.',
      'MicrosoftGraphActivityLogs moet per tenant worden aangezet en kost opslag. In veel werkplekken staat hij uit; dan zie je alleen OfficeActivity, met een half uur vertraging.',
    ],
  },

  byLevel: {
    '0': {
      debrief: {
        firstQuarter:
          'Op de rondleiding lag alles klaar. Het ging erom dat je ziet waar elk stuk staat: de mail in EmailEvents, de klik in UrlClickEvents, de toestemming in AuditLogs, wat de app deed in MicrosoftGraphActivityLogs en OfficeActivity. En dat de grant weg moet, niet alleen het wachtwoord.',
      },
    },
    '1': {
      debrief: {
        firstQuarter:
          'In het eerste kwartier lag het klaar: de regel op mail via Graph, de gemelde mail van vrijdag en de klant aan de telefoon. Op niveau 1 is het genoeg om de toestemming in AuditLogs te vinden, de grant te laten intrekken en het te escaleren.',
      },
    },
    '2b': {
      debrief: {
        firstQuarter:
          'Op 2b kwam de regel pas na achten, omdat de Graph-log achterliep. Wat er wel was: de klant aan de telefoon, de gemelde mail in het SOC-postvak, en AuditLogs. Wie op de naam van de accountmanager in AuditLogs zocht, vond de toestemming van vrijdag binnen vijf minuten.',
      },
    },
  },

  tour: {
    steps: [
      {
        window: 'mail',
        task: 'Open in het SOC-postvak de melding "Gemeld als phishing". Naar welk domein gaat de link, en welke rechten vraagt hij (scope)?',
        done: { kind: 'mail.open', text: 'Gemeld als phishing' },
      },
      {
        window: 'logs',
        task: 'Draai een query op EmailEvents voor het afzenderdomein: bij hoeveel mensen van Sales kwam de mail aan?',
        done: { kind: 'logs.run', text: 'EmailEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op UrlClickEvents: wie klikte op de link?',
        done: { kind: 'logs.run', text: 'UrlClickEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op AuditLogs naar "Consent to application": wie gaf welke app toestemming, en met welke scopes?',
        done: { kind: 'logs.run', text: 'AuditLogs' },
      },
      {
        window: 'logs',
        task: 'Draai een query op MicrosoftGraphActivityLogs voor de AppId: wat deed de app, vanaf welk IP, en sinds wanneer?',
        done: { kind: 'logs.run', text: 'MicrosoftGraphActivityLogs' },
      },
      {
        window: 'logs',
        task: 'Draai een query op OfficeActivity met dezelfde AppId: dezelfde reads en de verzonden mail, in het postvak gezien.',
        done: { kind: 'logs.run', text: 'OfficeActivity' },
      },
      {
        window: 'chat',
        task: 'Vraag in #servicedesk met "Verzoek IT-beheer" om de app-toestemming in te trekken. Doel: de naam van de app.',
        done: { kind: 'chat.it-request', detail: { subtype: 'app-consent' } },
      },
      {
        window: 'mail',
        task: 'Mail privacy@noordkabel.example: een app las twee postvakken met klantgegevens.',
        done: { kind: 'mail.send', text: 'privacy' },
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
        title: 'De gedeelde offerte',
        query: `EmailEvents
| where TimeGenerated > ago(3d)
| where SenderFromDomain == "${LOOKALIKE}"
| project TimeGenerated, RecipientEmailAddress, Subject, DeliveryAction, DeliveryLocation, AuthenticationDetails`,
      },
      {
        table: 'UrlClickEvents',
        title: 'Wie klikte',
        query: `UrlClickEvents
| where TimeGenerated > ago(3d)
| where Url has "${APP.appId}"
| project TimeGenerated, AccountUpn, ActionType, IPAddress, Url`,
      },
      {
        table: 'AuditLogs',
        title: 'Toestemming aan apps',
        query: `AuditLogs
| where TimeGenerated > ago(3d)
| where OperationName == "Consent to application"
| extend User = tostring(InitiatedBy.user.userPrincipalName), IP = tostring(InitiatedBy.user.ipAddress), App = tostring(TargetResources[0].displayName)
| mv-expand Prop = TargetResources[0].modifiedProperties
| where tostring(Prop.displayName) == "ConsentAction.Permissions"
| project TimeGenerated, User, IP, App, Permissions = tostring(Prop.newValue)`,
      },
      {
        table: 'MicrosoftGraphActivityLogs',
        title: 'Wat de app deed',
        query: `MicrosoftGraphActivityLogs
| where TimeGenerated > ago(3d)
| where AppId == "${APP.appId}"
| summarize Calls = count(), First = min(TimeGenerated), Last = max(TimeGenerated), Uris = make_set(RequestUri, 5) by UserId, IPAddress, RequestMethod, UserAgent`,
      },
      {
        table: 'OfficeActivity',
        title: 'Het postvak, met AppId',
        query: `OfficeActivity
| where TimeGenerated > ago(3d)
| where AppId == "${APP.appId}"
| summarize Rows = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by UserId, Operation, ClientIP`,
      },
    ],
  },

  notifications: {
    required: [],
    why: 'Deze avond dien jij geen melding in. Er is geen storing van de dienstverlening, dus geen Cbw-melding. Over een AVG-melding beslist de privacy officer; jouw taak is dat die het vanavond weet.',
  },
}
