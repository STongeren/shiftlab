// Things that look like incidents and are not. Every decoy leaves a truth label
// for the debrief. They are placed inside the shift window, at times chosen from
// the seed, so no two shifts have them in the same place.
import type { TruthLabel } from './context'
import type { Dataset } from './dataset'
import type { Rng } from './rng'
import { emitClick, emitMail } from './sources/mail'
import { emitVpn, emitWeb } from './sources/network'
import { signinRow } from './sources/signin'
import {
  ACTIVITY,
  emitLogon,
  emitLogonFailure,
  emitLogoff,
  emitProcess,
  emitSpecialPrivileges,
  emitSystemEvent,
} from './sources/windows'
import { HOUR, MINUTE, localParts } from './time'
import { NETBIOS, adminSid, eventDataXml, hexId, scribble, userSid } from './util'

export interface Decoy {
  id: string
  apply(ds: Dataset, rng: Rng): TruthLabel | null
}

function inShift(ds: Dataset, rng: Rng, fromFraction = 0.1, toFraction = 0.9): number {
  return Math.floor(
    ds.shiftStart + (ds.shiftEnd - ds.shiftStart) * rng.float(fromFraction, toFraction),
  )
}

/** On-call admin restarts a service at an odd hour, with a change ticket. */
export const nightAdmin: Decoy = {
  id: 'night-admin',
  apply(ds, rng) {
    const admins = ds.world.employees.filter((e) => e.isAdmin && e.department === 'IT')
    const admin = rng.pick(admins)
    // The hourly rule raises it at the next full hour: the logon has to fall early enough that
    // the incident is in the queue with half an hour of the shift left, or nobody can close it.
    const lastHour = Math.floor((ds.shiftEnd - 30 * MINUTE) / (60 * MINUTE)) * 60 * MINUTE
    const latest = Math.min(
      ds.shiftStart + (ds.shiftEnd - ds.shiftStart) * 0.9,
      lastHour - 10 * MINUTE,
    )
    const earliest = ds.shiftStart + (ds.shiftEnd - ds.shiftStart) * 0.1
    const t = Math.floor(earliest + Math.max(0, latest - earliest) * rng.float(0, 1))
    const ctx = ds.ctx(t, 'decoy:night-admin')
    const jump = ds.world.hostByName.get('JMP-01')!
    const target = ds.world.hostByName.get(rng.pick(['SRV-APP07', 'SRV-APP12', 'SQL-03']))!
    const vpnIp = rng.pick(ds.world.ip.vpnPool)
    const s = {
      host: jump,
      user: admin,
      account: admin.adminAccount!,
      sid: adminSid(ds.world, admin),
      logonId: hexId(rng.int(0x100000, 0x3fffffff)),
      domain: NETBIOS,
    }
    // one fixed number, so the NOC and the shift texts can name the same change
    void rng.int(2026000, 2026999)
    const chg = 'CHG-26-1188'
    // VPN first, then RDP to the jump host, then the target.
    emitVpn(ctx, t - 4 * MINUTE, {
      user: admin,
      publicIp: admin.homeIp,
      assignedIp: vpnIp,
      result: 'success',
    })
    emitLogon(ctx, t, s, 10, { ip: vpnIp, port: 0, workstation: admin.deviceName }, 'Negotiate')
    emitSpecialPrivileges(ctx, t + 10, s)
    const ts = { ...s, host: target, logonId: hexId(rng.int(0x100000, 0x3fffffff)) }
    emitLogon(
      ctx,
      t + 2 * MINUTE,
      ts,
      10,
      { ip: jump.ip, port: 0, workstation: jump.name },
      'Negotiate',
    )
    emitSpecialPrivileges(ctx, t + 2 * MINUTE + 10, ts)
    const subject = {
      account: s.account,
      domain: NETBIOS,
      logonId: ts.logonId,
      sid: s.sid,
      upn: admin.upn,
      objectId: admin.objectId,
    }
    emitProcess(ctx, t + 3 * MINUTE, target, subject, 'powershell.exe', {
      parent: 'C:\\Windows\\explorer.exe',
      cmd: '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" ',
    })
    emitProcess(ctx, t + 4 * MINUTE, target, subject, 'powershell.exe', {
      parent: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      cmd: `powershell.exe -NoProfile -Command "Get-Service ${target.role === 'sql' ? 'MSSQLSERVER' : 'W3SVC'} | Restart-Service -Force; Get-Service ${target.role === 'sql' ? 'MSSQLSERVER' : 'W3SVC'} | Select Status"`,
    })
    const svc =
      target.role === 'sql' ? 'SQL Server (MSSQLSERVER)' : 'World Wide Web Publishing Service'
    emitSystemEvent(
      ctx,
      t + 4 * MINUTE + 8000,
      target,
      'Service Control Manager',
      7036,
      'Information',
      `The ${svc} service entered the stopped state.`,
      { param1: svc, param2: 'stopped' },
    )
    emitSystemEvent(
      ctx,
      t + 4 * MINUTE + 15000,
      target,
      'Service Control Manager',
      7036,
      'Information',
      `The ${svc} service entered the running state.`,
      { param1: svc, param2: 'running' },
    )
    emitLogoff(ctx, t + 9 * MINUTE, ts, 10, true)
    emitLogoff(ctx, t + 11 * MINUTE, s, 10, true)
    ds.inject('ServiceDesk_CL', t - 25 * MINUTE, {
      TicketId: chg,
      Channel: 'internal',
      CallerMsisdn: '',
      Summary: `Wijziging: herstart ${svc} op ${target.name} (geplande fix, ticket van NOC)`,
      AgentId: admin.id,
      Outcome: 'Open',
      Transcript: scribble(
        ctx.rng,
        `Goedgekeurd door wachtdienst. Uitvoerder ${admin.displayName}. Verwachte impact: 1 minuut onderbreking.`,
      ),
    })
    return {
      id: 'decoy:night-admin',
      kind: 'decoy',
      title: `Beheerder ${admin.adminAccount} op ${target.name} buiten kantooruren`,
      explanation: `${admin.displayName} (IT, wachtdienst) voerde ${chg} uit: ${svc} op ${target.name} herstart via JMP-01, binnen via de VPN vanaf het eigen thuisadres. Change staat in ServiceDesk_CL. Geen incident.`,
      pointers: [
        { table: 'SecurityEvent', column: 'TargetUserName', value: admin.adminAccount! },
        { table: 'ServiceDesk_CL', column: 'TicketId', value: chg },
      ],
      at: t,
    }
  },
}

