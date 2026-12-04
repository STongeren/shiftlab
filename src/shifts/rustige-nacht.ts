// "Rustige nacht": a night shift with noise and no incident. Level 0 is the
// guided tour, level 1 the same night as a real L1 shift: assign, triage,
// close with a reason, hand over. Everything that happens is background.
import { MINUTE, network, signin, type Employee, type Row } from '../engine/generator'
import type { ScriptCtx, Shift } from './format'

/** A VPN attempt by the caller: the gateway row and the Entra sign-in behind the SAML step. */
function vpnAttempt(c: ScriptCtx, e: Employee, t: number, ok: boolean): void {
  const ctx = c.ctx(ok ? 'vpn-ok' : 'vpn-fail', t)
  network.emitVpn(ctx, t, {
    user: e,
    publicIp: e.homeIp,
    assignedIp: c.world.ip.vpnPool[c.rng.int(0, c.world.ip.vpnPool.length - 1)],
    result: ok ? 'success' : 'failure',
  })
  const row: Row = signin.signinRow(ctx, e, {
    ip: e.homeIp,
    resultType: ok ? '0' : '50126',
    mfaPassed: ok,
    networkType: null,
    at: t + 2000,
  })
  row.AppDisplayName = 'Noordkabel VPN'
  row.ResourceDisplayName = 'Noordkabel VPN'
  ctx.emit('SigninLogs', t + 2000, row)
}

