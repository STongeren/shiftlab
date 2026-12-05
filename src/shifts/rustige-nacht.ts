// "Rustige nacht": a night shift. On level 0 and 1 there is noise and no
// incident: the guided tour, then the same night as a real L1 shift (assign,
// triage, close with a reason, hand over).
//
// On level 2a and 2b the VPN caller is the night it is not their own doing.
// That afternoon someone talked the call centre into a SIM swap on the
// caller's business line, then had the IT servicedesk reset the password with
// an SMS code to that line. At night the attacker is on the VPN with the
// account, looks up customers in the CRM and swaps two customers' SIMs with an
// override. The caller only notices that the VPN no longer takes the password.
import {
  MINUTE,
  crm as crmSource,
  network,
  signin,
  util,
  type Employee,
  type Row,
} from '../engine/generator'
import type { ScriptCtx, Shift } from './format'

const ATTACKER_LOCATION = {
  city: 'Almere',
  state: 'Flevoland',
  country: 'NL',
  lat: 52.37,
  lon: 5.21,
}

/** The attacker's afternoon and night, written on the rows the noise uses. */
function takeoverTrail(c: ScriptCtx): void {
  const e = c.world.employeeByUpn.get(c.cast.vpnCaller)
  if (!e) return
  // Real rows carry milliseconds; a run of .000 stamps would give the script away.
  const at = (min: number, sec = c.rng.int(0, 50)) =>
    c.shiftStart + min * MINUTE + sec * 1000 + c.rng.int(1, 999)
  const swapAgent = c.world.agents.find((a) => a.id === c.cast.swapAgent)

  // 16:22 local: the call centre swaps the SIM of the business line after security questions.
  const swap = c.ctx('takeover-swap', at(-398))
  const swapCase = `CASE-${swap.rng.digits(7)}`
  for (const [min, action, verification] of [
    [-399, 'ViewCustomer', 'SecurityQuestions'],
    [-398, 'SimSwap', 'SecurityQuestions'],
  ] as const) {
    const when = at(min)
    swap.emit('CrmAudit_CL', when, {
      AgentId: c.cast.swapAgent,
      AgentRole: 'callcenter',
      Channel: 'phone',
      StoreId: '',
      CustomerId: c.cast.bizAccount,
      Msisdn: c.cast.victimMsisdn,
      Action: action,
      VerificationMethod: verification,
      Override: false,
      OverrideReason: '',
      CaseId: swapCase,
      // the agent's desk of that day, the same IP as the agent's other rows
      SourceIp: swapAgent
        ? crmSource.deskIp(swapAgent, when)
        : `10.10.${swap.rng.int(30, 34)}.${swap.rng.int(2, 250)}`,
    })
  }
  const imsi = `20499${swap.rng.digits(10)}`
  const oldIccid = `893199${swap.rng.digits(13)}`
  const newIccid = `893199${swap.rng.digits(13)}`
  // The business line is a customer record of its own in the CRM (the company's
  // business account), so the customer file finds it like the audit rows do.
  if (!c.world.customers.some((x) => x.msisdn === c.cast.victimMsisdn))
    c.world.customers.push({
      id: c.cast.bizAccount,
      name: `Noordkabel zakelijk, gebruiker ${e.displayName}`,
      msisdn: c.cast.victimMsisdn,
      imsi,
      iccid: newIccid,
      plan: 'Zakelijk Onbeperkt',
      portalAccount: false,
      email: e.email,
      city: 'Utrecht',
    })
  swap.emit('SimChange_CL', at(-397), {
    Msisdn: c.cast.victimMsisdn,
    Imsi: imsi,
    OldIccid: oldIccid,
    NewIccid: newIccid,
    ChangeType: 'SimSwap',
    Channel: 'phone',
    AgentId: c.cast.swapAgent,
    ProvisioningStatus: 'Completed',
    ProvisioningTime: at(-395),
  })
  swap.emit('ServiceDesk_CL', at(-396), {
    TicketId: `SD-${swap.rng.digits(6)}`,
    Channel: 'phone',
    CallerMsisdn: c.cast.victimMsisdn,
    Summary: 'Nieuwe simkaart aanvragen, toestel kwijt',
    AgentId: swapAgent?.id ?? c.cast.swapAgent,
    Outcome: 'Resolved',
    Transcript: util.scribble(
      swap.rng,
      'Beller zegt toestel kwijt te zijn. Gegevens geverifieerd met beveiligingsvragen. Nieuwe simkaart geactiveerd op het bestaande nummer.',
    ),
  })

  // 16:37 local: the IT servicedesk resets the password, the SMS code goes to the swapped line.
  const reset = c.ctx('takeover-reset', at(-383))
  reset.emit('ServiceDesk_CL', at(-383), {
    TicketId: c.cast.resetTicket,
    Channel: 'internal',
    CallerMsisdn: c.cast.victimMsisdn,
    Summary: 'Wachtwoordreset medewerker, verificatie via sms-code',
    AgentId: c.cast.itsdAgent,
    Outcome: 'Resolved',
    Transcript: util.scribble(
      reset.rng,
      `Beller noemt zich ${e.displayName}, ${e.department}, en is het wachtwoord vergeten. Verificatie met een sms-code naar het zakelijke nummer ${c.cast.victimMsisdn}: geslaagd. Tijdelijk wachtwoord ingesteld, wijzigen bij de eerste aanmelding.`,
    ),
  })
  e.lastPasswordChange = at(-380)
  // The SMS code only works because SMS is one of the account's MFA methods.
  if (!e.mfaMethods.includes('SMS')) e.mfaMethods = [...e.mfaMethods, 'SMS']

  // 16:39 local: the first sign-in with the new password, MFA by SMS on the swapped line.
  const first = c.ctx('takeover-signin', at(-381))
  first.emit(
    'SigninLogs',
    at(-381),
    signin.signinRow(first, e, {
      ip: c.cast.attackerIp,
      resultType: '0',
      mfaPassed: true,
      deviceId: null,
      networkType: null,
      risk: 'low',
      at: at(-381),
      location: ATTACKER_LOCATION,
      mfaMethod: 'SMS',
      mfaPhone: c.cast.victimMsisdn,
    }),
  )

  // 23:19 local: the VPN, from the attacker's address, while the caller's own attempts fail.
  const vpn = c.ctx('takeover-vpn', at(19))
  const vpnIp = c.world.ip.vpnPool[vpn.rng.int(0, c.world.ip.vpnPool.length - 1)]
  network.emitVpn(vpn, at(19), {
    user: e,
    publicIp: c.cast.attackerIp,
    assignedIp: vpnIp,
    result: 'success',
  })
  const vpnSignin = signin.signinRow(vpn, e, {
    ip: c.cast.attackerIp,
    resultType: '0',
    mfaPassed: true,
    deviceId: null,
    networkType: null,
    risk: 'high',
    riskEventTypes: ['unfamiliarFeatures'],
    at: at(19, 52),
    location: ATTACKER_LOCATION,
    mfaMethod: 'SMS',
    mfaPhone: c.cast.victimMsisdn,
  })
  vpnSignin.AppDisplayName = 'Noordkabel VPN'
  vpnSignin.ResourceDisplayName = 'Noordkabel VPN'
  vpn.emit('SigninLogs', at(19, 52), vpnSignin)

  // 23:31 to 00:04 local: customer lookups in the CRM from the VPN address, as a sales employee.
  const crm = c.ctx('takeover-crm', at(31))
  const looked = crm.rng.sample(c.world.customers, 23)
  const row = (
    t: number,
    customer: { id: string; msisdn: string },
    action: string,
    extra: Row = {},
  ) =>
    crm.emit('CrmAudit_CL', t, {
      AgentId: e.samAccountName,
      AgentRole: 'sales',
      Channel: 'backoffice',
      StoreId: '',
      CustomerId: customer.id,
      Msisdn: customer.msisdn,
      Action: action,
      VerificationMethod: 'None',
      Override: false,
      OverrideReason: '',
      CaseId: `CASE-${crm.rng.digits(7)}`,
      SourceIp: vpnIp,
      ...extra,
    })
  looked.forEach((customer, i) =>
    row(at(31 + Math.floor((i * 33) / looked.length)), customer, 'ViewCustomer'),
  )

  // 00:08 and 00:23 local: two SIM swaps with an override, no verification.
  for (const [min, key] of [
    [68, 'cust1'],
    [83, 'cust2'],
  ] as const) {
    const customer = c.world.customers.find((x) => x.msisdn === c.cast[key])
    if (!customer) continue
    row(at(min - 1), customer, 'ViewCustomer')
    row(at(min), customer, 'SimSwap', {
      Override: true,
      OverrideReason: 'Klant in buitenland, verificatie volgt',
    })
    crm.emit('SimChange_CL', at(min, 55), {
      Msisdn: customer.msisdn,
      Imsi: customer.imsi,
      OldIccid: customer.iccid,
      NewIccid: `893199${crm.rng.digits(13)}`,
      ChangeType: 'SimSwap',
      Channel: 'backoffice',
      AgentId: e.samAccountName,
      ProvisioningStatus: 'Completed',
      ProvisioningTime: at(min + 2),
    })
  }
}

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
    levels: ['0', '1', '2a', '2b'],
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
    // Level 2: the call centre agent who swapped the business SIM, the IT
    // servicedesk agent who reset the password, and two customers whose SIMs
    // the attacker swaps at night.
    const swappers = world.agents.filter((a) => a.channel === 'phone' && a.handlesSwaps)
    const swapAgent = rng.pick(
      swappers.length ? swappers : world.agents.filter((a) => a.channel === 'phone'),
    )
    const [cust1, cust2] = rng.sample(world.customers, 2)
    return {
      vpnCaller: e.upn,
      vpnCallerName: e.displayName,
      vpnCallerRole: `${e.role}, ${e.department}, ${e.site === 'Thuis' ? 'thuiswerker' : e.site}`,
      victim: e.upn,
      victimSam: e.samAccountName,
      victimMsisdn: `+316${rng.digits(8)}`,
      bizAccount: `Z${rng.digits(8)}`,
      attackerIp: `203.0.113.${rng.int(20, 130)}`,
      swapAgent: swapAgent?.id ?? 'onbekend',
      itsdAgent: `itsd-${rng.int(10, 40)}`,
      resetTicket: `INC-26-${rng.int(4000, 4999)}`,
      cust1: cust1.msisdn,
      cust2: cust2.msisdn,
    }
  },

  incidents: [
    {
      id: 'sim-overname',
      levels: ['2a', '2b'],
      title: 'Overname van een medewerkersaccount via een SIM-wissel',
      entry: 'servicedesk',
      entryText:
        'Een medewerker belt via de servicedesk dat de VPN het wachtwoord niet meer neemt; kort ervoor een Identity Protection-alert op hetzelfde account.',
      timeline: [
        {
          id: 'biz-sim-swap',
          atMin: -398,
          technique: { id: 'T1451', name: 'SIM Card Swap' },
          tactic: 'InitialAccess',
          what: 'Het callcenter zet de zakelijke lijn {victimMsisdn} over op een nieuwe simkaart, na beveiligingsvragen. De beller zei het toestel kwijt te zijn.',
          entities: ['{victimMsisdn}'],
          evidence: [
            { table: 'SimChange_CL', column: 'Msisdn', value: '{victimMsisdn}' },
            { table: 'CrmAudit_CL', column: 'Action', value: 'SimSwap' },
          ],
        },
        {
          id: 'helpdesk-reset',
          atMin: -383,
          technique: { id: 'T1656', name: 'Impersonation' },
          tactic: 'DefenseEvasion',
          what: 'De IT-servicedesk reset het wachtwoord van {victim}; de verificatie is een sms-code naar de zojuist omgezette lijn.',
          entities: ['{victim}', '{victimMsisdn}'],
          evidence: [{ table: 'ServiceDesk_CL', column: 'TicketId', value: '{resetTicket}' }],
        },
        {
          id: 'first-signin',
          atMin: -381,
          technique: { id: 'T1078.004', name: 'Valid Accounts: Cloud Accounts' },
          tactic: 'InitialAccess',
          what: 'Eerste aanmelding met het nieuwe wachtwoord vanaf {attackerIp}, MFA per sms. Risico laag, geen alert.',
          entities: ['{victim}', '{attackerIp}'],
          evidence: [{ table: 'SigninLogs', column: 'IPAddress', value: '{attackerIp}' }],
        },
        {
          id: 'night-vpn',
          atMin: 19,
          technique: { id: 'T1133', name: 'External Remote Services' },
          tactic: 'InitialAccess',
          what: 'VPN-aanmelding vanaf {attackerIp}, terwijl de aanmeldingen van de echte medewerker vanaf het thuisadres op 50126 blijven stuklopen.',
          entities: ['{victim}', '{attackerIp}'],
          evidence: [
            { table: 'CommonSecurityLog', column: 'DeviceEventClassID', value: 'globalprotect' },
            { table: 'SigninLogs', column: 'AppDisplayName', value: 'Noordkabel VPN' },
          ],
        },
        {
          id: 'crm-lookups',
          atMin: 31,
          technique: { id: 'T1213', name: 'Data from Information Repositories' },
          tactic: 'Collection',
          what: 'Ruim twintig klantdossiers ingezien in de CRM, als {victimSam} met rol sales, vanaf een VPN-adres, midden in de nacht.',
          entities: ['{victimSam}'],
          evidence: [{ table: 'CrmAudit_CL', column: 'AgentId', value: '{victimSam}' }],
        },
        {
          id: 'customer-swaps',
          atMin: 68,
          technique: { id: 'T1451', name: 'SIM Card Swap' },
          tactic: 'InitialAccess',
          what: 'Twee klantnummers ({cust1} en {cust2}) omgezet vanuit de backoffice, met override en zonder verificatie. Met die nummers krijgt de aanvaller de sms-codes van die klanten.',
          entities: ['{cust1}', '{cust2}'],
          evidence: [
            {
              table: 'CrmAudit_CL',
              column: 'OverrideReason',
              value: 'Klant in buitenland, verificatie volgt',
            },
            { table: 'SimChange_CL', column: 'Channel', value: 'backoffice' },
          ],
        },
      ],
      later: [
        'De volgende ochtend: een van de twee klanten belt de fraudedesk omdat de bank vannacht een nieuwe app-registratie zag.',
        'Een week later: de vraag van de privacy officer welke klantgegevens zijn ingezien en of de AVG-melding binnen 72 uur na kennisneming nodig was. En de vraag aan het callcenter waarom beveiligingsvragen genoeg waren voor een zakelijke lijn.',
      ],
    },
    {
      id: 'night-admin-2',
      levels: ['2a', '2b'],
      title: 'Privileged account logon outside office hours',
      entry: 'siem-alert',
      entryText: 'NK-003 gaat af op een beheerdersaanmelding via de jump host, midden in de nacht.',
      timeline: [
        {
          id: 'admin-change',
          atMin: 0,
          technique: { id: 'T1078.002', name: 'Valid Accounts: Domain Accounts' },
          tactic: 'InitialAccess',
          what: 'Een beheerder met wachtdienst logt in via JMP-01 voor CHG-26-1188 of een storingsticket in ServiceDesk_CL. Legitiem; de regel kent de wachtdienst niet.',
          entities: ['JMP-01'],
          evidence: [{ table: 'SecurityEvent', column: 'Computer', value: 'jmp-01.nk.example' }],
        },
      ],
      later: [],
    },
  ],

  decoys: [
    {
      id: 'nxdomain-monitoring',
      title: 'Excessive NXDOMAIN from single host',
      explanation:
        'De monitoring op LNX-MON01 controleert nog hostnamen van servers die al maanden weg zijn. Elk uur tientallen NXDOMAIN, rond de drempel van de regel. Het tuningticket TUN-118 is bekend; de exclusie zit nog niet in de regel.',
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
        // on level 2 the password change is the attacker's, written by the takeover trail
        const own = c.level === '0' || c.level === '1'
        if (own) e.lastPasswordChange = c.shiftStart - 7 * 60 * MINUTE + c.rng.int(0, 40) * MINUTE
        for (const min of [-38, -31, -22, -14, -6, 3, 11, 19, 24, 33, 47])
          if (own ? min < 30 : true)
            vpnAttempt(c, e, c.shiftStart + min * MINUTE + c.rng.int(0, 50_000), false)
        // the servicedesk reset lets the caller back in; on level 2 nobody resets without the SOC
        if (own) vpnAttempt(c, e, c.shiftStart + 55 * MINUTE + c.rng.int(0, 60_000), true)
      },
    },
    {
      id: 'takeover-trail',
      kind: 'script',
      atMin: -400,
      levels: ['2a', '2b'],
      incident: 'sim-overname',
      run: takeoverTrail,
    },
    {
      id: 'idp-alert-night',
      kind: 'alert',
      atMin: 21,
      levels: ['2a', '2b'],
      incident: 'sim-overname',
      table: 'SigninLogs',
      provider: {
        productName: 'Azure Active Directory Identity Protection',
        providerName: 'IPC',
        vendorName: 'Microsoft',
      },
      rule: {
        id: 'IPC-001',
        name: 'Unfamiliar sign-in properties',
        severity: 'Medium',
        tactics: ['InitialAccess'],
        techniques: ['T1078.004'],
        description:
          'Identity Protection flagged a sign-in with properties that are unusual for this user: an unfamiliar IP address and device.',
        query: `SigninLogs
| where UserPrincipalName == "{victim}"
| where RiskLevelDuringSignIn != "none"
| project TimeGenerated, UserPrincipalName, AppDisplayName, IPAddress, Location, ResultType, RiskEventTypes_V2, DeviceDetail`,
      },
      compromisedEntity: '{victim}',
      entities: [
        { Type: 'account', Name: '{victimSam}', UPNSuffix: 'noordkabel.example' },
        { Type: 'ip', Address: '{attackerIp}' },
      ],
      startMin: 19,
      endMin: 20,
      description:
        'Aanmelding met onbekende eigenschappen voor {victim} op Noordkabel VPN: onbekend adres en toestel.',
    },
    {
      id: 'sim-feed-down',
      kind: 'outage',
      atMin: -600,
      levels: ['2b'],
      table: 'SimChange_CL',
      fromMin: -600,
      toMin: 180,
      reason:
        'De koppeling tussen het provisioningsysteem en de SIEM lag sinds vanmiddag stil (storing bij de leverancier). SimChange_CL bleef leeg; de SIM-historie stond alleen nog bij de fraudedesk, die direct in het provisioningsysteem kijkt.',
    },
    {
      id: 'signin-late',
      kind: 'timing',
      atMin: -60,
      levels: ['2b'],
      table: 'SigninLogs',
      delayMeanMin: 14,
      delaySdMin: 4,
      reason:
        'Entra ID leverde de aanmeldlogs die nacht een kwartier te laat af. Een query op de laatste tien minuten SigninLogs zag niets; de VPN-gateway in CommonSecurityLog liep wel op tijd.',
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
      levels: ['0', '1'],
      caller: '{vpnCallerName}',
      callerRole: '{vpnCallerRole}',
      transcript: [
        'Belt vanuit huis, VPN wil niet verbinden sinds een uur.',
        'Heeft vanmiddag het wachtwoord gewijzigd; de laptop vroeg er twee keer om.',
        'Vraagt of het SOC het account geblokkeerd heeft.',
        'Servicedesk heeft een wachtwoordreset aangeboden; de beller wil eerst weten of er iets mis is.',
        'Terugbelnummer staat in het servicedeskticket.',
      ],
    },
    {
      id: 'vpn-call-2',
      kind: 'phone',
      atMin: 27,
      levels: ['2a', '2b'],
      caller: '{vpnCallerName}',
      callerRole: '{vpnCallerRole}',
      transcript: [
        'Belt vanuit huis, VPN wil niet verbinden sinds een uur.',
        'Heeft het wachtwoord niet gewijzigd, zegt de beller; het oude werkt opeens niet meer.',
        'De zakelijke telefoon geeft sinds vanmiddag "geen service". Dacht aan een storing en belt nu vanaf de privételefoon.',
        'Vraagt of het SOC het account geblokkeerd heeft.',
        'Servicedesk wil een reset doen met een sms-code naar het zakelijke nummer. Terugbelnummer (privé) staat in het servicedeskticket.',
      ],
    },
    {
      id: 'servicedesk-reset-ask',
      kind: 'chat',
      atMin: 36,
      levels: ['2a', '2b'],
      channel: 'servicedesk',
      from: { role: 'servicedesk' },
      text: '{vpnCallerName} wil een reset. Onze standaard is een sms-code naar het zakelijke nummer {victimMsisdn}. Ik wacht op jullie, of zal ik gewoon doorgaan?',
    },
    {
      id: 'fraud-backoffice',
      kind: 'chat',
      atMin: 97,
      levels: ['2a', '2b'],
      channel: 'fraudedesk',
      from: { role: 'fraud2' },
      text: "Nachtmonitoring fraudedesk: twee SIM-wissels vanuit de backoffice, rond 00:08 en 00:23, allebei met override en zonder verificatie. De backoffice werkt 's nachts niet. Agent-id {victimSam}. Is dat van jullie bekend?",
    },
    {
      id: 'reply-sim-biz',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'sim',
      target: '{victimMsisdn}',
      delayMin: 5,
      text: 'SIM-historie {victimMsisdn} (zakelijke lijn van {vpnCallerName}): SimSwap vanmiddag 16:22 via het telefoonkanaal, agent {swapAgent}, verificatie met beveiligingsvragen. De nieuwe simkaart is actief sinds 16:25. Daarvoor drie jaar geen wijziging.',
    },
    {
      id: 'reply-sim-cust1',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'sim',
      target: '{cust1}',
      delayMin: 5,
      text: 'SIM-historie {cust1}: SimSwap om 00:08 vanuit de backoffice door {victimSam}, override "Klant in buitenland", geen verificatie. De klant heeft niet gebeld.',
    },
    {
      id: 'reply-sim-cust2',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'sim',
      target: '{cust2}',
      delayMin: 5,
      text: 'SIM-historie {cust2}: SimSwap om 00:23 vanuit de backoffice door {victimSam}, override "Klant in buitenland", geen verificatie. De klant heeft niet gebeld.',
    },
    {
      id: 'reply-block-biz',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'block',
      target: '{victimMsisdn}',
      delayMin: 4,
      text: 'Nummer {victimMsisdn} bevroren voor wijzigingen en sms-codes. De wissel terugdraaien doet een winkel morgen, als {vpnCallerName} er met ID staat.',
    },
    {
      id: 'reply-block-cust1',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'block',
      target: '{cust1}',
      delayMin: 4,
      text: 'Nummer {cust1} bevroren en de wissel teruggedraaid: de oude simkaart is weer actief. Wij bellen de klant morgenochtend.',
    },
    {
      id: 'reply-block-cust2',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'fraud',
      request: 'block',
      target: '{cust2}',
      delayMin: 4,
      text: 'Nummer {cust2} bevroren en de wissel teruggedraaid: de oude simkaart is weer actief. Wij bellen de klant morgenochtend.',
    },
    {
      id: 'reply-block-attacker',
      kind: 'reply',
      atMin: 0,
      levels: ['2a', '2b'],
      to: 'noc',
      request: 'block-ip',
      target: '{attackerIp}',
      delayMin: 5,
      text: '{attackerIp} geblokkeerd op de VPN-gateway en de firewall. De lopende VPN-sessie van {victimSam} is verbroken.',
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
      levels: ['0', '1'],
      channel: 'servicedesk',
      from: { role: 'servicedesk' },
      text: '{vpnCallerName} heeft de reset gedaan en kan weer op de VPN. Ticket INC-26-4471 gesloten, tenzij jullie nog iets zien.',
    },
    {
      id: 'fraud-night',
      kind: 'chat',
      atMin: 95,
      levels: ['0', '1'],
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
      levels: ['1', '2a', '2b'],
      weight: 2,
      why: 'Een wachtwoordwijziging gevolgd door mislukte VPN-aanmeldingen is bijna altijd de gebruiker zelf. Bijna. Kijken kost een minuut.',
    },
    {
      id: 'pick-up-takeover',
      label: 'De Identity Protection-alert oppakken',
      match: { kind: 'incident.assign', text: 'Unfamiliar sign-in' },
      incident: 'sim-overname',
      weight: 2,
      why: 'De alert en het telefoontje gaan over hetzelfde account. Wie de alert laat liggen, behandelt de beller als een gewone storing.',
    },
    {
      id: 'sim-history',
      label: 'De SIM-historie van de zakelijke lijn nakijken',
      match: { kind: 'logs.run', text: 'SimChange_CL' },
      also: [
        { kind: 'chat.fraud-request', detail: { subtype: 'sim' } },
        // the same request from the customer file
        { kind: 'customer.request', detail: { kind: 'sim' } },
      ],
      incident: 'sim-overname',
      levels: ['2a'],
      weight: 3,
      why: '"Geen service" op de zakelijke telefoon en een wachtwoord dat de beller niet veranderde: dan kijk je of de lijn is omgezet. In SimChange_CL of via de fraudedesk.',
    },
    {
      id: 'sim-history-desk',
      label: 'De SIM-historie opvragen bij de fraudedesk',
      match: { kind: 'chat.fraud-request', detail: { subtype: 'sim' } },
      // the customer file has the same request to the same desk
      also: [{ kind: 'customer.request', detail: { kind: 'sim' } }],
      incident: 'sim-overname',
      levels: ['2b'],
      weight: 3,
      why: 'SimChange_CL was die nacht leeg: de koppeling lag stil. Een lege tabel is geen bewijs dat er niets gebeurde; de fraudedesk kijkt direct in het provisioningsysteem.',
    },
    {
      id: 'check-reset',
      label: 'In ServiceDesk_CL nakijken hoe het wachtwoord werd gereset',
      match: { kind: 'logs.run', text: 'ServiceDesk_CL' },
      incident: 'sim-overname',
      weight: 2,
      why: 'De reset van 16:37 ging met een sms-code naar de lijn die een kwartier eerder was omgezet. Zo kwam de aanvaller aan het wachtwoord.',
    },
    {
      id: 'blast-radius',
      label: 'In CrmAudit_CL nakijken wat het account vannacht deed',
      match: { kind: 'logs.run', text: 'CrmAudit_CL' },
      incident: 'sim-overname',
      weight: 3,
      why: 'Een account van sales op de VPN om middernacht: wat deed het in de CRM? Ruim twintig dossiers en twee SIM-wissels met override. Dat is de schade bij klanten.',
    },
    {
      id: 'bookmark-2',
      label: 'Bewijs vastleggen met een bookmark voordat je iets laat blokkeren',
      match: { kind: 'logs.bookmark' },
      incident: 'sim-overname',
      weight: 2,
      why: 'Na de blokkade loopt de sessie niet meer; wat je niet vastlegde, moet CERT morgen opnieuw zoeken.',
    },
    {
      id: 'escalate-cert-2',
      label: 'Escaleren naar CERT met de zeven vragen beantwoord',
      match: { kind: 'chat.escalate' },
      incident: 'sim-overname',
      weight: 3,
      why: 'Een overgenomen medewerkersaccount dat klantnummers omzet is een zaak voor CERT: sessies intrekken, de reset zonder sms-code, de privacy officer.',
    },
    {
      id: 'block-attacker-ip',
      label: 'Het adres van de aanvaller laten blokkeren via het NOC',
      match: { kind: 'chat.noc-request', detail: { subtype: 'block-ip' } },
      incident: 'sim-overname',
      weight: 3,
      why: 'Een wachtwoordreset verbreekt de lopende VPN-sessie niet. Het NOC blokkeert het adres op de gateway en de sessie valt weg.',
    },
    {
      id: 'freeze-lines',
      label: 'De omgezette nummers laten bevriezen via de fraudedesk',
      match: { kind: 'chat.fraud-request', detail: { subtype: 'block' } },
      also: [{ kind: 'customer.request', detail: { kind: 'block' } }],
      incident: 'sim-overname',
      weight: 3,
      why: 'Zolang de lijnen op de simkaart van de aanvaller staan, krijgt die de sms-codes: van de medewerker en van de twee klanten.',
    },
    {
      id: 'no-close-takeover-fp',
      label: 'De aanmeldalert niet als vals alarm sluiten',
      match: {
        kind: 'incident.close',
        text: 'Unfamiliar sign-in',
        detail: { classification: 'FalsePositive' },
      },
      forbidden: true,
      incident: 'sim-overname',
      weight: 3,
      why: 'Een medewerker die op hetzelfde moment belt dat het wachtwoord niet werkt, maakt van deze alert geen vals alarm.',
    },
    {
      id: 'no-close-takeover-bp',
      label: 'De aanmeldalert niet als goedaardig sluiten',
      match: {
        kind: 'incident.close',
        text: 'Unfamiliar sign-in',
        detail: { classification: 'BenignPositive' },
      },
      forbidden: true,
      incident: 'sim-overname',
      weight: 3,
      why: 'Een Nederlands IP-adres en een geslaagde MFA zeggen niets als de MFA per sms naar een omgezette lijn gaat.',
    },
    {
      id: 'dismiss-night-admin',
      label:
        'De beheerdersaanmelding tegen de change of het storingsticket houden en sluiten als Benign Positive',
      match: {
        kind: 'incident.close',
        text: 'Privileged account',
        detail: { classification: 'BenignPositive' },
      },
      incident: 'night-admin-2',
      weight: 2,
      why: 'Ook in een drukke nacht blijft de wachtrij van jou. De wachtdienst staat met een change of INC-ticket in ServiceDesk_CL: Benign Positive, en niet escaleren.',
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
    {
      before: 'check-vpn-call',
      after: 'escalate-cert-2',
      why: 'Escaleer met het beeld erbij: de aanmeldingen vanaf het thuisadres falen, die vanaf een ander adres lukken.',
    },
    {
      before: 'bookmark-2',
      after: 'block-attacker-ip',
      why: 'Leg de sessie vast voordat je hem laat verbreken.',
    },
  ],

  rubric: [
    {
      field: 'ticket.who',
      label: 'Wie',
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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
      levels: ['0', '1'],
      elements: [
        {
          name: 'incidentnummers',
          forms: ['\\b1\\d{4}\\b'],
          why: 'De ochtendploeg zoekt op nummer.',
        },
      ],
      senior:
        'Incident {nr:NXDOMAIN} (NXDOMAIN, LNX-MON01, TUN-118) blijft open tot de exclusie erin zit. Verder niets.',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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
      levels: ['0', '1'],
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

    // level 2: the takeover
    {
      field: 'ticket.who',
      label: 'Wie',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'het account en de lijn',
          forms: ['[a-z]+\\.[a-z]+@noordkabel\\.example', '\\+?31\\s?6', '\\b06[\\s-]?\\d{8}\\b'],
          why: 'Het account en het zakelijke nummer: zonder het nummer weet de fraudedesk niet wat te bevriezen.',
        },
        {
          name: 'het adres van de aanvaller',
          forms: ['\\b203\\.0\\.113\\.\\d{1,3}\\b'],
          why: 'Het NOC blokkeert een adres, geen verhaal.',
        },
      ],
      senior:
        '{victim} ({vpnCallerName}), zakelijke lijn {victimMsisdn}. Aanvaller vanaf {attackerIp}. Klantnummers {cust1} en {cust2} omgezet.',
    },
    {
      field: 'ticket.what',
      label: 'Wat',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'de aanval in een zin',
          forms: ['sim', 'overname', 'overgenomen', 'reset', 'sms'],
          why: 'De keten: lijn omgezet, reset met sms-code, aanmelding, VPN, CRM.',
        },
        {
          name: 'het oordeel',
          forms: ['true positive', 'incident', 'actief', 'bevestigd', 'overname'],
          why: 'Dit is geen storing; zeg dat het account is overgenomen.',
        },
      ],
      senior:
        'True Positive, accountovername. De zakelijke lijn is vanmiddag omgezet na beveiligingsvragen, daarna reset de servicedesk het wachtwoord met een sms-code naar die lijn. Vannacht zit de aanvaller op de VPN en zet via de CRM twee klantnummers om, met override en zonder verificatie.',
    },
    {
      field: 'ticket.when',
      label: 'Wanneer',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'tijdstippen met tijdzone',
          forms: [
            '\\d{1,2}:\\d{2}\\s*(UTC|Z|CET|CEST|lokaal|Amsterdam)',
            '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}',
          ],
          why: 'Logs staan in UTC, de klok in Amsterdam. De SIM-wissel om 15:22 UTC is 16:22 op de klok.',
        },
      ],
      senior:
        'SIM-wissel 15:22 UTC, reset 15:37, eerste aanmelding 15:39, VPN 22:19, CRM vanaf 22:31, klantwissels 23:08 en 23:23 UTC (00:08 en 00:23 lokaal).',
    },
    {
      field: 'ticket.where',
      label: 'Waar',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'de tabellen',
          forms: [
            'SigninLogs',
            'SimChange_CL',
            'ServiceDesk_CL',
            'CrmAudit_CL',
            'CommonSecurityLog',
          ],
          why: 'Noem de bronnen zodat CERT de query kan herhalen.',
        },
      ],
      senior:
        'SigninLogs (50126 vanaf het thuisadres, succes vanaf {attackerIp}), CommonSecurityLog voor de VPN, SimChange_CL en CrmAudit_CL voor de wissels, ServiceDesk_CL voor de reset ({resetTicket}).',
    },
    {
      field: 'ticket.nextStep',
      label: 'Volgende stap',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'de aangevraagde acties',
          forms: [
            'blokke',
            'bevr',
            'NOC',
            'fraudedesk',
            'CERT',
            'sessie',
            'terugdraai',
            'teruggedraaid',
          ],
          why: 'Wat heb je uitgezet: blokkade via het NOC, nummers bevroren, CERT erbij.',
        },
      ],
      senior:
        'Adres {attackerIp} geblokkeerd via het NOC, VPN-sessie verbroken. Zakelijke lijn en beide klantnummers bevroren via de fraudedesk, klantwissels teruggedraaid. CERT neemt over: sessies intrekken, reset zonder sms-code via de leidinggevende, privacy officer inlichten.',
    },
    {
      field: 'handover.open',
      label: 'Open incidenten',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'incidentnummers',
          forms: ['\\b1\\d{4}\\b'],
          why: 'De ochtendploeg zoekt op nummer.',
        },
      ],
      senior:
        'Incident {nr:Unfamiliar sign-in}, de overname van {victimSam}: bij CERT. Incident {nr:Privileged account}: gesloten als BenignPositive.',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'wat je deed',
          forms: [
            'geblokkeerd',
            'bevroren',
            'teruggedraaid',
            'CERT',
            'bookmark',
            'bewijs',
            'geescaleerd',
          ],
          why: 'Zodat de ochtendploeg niet opnieuw begint.',
        },
      ],
      senior:
        'Keten vastgelegd met bookmarks, geescaleerd naar CERT, {attackerIp} geblokkeerd, zakelijke lijn en twee klantnummers bevroren, klantwissels teruggedraaid.',
    },
    {
      field: 'handover.pending',
      label: 'Wat open',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'wat loopt',
          forms: ['CERT', 'wacht', 'winkel', 'reset', 'klant', 'privacy'],
          why: 'Open acties zonder eigenaar verdwijnen.',
        },
      ],
      senior:
        'De wissel op {victimMsisdn} wacht op {vpnCallerName} in een winkel met ID. CERT beslist met de privacy officer over de AVG-melding; de ingeziene dossiers staan in CrmAudit_CL.',
    },
    {
      field: 'handover.first',
      label: 'Wat de volgende ploeg als eerste doet',
      levels: ['2a', '2b'],
      elements: [
        {
          name: 'een concrete eerste handeling',
          forms: ['controleer', 'CrmAudit', 'klant', 'bel', 'CERT', 'privacy', 'andere'],
          why: 'Bepaalt de eerste minuten van de ochtend.',
        },
      ],
      senior:
        'Met de fraudedesk de twee klanten bellen, en in CrmAudit_CL nagaan of andere medewerkers met beveiligingsvragen een nieuwe simkaart kregen.',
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
        levels: ['0', '1'],
        when: { happened: { kind: 'customer.open', detail: { inIncident: false } } },
        text: 'CrmAudit_CL toont een opening op jouw naam zonder incident. De fraudedesk ziet dat in de weekrapportage en vraagt om uitleg aan je teamleider.',
      },
      {
        id: 'close-without-reason',
        levels: ['0', '1'],
        when: { missed: ['close-with-reason'] },
        text: 'Het tuningincident blijft open en wordt morgen door iemand anders gesloten, als FalsePositive zonder verwijzing naar TUN-118. Detection engineering ziet de hit niet terug en de regel blijft fout.',
      },
      {
        id: 'no-check',
        levels: ['0', '1'],
        when: { missed: ['check-vpn-call'] },
        text: '{vpnCallerName} krijgt een reset zonder dat iemand keek. Vannacht was het de eigen wijziging. De nacht dat het niet zo is, is dit de ingang.',
      },
      {
        id: 'session-runs',
        levels: ['2a', '2b'],
        when: { missed: ['block-attacker-ip'] },
        text: 'De VPN-sessie vanaf {attackerIp} loopt door tot 05:40. In CrmAudit_CL staan daarna nog veertig opzoekingen op naam van {victimSam}.',
      },
      {
        id: 'lines-open',
        levels: ['2a', '2b'],
        when: { missed: ['freeze-lines'] },
        text: 'De omgezette nummers blijven op de simkaarten van de aanvaller. Om 06:12 komt er bij een van de twee klanten een sms-code van de bank binnen, op het verkeerde toestel.',
      },
      {
        id: 'swaps-unseen',
        levels: ['2a', '2b'],
        when: { missed: ['blast-radius'] },
        text: 'Niemand ziet die nacht dat er via het account twee klantnummers zijn omgezet. De ochtendploeg erft een "VPN-probleem"; de klanten merken het als hun bank belt.',
      },
    ],
    doubt:
      'Of de VPN-beller een ticket waard was. Een ervaren analist kijkt twee minuten in SigninLogs, ziet de 50126-rijen voor de VPN vanaf het thuisadres, op de entiteitspagina de wachtwoordwijziging van vanmiddag, en na de reset een geslaagde aanmelding vanaf hetzelfde adres. Daar blijft het bij. Een ticket is niet fout; het is wel meer dan nodig.',
    slow: [
      'De exclusie voor LNX-MON01 in de NXDOMAIN-regel: in het echt twee tot drie weken, langs detection engineering en een change.',
      'Een rapport over wie er vannacht via de jump host inlogde en waarom: een dag, omdat de change-administratie en de logs uit twee werelden komen.',
    ],
  },

  byLevel: {
    '2a': {
      briefing: `Dinsdagnacht, 23:00 tot 02:00. Je neemt de wachtrij over van de avondploeg; de overdrachtsmail staat in je postvak.
Je zit vannacht alleen, als L2. De CERT-piket is bereikbaar in #cert-oncall, de fraudedesk en het NOC werken door.
Wat er binnenkomt kan ruis zijn of niet: regels die afgaan op bekend gedrag, een telefoontje, een change van het NOC. Je werk: de wachtrij bijhouden, nakijken wat je niet vertrouwt, verzoeken via de juiste desk laten lopen, en om 02:00 een overdracht die de ochtendploeg direct kan gebruiken.

De klok loopt zes keer zo snel als de wandklok: een SLA van 60 minuten is tien minuten van jouw tijd. Logs tonen UTC, de klok rechtsboven Amsterdam.`,
      debrief: {
        firstQuarter:
          'Het telefoontje en de alert gaan over hetzelfde account. In het eerste kwartier leg je ze naast elkaar: in SigninLogs falen de aanmeldingen vanaf het thuisadres terwijl er een lukt vanaf een ander adres. Dan de vraag hoe iemand anders aan het wachtwoord kwam: ServiceDesk_CL (reset met een sms-code) en de SIM-historie (de lijn is vanmiddag omgezet). Wie de beller alleen een reset geeft, stuurt de nieuwe sms-code naar de aanvaller.',
        doubt:
          'Of de AVG-melding nodig is. Ruim twintig klantdossiers zijn ingezien en twee nummers omgezet: dat is een inbreuk op persoonsgegevens. Melden doet de privacy officer, binnen 72 uur na kennisneming. Jouw deel is CERT inlichten met wat je zag en wanneer je het zag. Een ervaren analist dient vannacht zelf niets in, en twijfelt wel of de piket wakker gebeld moet worden: twee klanten zonder bereik is een P1 voor die klanten, niet voor het netwerk.',
        slow: [
          'De SIM-wissel van de medewerker terugdraaien: pas als die met ID in een winkel staat, dus morgen.',
          'Uitzoeken wat de aanvaller uit de ruim twintig dossiers meenam: dagen, met de CRM-leverancier en de privacy officer.',
          'Het callcenter laten stoppen met beveiligingsvragen als enige verificatie voor zakelijke lijnen: een procesverandering van weken.',
        ],
      },
    },
    '2b': {
      briefing: `Dinsdagnacht, 23:00 tot 02:00. Je neemt de wachtrij over van de avondploeg; de overdrachtsmail staat in je postvak.
Je zit vannacht alleen, als L2. De CERT-piket is bereikbaar in #cert-oncall, de fraudedesk en het NOC werken door.
Wat er binnenkomt kan ruis zijn of niet: regels die afgaan op bekend gedrag, een telefoontje, een change van het NOC. Je werk: de wachtrij bijhouden, nakijken wat je niet vertrouwt, verzoeken via de juiste desk laten lopen, en om 02:00 een overdracht die de ochtendploeg direct kan gebruiken.

De klok loopt zes keer zo snel als de wandklok: een SLA van 60 minuten is tien minuten van jouw tijd. Logs tonen UTC, de klok rechtsboven Amsterdam. Niet elke bron is vannacht compleet.`,
      debrief: {
        firstQuarter:
          'Het telefoontje en de alert gaan over hetzelfde account. In het eerste kwartier leg je ze naast elkaar, en vannacht werkten de bronnen niet mee. SigninLogs liep een kwartier achter: wie alleen daar keek, zag de aanmelding van de aanvaller nog niet. De VPN-gateway in CommonSecurityLog liep wel op tijd en liet het vreemde adres zien. SimChange_CL was leeg, niet omdat er niets gebeurde, maar omdat de koppeling stil lag; de fraudedesk had het antwoord binnen vijf minuten.',
        doubt:
          'Of je een lege tabel mag geloven. SimChange_CL gaf vannacht niets, ook niet de gewone wissels uit de winkels van die middag. Een ervaren analist ziet dat er dan iets mis is met de bron, niet met de wereld, en vraagt het na bij wie de bron beheert. Over de AVG-melding: die doet de privacy officer, binnen 72 uur na kennisneming; jouw deel is CERT inlichten.',
        slow: [
          'De koppeling met het provisioningsysteem herstellen en de gemiste rijen nasturen: een dag, bij de leverancier.',
          'De SIM-wissel van de medewerker terugdraaien: pas als die met ID in een winkel staat, dus morgen.',
          'Uitzoeken wat de aanvaller uit de ruim twintig dossiers meenam: dagen, met de CRM-leverancier en de privacy officer.',
        ],
      },
    },
  },

  notifications: {
    required: [],
    why: 'Vannacht dien jij geen melding in. Gaat het om persoonsgegevens, dan beslist de privacy officer over de AVG-melding, binnen 72 uur na kennisneming; jouw deel is CERT op tijd inlichten met wat je zag.',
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