/** The vulnerability scanner does its weekly authenticated scan. */
export const scannerRun: Decoy = {
  id: 'scanner',
  apply(ds, rng) {
    const scanner = ds.world.hostByName.get('VS-01')!
    const t = inShift(ds, rng, 0.05, 0.6)
    const ctx = ds.ctx(t, 'decoy:scanner')
    const targets = rng.shuffle(ds.world.servers.filter((h) => h.securityLog)).slice(0, 35)
    let k = 0
    for (const h of targets) {
      const base = t + k++ * rng.int(20_000, 60_000)
      // Credentialed check: one failure with the old scan account, then success with the new one.
      emitLogonFailure(
        ctx,
        base,
        h,
        'svc_scan_old',
        NETBIOS,
        { ip: scanner.ip, port: rng.int(40000, 65000), workstation: 'VS-01' },
        '0xc0000064',
      )
      emitLogonFailure(
        ctx,
        base + 1500,
        h,
        'svc_scan_old',
        NETBIOS,
        { ip: scanner.ip, port: rng.int(40000, 65000), workstation: 'VS-01' },
        '0xc0000064',
      )
      const s = {
        host: h,
        user: ds.world.employees[0],
        account: 'svc_scan',
        sid: `${userSid(ds.world, ds.world.employees[0]).split('-').slice(0, 7).join('-')}-2003`,
        logonId: hexId(rng.int(0x100000, 0x3fffffff)),
        domain: NETBIOS,
      }
      emitLogon(
        ctx,
        base + 3000,
        s,
        3,
        { ip: scanner.ip, port: rng.int(40000, 65000), workstation: 'VS-01' },
        'NTLM',
      )
      emitSpecialPrivileges(ctx, base + 3010, s)
      emitLogoff(ctx, base + rng.int(20_000, 90_000), s, 3)
      emitWeb(ctx, base - 2000, scanner, scanner.ip, null, {
        domain: h.fqdn,
        queryType: 'A',
        resultIp: h.ip,
        edr: false,
      })
    }
    return {
      id: 'decoy:scanner',
      kind: 'decoy',
      title: 'Mislukte logons vanaf VS-01 op 35 servers',
      explanation:
        'De wekelijkse geauthenticeerde kwetsbaarheidsscan. Het oude scanaccount svc_scan_old staat nog in een scanprofiel en faalt overal twee keer, daarna logt svc_scan in. VS-01 staat in de watchlist Scanners. Tuning voor de scanbeheerder, geen incident.',
      pointers: [{ table: 'SecurityEvent', column: 'IpAddress', value: scanner.ip }],
      at: t,
    }
  },
}