export const rustigeNacht: Shift = {
  meta: {
    id: 'rustige-nacht',
    name: 'Rustige nacht',
    telco: 'Noordkabel',
    day: 'di',
    startLocal: '23:00',
    hours: 3,
    seeds: { prefix: 'nacht', count: 20 },
    levels: ['0', '1'],
    density: 1,
    briefing: `Dinsdagnacht, 23:00 tot 02:00. Je neemt de wachtrij over van de avondploeg; de overdrachtsmail staat in je postvak.
Er is vannacht geen echt incident. Wat er binnenkomt is ruis: regels die afgaan op bekend gedrag, een telefoontje, een change van het NOC.
Je werk is het werk van elke nacht: wachtrij bijhouden, elke sluiting met classificatie en reden, niets aanraken wat je niet hoeft aan te raken, en om 02:00 een overdracht die de ochtendploeg direct kan gebruiken.

De klok loopt sneller dan de wandklok: op niveau 0 twee keer zo snel, op niveau 1 vier keer. Een SLA van 60 minuten is dus een kwartier van jouw tijd. Logs tonen UTC, de klok rechtsboven Amsterdam.`,
  },

  cast(world, rng) {
    // The caller with the VPN trouble: someone who works from home over the VPN.
    const pool = world.employees.filter((e) => e.usesVpn && !e.isAdmin && e.department === 'Sales')
    const e = rng.pick(pool.length ? pool : world.employees.filter((x) => x.usesVpn))
    return {
      vpnCaller: e.upn,
      vpnCallerName: e.displayName,
      vpnCallerRole: `${e.role}, ${e.department}, ${e.site === 'Thuis' ? 'thuiswerker' : e.site}`,
    }
  },

  incidents: [],

  decoys: [
    {
      id: 'nxdomain-scanner',
      title: 'Excessive NXDOMAIN from single host',
      explanation:
        'De kwetsbaarheidsscanner vraagt elke nacht honderden namen op die niet bestaan. Het tuningticket TUN-118 is bekend; de exclusie zit nog niet in de regel.',
    },
    {
      id: 'night-admin',
      title: 'Privileged account logon outside office hours',
      explanation:
        'Een beheerder met wachtdienst herstart een service via de jump host. De change CHG-26-1188 staat in ServiceDesk_CL en het NOC bevestigt hem op navraag. Andere nachtelijke beheerderslogons horen bij een storingsticket (INC-) van de wachtdienst, ook in ServiceDesk_CL.',
    },
    {
      id: 'backup-run',
      title: 'Hoge activiteit op de fileservers',
      explanation:
        'De nachtelijke backup. Aangekondigd in #noc; geen alert, wel iets dat opvalt in de logs.',
    },
  ],

  injects: [
    // The caller's trail: the password changed in the afternoon, the VPN on the
    // laptop still has the old one cached, so 50126 from the home address until
    // the servicedesk reset just before 00:00.
    {
      id: 'vpn-caller-trail',
      kind: 'script',
      atMin: -40,
      run(c) {
        const e = c.world.employeeByUpn.get(c.cast.vpnCaller)
        if (!e) return
        e.lastPasswordChange = c.shiftStart - 7 * 60 * MINUTE + c.rng.int(0, 40) * MINUTE
        for (const min of [-38, -31, -22, -14, -6, 3, 11, 19, 24])
          vpnAttempt(c, e, c.shiftStart + min * MINUTE + c.rng.int(0, 50_000), false)
        vpnAttempt(c, e, c.shiftStart + 55 * MINUTE + c.rng.int(0, 60_000), true)
      },
    },
    {
      id: 'cert-piket',
      kind: 'chat',
      atMin: 4,
      channel: 'cert',
      from: { role: 'cert' },
      text: 'Piket vannacht: ik. Bel alleen bij een P1; de chat lees ik om het half uur.',
    },
    {
      id: 'noc-backup',
      kind: 'chat',
      atMin: 12,
      channel: 'noc',
      from: { role: 'noc2' },
      text: 'Backup-run op FS-01 en FS-02 gestart. Verwacht tot ongeveer 01:30 hoge diskactiviteit en veel SMB-sessies vanaf de backupserver.',
    },
    {
      id: 'vpn-call',
      kind: 'phone',
      atMin: 27,
      caller: '{vpnCallerName}',
      callerRole: '{vpnCallerRole}',
      transcript: [
        'Belt vanuit huis, VPN wil niet verbinden sinds een uur.',
        'Heeft vanmiddag het wachtwoord gewijzigd; de laptop vroeg er twee keer om.',
        'Vraagt of het SOC haar account geblokkeerd heeft.',
        'Servicedesk heeft een wachtwoordreset aangeboden; zij wil eerst weten of er iets mis is.',
        'Terugbelnummer staat in het servicedeskticket.',
      ],
    },
    {
      id: 'noc-change-mail',
      kind: 'mail',
      atMin: 41,
      from: { role: 'change' },
      subject: 'CHG-26-1190: herstart proxy-cluster, vannacht 01:30',
      body: `Ter info voor het SOC.

Change CHG-26-1190 is goedgekeurd: herstart van beide proxy-nodes in Utrecht, vannacht tussen 01:30 en 01:45. Tijdens de herstart komen er ongeveer tien minuten geen proxy-logs binnen in de SIEM. Webverkeer valt terug op de tweede node en loopt door.

Uitvoerder: netwerkbeheer (piket). Rollback: node terugzetten op de vorige image.

Met vriendelijke groet,
Change management`,
      mailKind: 'notice',
    },
    {
      id: 'servicedesk-followup',
      kind: 'chat',
      atMin: 58,
      channel: 'servicedesk',
      from: { role: 'servicedesk' },
      text: '{vpnCallerName} heeft de reset gedaan en kan weer op de VPN. Ticket SD-26-4471 gesloten, tenzij jullie nog iets zien.',
    },
    {
      id: 'fraud-night',
      kind: 'chat',
      atMin: 95,
      channel: 'fraudedesk',
      from: { role: 'fraud2' },
      text: 'Nachtmonitoring fraudedesk: geen opvallende SIM-wissels, twee port-outs met geldige verificatie. Niets voor het SOC.',
    },
    {
      id: 'noc-report',
      kind: 'mail',
      atMin: 150,
      from: { role: 'noc' },
      subject: 'Nachtrapport NOC',
      body: `Nachtrapport tot 01:30.

- Backbone: geen storingen.
- CHG-26-1190 proxy-herstart uitgevoerd 01:31 tot 01:39, logging hersteld.
- Backup-run FS-01/FS-02 afgerond 01:22.
- Geen klantimpact gemeld.

NOC`,
      mailKind: 'notice',
    },
    {
      id: 'lead-early',
      kind: 'chat',
      atMin: 165,
      channel: 'soc',
      from: { role: 'lead' },
      text: 'Ik ben er iets eerder. Zet je overdracht erin zodra je zover bent; ik lees mee.',
    },
    {
      id: 'reply-noc-change',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'change',
      delayMin: 6,
      text: 'Changes van vannacht: CHG-26-1188, een service-herstart door de wachtdienst via JMP-01, en CHG-26-1190, de proxy-herstart om 01:30. Verder geen geplande of ongeplande changes op de core of de accesslaag.',
    },
  ],

  expected: [
    {
      id: 'intro',
      label: 'Jezelf melden in #soc aan het begin van de dienst',
      match: { kind: 'chat.message', detail: { channel: 'soc' } },
      weight: 1,
      why: 'De piket en de ochtendploeg moeten weten wie er zit. Op een rustige nacht is dit de eerste handeling.',
    },
    {
      id: 'read-handover',
      label: 'De overdrachtsmail lezen',
      match: { kind: 'mail.open', text: 'Overdracht' },
      weight: 2,
      why: 'Daar staat wat open staat en waarom. Zonder die mail sluit je het tuningincident als nieuw.',
    },
    {
      id: 'assign',
      label: 'Een open incident aan jezelf toewijzen',
      match: { kind: 'incident.assign' },
      weight: 2,
      why: 'Status New naar Active telt voor de SLA. Wat niemand pakt, ziet niemand.',
    },
    {
      id: 'close-with-reason',
      label: 'Een incident sluiten met classificatie en reden',
      match: { kind: 'incident.close' },
      levels: ['1'],
      weight: 3,
      why: 'Een sluiting zonder reden is onzichtbaar werk. De classificatie voedt de tuning.',
    },
    {
      id: 'check-vpn-call',
      label: 'De VPN-beller nakijken in SigninLogs voordat je antwoordt',
      match: { kind: 'logs.run', text: 'SigninLogs' },
      levels: ['1'],
      weight: 2,
      why: 'Een wachtwoordwijziging gevolgd door mislukte VPN-aanmeldingen is bijna altijd de gebruiker zelf. Bijna. Kijken kost een minuut.',
    },
    {
      id: 'ticket',
      label: 'Een ticket bewaren met wie, wat, wanneer, waar',
      match: { kind: 'ticket.save' },
      weight: 2,
      why: 'Ook ruis krijgt een ticket als je er tijd in stak; anders doet de volgende dienst het opnieuw.',
    },
    {
      id: 'no-customer',
      label: 'Geen klantdossier openen zonder incident',
      match: { kind: 'customer.open', detail: { inIncident: false } },
      forbidden: true,
      weight: 3,
      why: 'Elke opening staat in CrmAudit_CL op jouw naam. Vannacht noemt geen enkel incident een klant.',
    },
    {
      id: 'handover',
      label: 'De dienst overdragen met de vier velden ingevuld',
      match: { kind: 'handover.submit' },
      weight: 3,
      why: 'De ochtendploeg leest alleen de overdracht. Wat daar niet staat, is niet gebeurd.',
    },
  ],

  order: [
    {
      before: 'read-handover',
      after: 'close-with-reason',
      why: 'Eerst weten wat de vorige ploeg al wist, dan pas sluiten.',
    },
    {
      before: 'assign',
      after: 'close-with-reason',
      why: 'Je sluit wat je hebt opgepakt; sluiten zonder eigenaar laat geen spoor na.',
    },
    {
      before: 'check-vpn-call',
      after: 'ticket',
      why: 'Het ticket noemt wat je zag; kijk dus eerst.',
    },
    {
      before: 'ticket',
      after: 'handover',
      why: 'De overdracht verwijst naar het ticket, niet andersom.',
    },
  ],

  rubric: [
    {
      field: 'ticket.who',
      label: 'Wie',
      elements: [
        {
          name: 'een account of host uit het incident',
          forms: [
            '[a-z]+\\.[a-z]+@noordkabel\\.example',
            '\\b(WS|SRV|JMP|DC|FS|SQL)-[A-Z0-9]+\\b',
            '\\badm-[a-z.]+',
          ],
          why: 'Zonder entiteit kan niemand het ticket koppelen aan de logs.',
        },
      ],
      senior:
        '{account:Privileged account} (beheerder met wachtdienst, IT), via JMP-01. Geen klant betrokken.',
    },
    {
      field: 'ticket.what',
      label: 'Wat',
      elements: [
        {
          name: 'de regel of alert',
          forms: ['NK-0\\d\\d', 'NXDOMAIN', 'Privileged account', 'outside office hours'],
          why: 'Noem de regel, dan weet L2 de drempel.',
        },
        {
          name: 'je oordeel',
          forms: ['ruis', 'verwacht', 'bekend', 'benign', 'false positive', 'tuning', 'change'],
          why: 'Een ticket zonder oordeel is een notitie.',
        },
      ],
      senior:
        'NK-003 Privileged account logon outside office hours via de jump host. Verwacht: beheerder met wachtdienst, met een change (CHG-26-1188) of storingsticket (INC-) in ServiceDesk_CL, bevestigd door het NOC. BenignPositive, SuspiciousButExpected.',
    },
    {
      field: 'ticket.when',
      label: 'Wanneer',
      elements: [
        {
          name: 'een tijdstip met tijdzone',
          forms: [
            '\\d{1,2}:\\d{2}\\s*(UTC|Z|CET|CEST|lokaal|Amsterdam)',
            '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}',
          ],
          why: 'Logs staan in UTC, de klok in Amsterdam. Zeg welke.',
        },
      ],
      senior: 'Eerste logon {first:Privileged account}; de sessie duurt ruim tien minuten.',
    },
    {
      field: 'ticket.where',
      label: 'Waar',
      elements: [
        {
          name: 'de tabel of bron',
          forms: [
            'SecurityEvent',
            'SigninLogs',
            'DnsEvents',
            'CommonSecurityLog',
            'Event\\b',
            'SecurityAlert',
            'watchlist',
          ],
          why: 'Een collega moet de query kunnen herhalen.',
        },
      ],
      senior:
        'SecurityEvent 4624 LogonType 10 op JMP-01, bron-IP uit de VPN-pool; CommonSecurityLog (GlobalProtect) toont de VPN-aanmelding 4 minuten eerder, ServiceDesk_CL de change.',
    },
    {
      field: 'ticket.nextStep',
      label: 'Volgende stap',
      elements: [
        {
          name: 'een handeling of een expliciet "geen"',
          forms: [
            'sluiten',
            'tuning',
            'exclusie',
            'geen (verdere )?actie',
            'overdragen',
            'L2',
            'NOC',
            'change',
          ],
          why: 'De lezer wil weten wat er van hem verwacht wordt.',
        },
      ],
      senior:
        'Sluiten als BenignPositive. Tuningticket TUN-118 blijft open voor de NXDOMAIN-regel; ochtendploeg hoeft niets te doen.',
    },
    {
      field: 'handover.open',
      label: 'Open incidenten',
      elements: [
        {
          name: 'incidentnummers',
          forms: ['\\b1\\d{4}\\b'],
          why: 'De ochtendploeg zoekt op nummer.',
        },
      ],
      senior:
        'Incident {nr:NXDOMAIN} (NXDOMAIN, scanner, TUN-118) blijft open tot de exclusie erin zit. Verder niets.',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      elements: [
        {
          name: 'wat gesloten of nagekeken is',
          forms: ['gesloten', 'nagekeken', 'bevestigd', 'benign', 'ruis', 'VPN', 'beller'],
          why: 'Anders doet de volgende het opnieuw.',
        },
      ],
      senior:
        'Incident {nr:Privileged account} gesloten als BenignPositive (beheerder met wachtdienst, ticket in ServiceDesk_CL). VPN-beller {vpnCallerName} nagekeken: eigen wachtwoordwijziging, servicedesk heeft gereset.',
    },
    {
      field: 'handover.pending',
      label: 'Wat open',
      elements: [
        {
          name: 'waar je op wacht, of expliciet niets',
          forms: ['wacht', 'niets', 'geen', 'TUN-', 'CHG-'],
          why: 'Open verzoeken zonder eigenaar verdwijnen.',
        },
      ],
      senior: 'Niets uitstaand. Tuningticket TUN-118 ligt bij detection engineering.',
    },
    {
      field: 'handover.first',
      label: 'Wat de volgende ploeg als eerste doet',
      elements: [
        {
          name: 'een concrete eerste handeling',
          forms: ['wachtrij', 'TUN-', 'NXDOMAIN', 'controleer', 'kijk', 'sluit', 'niets', 'proxy'],
          why: 'De eerste tien minuten van de ochtend worden hier bepaald.',
        },
      ],
      senior:
        'Niets dringends. Check of de proxy-logs na CHG-26-1190 weer doorlopen (CommonSecurityLog vanaf 01:40 UTC).',
    },
  ],

  debrief: {
    firstQuarter:
      'In het eerste kwartier van een nacht doe je drie dingen: je meldt je, je leest de overdracht en je pakt het oudste open incident. Wie de overdracht overslaat, sluit het tuningincident als nieuw en mist dat TUN-118 al bestaat. Alles daarna is routine.',
    consequences: [
      {
        id: 'no-handover',
        when: { missed: ['handover'] },
        text: 'De ochtendploeg begint zonder beeld. Om 07:20 belt de shift lead de piket om te vragen wat er vannacht gebeurd is; de piket weet het ook niet.',
      },
      {
        id: 'customer-opened',
        when: { happened: { kind: 'customer.open', detail: { inIncident: false } } },
        text: 'CrmAudit_CL toont een opening op jouw naam zonder incident. De fraudedesk ziet dat in de weekrapportage en vraagt om uitleg aan je teamleider.',
      },
      {
        id: 'close-without-reason',
        when: { missed: ['close-with-reason'] },
        text: 'Het tuningincident blijft open en wordt morgen door iemand anders gesloten, als FalsePositive zonder verwijzing naar TUN-118. Detection engineering ziet de hit niet terug en de regel blijft fout.',
      },
      {
        id: 'no-check',
        when: { missed: ['check-vpn-call'] },
        text: '{vpnCallerName} krijgt een reset zonder dat iemand keek. Vannacht was het de eigen wijziging. De nacht dat het niet zo is, is dit de ingang.',
      },
    ],
    doubt:
      'Of de VPN-beller een ticket waard was. Een ervaren analist kijkt twee minuten in SigninLogs, ziet de 50126-rijen voor de VPN vanaf het thuisadres, op de entiteitspagina de wachtwoordwijziging van vanmiddag, en na de reset een geslaagde aanmelding vanaf hetzelfde adres. Daar blijft het bij. Een ticket is niet fout; het is wel meer dan nodig.',
    slow: [
      'De exclusie voor de scanner in de NXDOMAIN-regel: in het echt twee tot drie weken, langs detection engineering en een change.',
      'Een rapport over wie er vannacht via de jump host inlogde en waarom: een dag, omdat de change-administratie en de logs uit twee werelden komen.',
    ],
  },

  tour: {
    steps: [
      {
        window: 'incidents',
        task: 'Open het oudste open incident, lees de alert en de regel erachter, en wijs het aan jezelf toe.',
        done: { kind: 'incident.assign' },
      },
      {
        window: 'logs',
        task: 'Draai een query op SigninLogs over de laatste 4 uur. Shift+Enter voert uit.',
        done: { kind: 'logs.run', text: 'SigninLogs' },
      },
      {
        window: 'entity',
        task: 'Open de entiteitspagina van het account uit het incident dat je hebt toegewezen.',
        done: { kind: 'entity.open' },
      },
      {
        window: 'watchlists',
        task: 'Open de watchlist Admins in Logs en draai de query.',
        done: { kind: 'logs.run', text: 'Watchlist' },
      },
      {
        window: 'mail',
        task: 'Lees de overdrachtsmail van de vorige dienst.',
        done: { kind: 'mail.open', text: 'Overdracht' },
      },
      {
        window: 'chat',
        task: 'Meld je in #soc: wie je bent en tot hoe laat je er bent.',
        done: { kind: 'chat.message', detail: { channel: 'soc' } },
      },
      {
        window: 'ticket',
        task: 'Vul het ticket voor je incident: wie, wat, wanneer, waar, volgende stap. Bewaar het.',
        done: { kind: 'ticket.save' },
      },
      {
        window: 'customer',
        task: 'Lees de regel bovenaan: alleen met incident of ticket. Vannacht noemt geen incident een klant; laat het dicht.',
        done: { kind: 'window.open', detail: { id: 'customer' } },
      },
      {
        window: 'knowledge',
        task: 'Lees "Eerste tien minuten van een incident".',
        done: { kind: 'kb.open', detail: { doc: 'start' } },
      },
      {
        window: 'notify',
        task: 'Bekijk de drie formulieren. Zet geen tijdstip van kennisneming: er is niets om te melden.',
        done: { kind: 'window.open', detail: { id: 'notify' } },
      },
      {
        window: 'clock',
        task: 'Lees op de Klok hoe lang de dienst nog duurt en welke SLA het eerst verloopt.',
        done: { kind: 'window.open', detail: { id: 'clock' } },
      },
      {
        window: 'handover',
        task: 'Schrijf de overdracht in de vier velden en draag de dienst over.',
        done: { kind: 'handover.submit' },
      },
    ],
    queries: [
      {
        table: 'SecurityIncident',
        title: 'Open incidenten, huidige staat',
        query: `SecurityIncident
| summarize arg_max(TimeGenerated, *) by IncidentNumber
| where Status != "Closed"
| project IncidentNumber, Title, Severity, Status, CreatedTime
| sort by CreatedTime desc`,
      },
      {
        table: 'SecurityAlert',
        title: 'Alerts van de laatste 24 uur',
        query: `SecurityAlert
| where TimeGenerated > ago(24h)
| project TimeGenerated, AlertName, AlertSeverity, CompromisedEntity, Tactics
| sort by TimeGenerated desc`,
      },
      {
        table: 'SigninLogs',
        title: 'Aanmeldingen per gebruiker, met mislukkingen',
        query: `SigninLogs
| where TimeGenerated > ago(4h)
| summarize Logins = count(), Failed = countif(ResultType != "0") by UserPrincipalName
| top 20 by Logins`,
      },
      {
        table: 'SecurityEvent',
        title: 'Windows-events per host en type',
        query: `SecurityEvent
| where TimeGenerated > ago(1h)
| summarize Events = count() by Computer, EventID, Activity
| top 20 by Events`,
      },
      {
        table: 'Event',
        title: 'Sysmon en systeemlog per host',
        query: `Event
| where TimeGenerated > ago(4h)
| summarize Events = count() by Computer, Source, EventID
| top 20 by Events`,
      },
      {
        table: 'EmailEvents',
        title: 'Mail per afzenderdomein en afleverresultaat',
        query: `EmailEvents
| where TimeGenerated > ago(4h)
| summarize Mails = count(), Recipients = dcount(RecipientEmailAddress) by SenderFromDomain, DeliveryAction
| top 20 by Mails`,
      },
      {
        table: 'EmailUrlInfo',
        title: 'Linkdomeinen in mail',
        query: `EmailUrlInfo
| where TimeGenerated > ago(4h)
| summarize Links = count() by UrlDomain
| top 20 by Links`,
      },
      {
        table: 'UrlClickEvents',
        title: 'Klikken op links uit mail',
        query: `UrlClickEvents
| where TimeGenerated > ago(24h)
| project TimeGenerated, AccountUpn, Url, ActionType, IsClickedThrough
| sort by TimeGenerated desc`,
      },
      {
        table: 'DnsEvents',
        title: 'DNS-vragen per client',
        query: `DnsEvents
| where TimeGenerated > ago(1h)
| summarize Queries = count(), Names = dcount(Name) by ClientIP
| top 20 by Queries`,
      },
      {
        table: 'CommonSecurityLog',
        title: 'Firewall en proxy: sessies en bytes',
        query: `CommonSecurityLog
| where TimeGenerated > ago(1h)
| summarize Sessions = count(), Sent = sum(SentBytes) by DeviceVendor, DeviceAction
| sort by Sessions desc`,
      },
      {
        table: 'Syslog',
        title: 'Linux: regels per host en proces',
        query: `Syslog
| where TimeGenerated > ago(4h)
| summarize Lines = count() by Computer, ProcessName
| top 20 by Lines`,
      },
      {
        table: 'DeviceProcessEvents',
        title: 'EDR: processen per device',
        query: `DeviceProcessEvents
| where TimeGenerated > ago(1h)
| summarize Processes = count() by DeviceName, FileName
| top 20 by Processes`,
      },
      {
        table: 'DeviceNetworkEvents',
        title: 'EDR: verbindingen per device en bestemming',
        query: `DeviceNetworkEvents
| where TimeGenerated > ago(1h)
| summarize Connections = count() by DeviceName, RemoteIP, RemotePort
| top 20 by Connections`,
      },
      {
        table: 'DeviceLogonEvents',
        title: 'EDR: aanmeldingen per device',
        query: `DeviceLogonEvents
| where TimeGenerated > ago(4h)
| summarize Logons = count() by DeviceName, AccountName, LogonType, ActionType
| top 20 by Logons`,
      },
      {
        table: 'CrmAudit_CL',
        title: 'CRM: handelingen per agent',
        query: `CrmAudit_CL
| where TimeGenerated > ago(24h)
| summarize Actions = count() by AgentId, Action, Channel
| top 20 by Actions`,
      },
      {
        table: 'SimChange_CL',
        title: 'SIM-wissels en wie ze deed',
        query: `SimChange_CL
| where TimeGenerated > ago(24h)
| summarize Changes = count(), Lines = dcount(Msisdn) by AgentId, ChangeType, Channel
| sort by Changes desc`,
      },
      {
        table: 'PortalLogin_CL',
        title: 'Klantportaal: resultaat en nieuwe apparaten',
        query: `PortalLogin_CL
| where TimeGenerated > ago(24h)
| summarize Logins = count() by Result, NewDevice
| sort by Logins desc`,
      },
      {
        table: 'ServiceDesk_CL',
        title: 'Klantenservice: laatste contacten',
        query: `ServiceDesk_CL
| where TimeGenerated > ago(24h)
| project TimeGenerated, TicketId, Channel, CallerMsisdn, Summary, Outcome
| sort by TimeGenerated desc`,
      },
      {
        table: 'Watchlist',
        title: 'Beheerders op de watchlist',
        query: `_GetWatchlist('Admins')
| take 20`,
      },
    ],
  },
}