/** Someone types their password wrong after a change, locks the account, calls, gets unlocked. */
export const fatFinger: Decoy = {
  id: 'fat-finger',
  apply(ds, rng) {
    let e = rng.pick(ds.world.employees.filter((x) => x.site !== 'Thuis' && !x.isAdmin))
    const t = inShift(ds, rng)
    // At night an office worker typing a password at the office is not noise, it
    // is a question. Then it is someone who works nights: the NOC.
    const { hour } = localParts(t)
    const night = hour < 7 || hour >= 19
    if (night) {
      const nightPool = ds.world.employees.filter(
        (x) =>
          x.role === 'NOC-operator' &&
          x.site !== 'Thuis' &&
          !x.isAdmin &&
          ds.world.hostByName.has(x.deviceName),
      )
      if (nightPool.length) e = rng.fork('night').pick(nightPool)
    }
    // the password change the story is about: this morning, or at the start of the night shift
    const changed = night
      ? t - rng.fork('changed').int(2 * 60, 4 * 60) * MINUTE
      : t - Math.max(30, (hour - 8) * 60) * MINUTE
    e.lastPasswordChange = changed
    const ctx = ds.ctx(t, 'decoy:fat-finger')
    const ip = ds.world.ip.egress[e.site]
    for (let k = 0; k < 6; k++)
      ds.inject(
        'SigninLogs',
        t + k * rng.int(8000, 30_000),
        signinRow(ctx, e, { ip, resultType: '50126' }),
      )
    ds.inject('SigninLogs', t + 3 * MINUTE, signinRow(ctx, e, { ip, resultType: '50053' }))
    const dc = ds.world.hostByName.get('DC-01')!
    const ws = ds.world.hostByName.get(e.deviceName)
    if (ws)
      for (let k = 0; k < 4; k++)
        emitLogonFailure(
          ctx,
          t + 20_000 + k * 15_000,
          ws,
          e.samAccountName,
          NETBIOS,
          { ip: '127.0.0.1', port: 0, workstation: ws.name },
          '0xc000006a',
          2,
        )
    ds.inject('SecurityEvent', t + 3 * MINUTE + 5000, {
      Computer: dc.fqdn,
      EventID: 4740,
      EventSourceName: 'Microsoft-Windows-Security-Auditing',
      Channel: 'Security',
      Level: '8',
      Activity: ACTIVITY[4740],
      Account: `${NETBIOS}\\${e.samAccountName}`,
      AccountType: 'User',
      TargetUserName: e.samAccountName,
      TargetDomainName: e.deviceName,
      TargetUserSid: userSid(ds.world, e),
      SubjectUserName: `${dc.name}$`,
      SubjectDomainName: NETBIOS,
      SubjectLogonId: '0x3e7',
      EventData: eventDataXml({
        TargetUserName: e.samAccountName,
        TargetDomainName: e.deviceName,
        TargetSid: userSid(ds.world, e),
      }),
    })
    ds.inject(
      'SigninLogs',
      t + 17 * MINUTE,
      signinRow(ctx, e, { ip, resultType: '0', mfaPassed: true }),
    )
    return {
      id: 'decoy:fat-finger',
      kind: 'decoy',
      title: `Zes mislukte aanmeldingen en een lockout voor ${e.upn}`,
      explanation: night
        ? `${e.displayName} (${e.role}, nachtdienst) wijzigde aan het begin van de dienst het wachtwoord en typte het oude er nog zes keer in, vanaf het kantoor-IP van ${e.site}. Lockout op DC-01, veertien minuten later ontgrendeld en succesvol met MFA. Zelfde IP, zelfde apparaat, de eigen dienst, en het wachtwoord staat op de entiteitspagina als vannacht gewijzigd. Geen incident.`
        : `${e.displayName} (${e.department}) wijzigde vanochtend het wachtwoord en typte het oude er nog zes keer in, vanaf het kantoor-IP van ${e.site}. Lockout op DC-01, veertien minuten later ontgrendeld en succesvol met MFA. Zelfde IP, zelfde apparaat, kantooruren, en het wachtwoord staat op de entiteitspagina als vanochtend gewijzigd. Geen incident.`,
      pointers: [{ table: 'SigninLogs', column: 'UserPrincipalName', value: e.upn }],
      at: t,
    }
  },
}

/** A new phone: MFA registration interrupt, registration from home, then normal sign-ins from a new device. */
export const mfaRegistration: Decoy = {
  id: 'mfa-registration',
  apply(ds, rng) {
    const e = rng.pick(ds.world.employees.filter((x) => !x.isAdmin))
    const t = inShift(ds, rng)
    const ctx = ds.ctx(t, 'decoy:mfa-registration')
    const ip = e.homeIp
    const corr = rng.uuid()
    const mysignins = {
      name: 'My Signins',
      id: '19db86c3-b2b9-44cc-b339-36da233a3be2',
      resource: 'Microsoft Graph',
    }
    ds.inject(
      'SigninLogs',
      t,
      signinRow(ctx, e, {
        ip,
        resultType: '50072',
        app: mysignins,
        correlationId: corr,
        deviceId: null,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
        networkType: null,
      }),
    )
    ds.inject(
      'SigninLogs',
      t + 4 * MINUTE,
      signinRow(ctx, e, {
        ip,
        resultType: '0',
        app: mysignins,
        correlationId: corr,
        deviceId: null,
        mfaPassed: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
        networkType: null,
        risk: 'low',
        riskEventTypes: ['unfamiliarFeatures'],
      }),
    )
    ds.inject(
      'SigninLogs',
      t + 6 * MINUTE,
      signinRow(ctx, e, {
        ip,
        resultType: '0',
        app: {
          name: 'Microsoft Authenticator App',
          id: '4813382a-8fa7-425e-ab75-3b753aab3abb',
          resource: 'Microsoft Graph',
        },
        deviceId: null,
        mfaPassed: true,
        networkType: null,
      }),
    )
    ds.inject(
      'SigninLogs',
      t + 9 * MINUTE,
      signinRow(ctx, e, {
        ip,
        resultType: '0',
        app: {
          name: 'Outlook Mobile',
          id: '27922004-5251-4030-b22d-91ecd9a37ea4',
          resource: 'Office 365 Exchange Online',
        },
        deviceId: null,
        mfaPassed: true,
        networkType: null,
      }),
    )
    return {
      id: 'decoy:mfa-registration',
      kind: 'decoy',
      title: `Nieuwe MFA-registratie voor ${e.upn} vanaf een thuisadres`,
      explanation: `${e.displayName} kreeg een nieuwe telefoon en registreerde Authenticator opnieuw, vanaf het eigen thuis-IP dat al dagen in de logs staat. Risico "unfamiliarFeatures" is het nieuwe toestel. Daarna gewone aanmeldingen. Bellen mag altijd; het is geen incident.`,
      pointers: [{ table: 'SigninLogs', column: 'UserPrincipalName', value: e.upn }],
      at: t,
    }
  },
}

/** Marketing's agency sends a campaign to all staff from a lookalike domain, with tracking links. */
export const marketingMail: Decoy = {
  id: 'marketing-mail',
  apply(ds, rng) {
    const t = inShift(ds, rng, 0.15, 0.7)
    const ctx = ds.ctx(t, 'decoy:marketing-mail')
    const dom = 'noordkabel-nieuws.example'
    const campaign = rng.pick([
      'Kerstborrel 18 december: meld je aan',
      'Nieuw: het Noordkabel Ontwikkelportaal',
      'Medewerkersonderzoek 2026: 5 minuten van je tijd',
    ])
    const recipients = rng.shuffle(ds.world.employees.slice()).slice(0, 420)
    const ip = ds.world.ip.foreignIp(rng)
    let clicks = 0
    recipients.forEach((e, i) => {
      const nmid = rng.uuid()
      const url = `https://${dom}/c/${rng.hex(14)}`
      emitMail(ctx, t + i * 300, {
        direction: 'Inbound',
        to: e,
        subject: campaign,
        networkMessageId: nmid,
        from: {
          address: `communicatie@${dom}`,
          display: 'Noordkabel Communicatie',
          mailFromDomain: `bounce.${dom}`,
          ip,
          dkimDomain: dom,
        },
        urls: [url, `https://${dom}/aanmelden`, `https://${dom}/uitschrijven/${rng.hex(8)}`],
        attachments: 0,
      })
      if (rng.chance(0.12)) {
        clicks++
        emitClick(
          ctx,
          t + i * 300 + rng.int(2 * MINUTE, 90 * MINUTE),
          e,
          url,
          nmid,
          e.site === 'Thuis' ? e.homeIp : ds.world.ip.egress[e.site],
        )
      }
    })
    return {
      id: 'decoy:marketing-mail',
      kind: 'decoy',
      title: `${recipients.length} mails van ${dom} met trackinglinks, ${clicks} klikken`,
      explanation: `Interne campagne van Marketing via het bureau dat ${dom} beheert. Lookalike-domein, trackinglinks, aan iedereen tegelijk: het lijkt op phishing. SPF en DKIM slagen voor het bureaudomein, DMARC staat op none. Afspraak in het SOC-runbook: Marketing kondigt campagnes aan; controleer de aankondiging voor je blokkeert.`,
      pointers: [{ table: 'EmailEvents', column: 'SenderFromDomain', value: dom }],
      at: t,
    }
  },
}

/** A monitoring host keeps resolving names of servers that no longer exist. */
export const staleMonitoring: Decoy = {
  id: 'stale-monitoring',
  apply(ds, rng) {
    const mon = ds.world.hostByName.get('LNX-MON01')!
    // Five stale names every eight minutes: 37 or 38 lookups per hour, right at the rule's
    // threshold of 40, so the rule fires in some hours and not in others. Flaky noise is the realistic kind.
    const names = [
      'srv-print01.nk.example',
      'srv-old-crm.nk.example',
      'fs-07.nk.example',
      'sql-05.nk.example',
      'lnx-web03.nk.example',
    ]
    let first = 0
    for (let h = ds.rangeStart; h < ds.rangeEnd; h += HOUR) {
      const ctx = ds.ctx(h, 'decoy:stale-monitoring')
      for (let m = rng.int(0, 7); m < 60; m += 8) {
        for (const n of names) {
          const t = h + m * MINUTE + rng.int(0, 90_000)
          if (!first) first = t
          emitWeb(ctx, t, mon, mon.ip, null, { domain: n, resultIp: null })
        }
      }
    }
    const { hour } = localParts(ds.shiftStart)
    void hour
    return {
      id: 'decoy:stale-monitoring',
      kind: 'decoy',
      title: 'LNX-MON01 produceert elk uur tientallen NXDOMAIN-antwoorden',
      explanation: `De monitoring op LNX-MON01 controleert nog vijf hostnamen van afgevoerde servers (${names.slice(0, 3).join(', ')}, ...). Elke acht minuten mislukken die lookups, net rond de drempel van regel NK-009, die daardoor het ene uur wel en het andere uur niet vuurt. Dat is tuning: exclusie voor LNX-MON01 of de monitoring opschonen. Geen incident.`,
      pointers: [{ table: 'DnsEvents', column: 'ClientIP', value: mon.ip }],
      at: first,
    }
  },
}

export const ALL_DECOYS: Decoy[] = [
  nightAdmin,
  scannerRun,
  fatFinger,
  mfaRegistration,
  marketingMail,
  staleMonitoring,
]
