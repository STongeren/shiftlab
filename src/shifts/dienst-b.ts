// Dienst B: phishing op medewerkers en inbraak op een jump host. Publiek,
// bedoeld als demo. Een lookalike-domein stuurt "je wachtwoord verloopt", een
// paar mensen klikken, een vult het in. De aanvaller logt in met MFA-moeheid,
// komt via de VPN op JMP-01, vindt daar het wachtwoord van een beheeraccount in
// een geplande taak, zet persistence neer en begint te beaconen; om 10:15 gaat
// er data naar buiten. Speelbaar op niveau 0, 1, 2a en 2b.
//
// Alle rijen die van de wereld afhangen (wie klikte, welke host) komen uit een
// script-inject dat de generator-helpers gebruikt, zodat het bewijs tussen de
// ruis op dezelfde rijen staat als de rest. De cast kiest per seed wie het
// slachtoffer is en van wie het beheerwachtwoord op de jump host stond.
import {
  MINUTE,
  mail,
  network,
  signin,
  util,
  sysmon,
  windows,
  type Employee,
  type Host,
  type Row,
} from '../engine/generator'
import type { ScriptCtx, Shift } from './format'

const LOOKALIKE = 'noordkabel-servicedesk.example'
const C2_DOMAIN = 'update.cdn-nk.example'
const C2_IP = '203.0.113.140'
const EXFIL_DOMAIN = 'files.sneldelen.example'

function emp(c: ScriptCtx, upn: string): Employee {
  return c.world.employeeByUpn.get(upn)!
}

/** A SecurityEvent row with the fields every event shares, for the ids the helpers do not cover. */
function secEvent(host: Host, eventId: number, activity: string, extra: Row): Row {
  return {
    Computer: host.fqdn,
    EventID: eventId,
    EventSourceName: 'Microsoft-Windows-Security-Auditing',
    Channel: 'Security',
    Level: '8',
    Activity: activity,
    SourceComputerId: host.deviceId.slice(0, 36),
    ...extra,
  }
}

export const dienstB: Shift = {
  meta: {
    id: 'dienst-b',
    name: 'Donderdagochtend',
    topic: 'Phishing op medewerkers en een inbraak op een jump host',
    telco: 'Noordkabel',
    day: 'do',
    startLocal: '08:00',
    hours: 4,
    seeds: { prefix: 'phish', count: 20 },
    levels: ['0', '1', '2a', '2b'],
    density: 1,
    briefing: `Donderdagochtend, 08:00 tot 12:00. Je begint de dagdienst en neemt de wachtrij over van de nachtdienst; de overdracht staat in het SOC-postvak.
Je werk: de wachtrij bijhouden, meldingen van collega's en de servicedesk serieus nemen, en wat echt is via de juiste desk laten afhandelen. Niet alles wat rood is, is een incident, en niet elk incident begint in de SIEM.

De klok loopt sneller dan de wandklok: op niveau 0 twee keer, op niveau 1 vier keer, op niveau 2 zes keer. Logs tonen UTC, de klok rechtsboven Amsterdam. In de winter is dat UTC plus een uur.`,
  },

  cast(world, rng) {
    // The victim who clicks and enters the password: someone with a managed
    // workstation who is not an admin. The admin whose password sits in a
    // script on JMP-01: an IT admin.
    const victims = world.employees.filter(
      (e) =>
        !e.isAdmin && ['Sales', 'Finance', 'Klantenservice', 'Marketing'].includes(e.department),
    )
    const victim = rng.pick(victims.length ? victims : world.employees)
    const admins = world.employees.filter(
      (e) => e.isAdmin && e.adminAccount && e.department === 'IT',
    )
    const admin = rng.pick(admins.length ? admins : world.employees.filter((e) => e.adminAccount))
    const netadmins = world.employees.filter(
      (e) => e.isAdmin && e.department === 'Netwerkbeheer' && e.adminAccount,
    )
    const netadmin = netadmins.length
      ? rng.pick(netadmins)
      : world.employees.find((e) => e.adminAccount)!
    const alsoClicked = rng.sample(
      victims.filter((e) => e.upn !== victim.upn),
      2,
    )
    return {
      victim: victim.upn,
      victimName: victim.displayName,
      victimSam: victim.samAccountName,
      admin: admin.adminAccount ?? 'adm-onbekend',
      adminName: admin.displayName,
      foreignIp: `203.0.113.${rng.int(20, 230)}`,
      netadmin: netadmin.adminAccount ?? 'adm-onbekend',
      netadminName: netadmin.displayName,
      clicker2: alsoClicked[0]?.displayName ?? victim.displayName,
      c2: C2_DOMAIN,
    }
  },

  incidents: [
    {
      id: 'jumphost',
      title: 'Aangetast account en inbraak op jump host JMP-01',
      entry: 'colleague',
      entryText:
        'Een medewerker meldt bij de servicedesk dat ze op een wachtwoordmail heeft geklikt; vrijwel tegelijk komt er een Identity Protection-alert op datzelfde account.',
      timeline: [
        {
          id: 'phish-delivered',
          atMin: 14,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'InitialAccess',
          what: 'Mail "Je wachtwoord verloopt vandaag" van noordkabel-servicedesk.example wordt bezorgd; SPF, DKIM en DMARC staan op pass voor dat lookalike-domein.',
          entities: ['{victim}'],
          evidence: [
            { table: 'EmailEvents', column: 'SenderFromDomain', value: LOOKALIKE },
            { table: 'EmailUrlInfo', column: 'UrlDomain', value: LOOKALIKE },
          ],
        },
        {
          id: 'click',
          atMin: 31,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'InitialAccess',
          what: 'Drie klikken op de link; een medewerker vult het wachtwoord in op de nagemaakte aanmeldpagina.',
          entities: ['{victim}'],
          evidence: [{ table: 'UrlClickEvents', column: 'AccountUpn', value: '{victim}' }],
        },
        {
          id: 'mfa-fatigue',
          atMin: 62,
          technique: { id: 'T1621', name: 'Multi-Factor Authentication Request Generation' },
          tactic: 'CredentialAccess',
          what: 'Drie aanmeldingen met ResultType 500121 (MFA geweigerd), dan een succes vanaf een buitenlands IP met een nieuw toestel en RiskLevel high.',
          entities: ['{victim}', '{foreignIp}'],
          evidence: [{ table: 'SigninLogs', column: 'UserPrincipalName', value: '{victim}' }],
        },
        {
          id: 'vpn',
          atMin: 80,
          technique: { id: 'T1133', name: 'External Remote Services' },
          tactic: 'InitialAccess',
          what: 'SAML-aanmelding op "Noordkabel VPN"; er wordt een VPN-pool-IP toegewezen.',
          entities: ['{victim}'],
          evidence: [
            { table: 'CommonSecurityLog', column: 'DeviceEventClassID', value: 'globalprotect' },
          ],
        },
        {
          id: 'rdp-jmp',
          atMin: 84,
          technique: { id: 'T1021.001', name: 'Remote Services: RDP' },
          tactic: 'LateralMovement',
          what: 'RDP naar JMP-01: 4624 LogonType 3 (NLA) gevolgd door LogonType 10, 4768 en 4769 op de DC.',
          entities: ['{victim}', 'JMP-01'],
          evidence: [{ table: 'SecurityEvent', column: 'Computer', value: 'jmp-01.nk.example' }],
        },
        {
          id: 'recon',
          atMin: 86,
          technique: { id: 'T1087.002', name: 'Account Discovery: Domain Account' },
          tactic: 'Discovery',
          what: 'whoami, net group "Domain Admins" /domain, nltest, PowerShell met -enc op JMP-01.',
          entities: ['JMP-01'],
          evidence: [
            { table: 'DeviceProcessEvents', column: 'DeviceName', value: 'jmp-01.nk.example' },
          ],
        },
        {
          id: 'escalate',
          atMin: 101,
          technique: { id: 'T1078.002', name: 'Valid Accounts: Domain Accounts' },
          tactic: 'PrivilegeEscalation',
          what: 'Een beheerwachtwoord in een script in een geplande taak wordt gebruikt: 4648 explicit credentials, 4624 LogonType 9, daarna 4672 voor dat beheeraccount.',
          entities: ['{admin}', 'JMP-01'],
          evidence: [{ table: 'SecurityEvent', column: 'TargetUserName', value: '{admin}' }],
        },
        {
          id: 'persistence',
          atMin: 107,
          technique: { id: 'T1543.003', name: 'Create or Modify System Process: Windows Service' },
          tactic: 'Persistence',
          what: 'Nieuwe service (4697 in SecurityEvent, 7045 in Event) en een geplande taak (4698); DNS naar update.cdn-nk.example; beacon naar 203.0.113.140:443 met interval 60 s en jitter.',
          entities: ['JMP-01', C2_IP],
          evidence: [
            { table: 'Event', column: 'EventID', value: 7045 },
            { table: 'DnsEvents', column: 'Name', value: C2_DOMAIN },
          ],
        },
        {
          id: 'exfil',
          atMin: 135,
          technique: { id: 'T1048', name: 'Exfiltration Over Alternative Protocol' },
          tactic: 'Exfiltration',
          what: 'Ongeveer 180 MB via de proxy naar een file-sharing-domein.',
          entities: ['JMP-01', EXFIL_DOMAIN],
          evidence: [{ table: 'CommonSecurityLog', column: 'RequestURL', value: EXFIL_DOMAIN }],
        },
      ],
      later: [
        'Twee dagen later: het forensisch rapport laat zien hoe lang het beheerwachtwoord al in de scripttaak op JMP-01 stond, en of het ook op andere servers werkt.',
        'Een week later: de vraag van de privacy officer of er persoonsgegevens in de 180 MB zaten, en of de AVG-melding binnen 72 uur na kennisneming nodig was.',
      ],
    },
    {
      id: 'netgroup-noise',
      title: 'Uncommon process on domain controller (net group)',
      entry: 'siem-alert',
      entryText: 'Een regel ging af op "net group Domain Admins" op de DC.',
      timeline: [
        {
          id: 'legit-netgroup',
          atMin: 48,
          technique: { id: 'T1087.002', name: 'Account Discovery: Domain Account' },
          tactic: 'Discovery',
          what: 'Een netwerkbeheerder draait tijdens een gepland onderhoud net group "Domain Admins" /domain op de DC om een lijst te controleren. Legitiem, met change. De regel is te breed.',
          entities: ['DC-01'],
          evidence: [{ table: 'SecurityEvent', column: 'Computer', value: 'dc-01.nk.example' }],
        },
      ],
      later: [],
    },
  ],

  decoys: [
    {
      id: 'b-scanner',
      title: 'Excessive NXDOMAIN from single host',
      explanation:
        'De monitoring op LNX-MON01 vraagt nog hostnamen van afgevoerde servers op. Elk uur tientallen NXDOMAIN, geen inbraak. Tuningticket bekend.',
    },
    {
      id: 'b-watchlist-admin',
      title: 'Beheerder op de watchlist RDP\u2019t naar een server',
      explanation:
        'Een beheerder met piket logt legitiem in op een server via de jump host, vroeg op de ochtend, met een change. Staat op de watchlist; dat is waarom je de alert ziet, niet waarom het fout is.',
    },
    {
      id: 'b-marketing',
      title: 'Marketingmail die op phishing lijkt',
      explanation:
        'Een echte nieuwsbriefcampagne van een partner met een opvallende call-to-action en een link naar een trackingdomein. SPF en DKIM kloppen; het is geen aanval.',
    },
    {
      id: 'b-mfa-registration',
      title: 'Nieuwe MFA-registratie',
      explanation:
        'Een collega registreert een nieuwe Authenticator na een telefoonwissel. Lijkt op een overname, is het niet: gebeurt vanaf het eigen toestel op kantoor.',
    },
  ],

  injects: [
    // The whole attack, laid into the data before generation.
    {
      id: 'attack',
      kind: 'script',
      atMin: 14,
      run(c) {
        const victim = emp(c, c.cast.victim)
        const start = c.shiftStart
        const at = (min: number, sec = 0) => start + min * MINUTE + sec * 1000
        const foreignIp = c.cast.foreignIp
        const vpnIp = c.rng.pick(c.world.ip.vpnPool)
        const jmp = c.world.hostByName.get('JMP-01')!
        const dc = c.world.hostByName.get('DC-01')!
        const adminAccount = c.cast.admin

        // The lookalike domain has its own SPF and DKIM, so DMARC passes for it.
        c.world.mailDomains.set(LOOKALIKE, {
          domain: LOOKALIKE,
          spf: true,
          dkim: true,
          dmarc: 'quarantine',
          ips: [C2_IP],
        })

        // D0 08:14: the phishing mail to the victim and a handful of others.
        const recipients = [
          victim,
          ...c.rng.sample(
            c.world.employees.filter((e) => e !== victim),
            5,
          ),
        ]
        const mailCtx = c.ctx('mail', at(14))
        const nmidByUpn = new Map<string, string>()
        for (const rcpt of recipients) {
          const row = mail.emitMail(mailCtx, at(14, c.rng.int(0, 120)), {
            to: rcpt,
            from: {
              address: `it-support@${LOOKALIKE}`,
              display: 'Noordkabel IT Service',
              ip: C2_IP,
              dkimDomain: LOOKALIKE,
            },
            subject: 'Actie vereist: je wachtwoord verloopt vandaag',
            urls: [`https://${LOOKALIKE}/portal/login?u=${rcpt.samAccountName}`],
            threat: {
              types: 'Phish',
              names: 'Phish',
              methods: { 'URL detonation reputation': ['Phish'] },
              confidence: 'High',
              action: 'Delivered',
              location: 'Inbox',
            },
          })
          nmidByUpn.set(rcpt.upn, String(row.NetworkMessageId))
        }

        // 08:31: three clicks; the victim is one of them.
        const clickCtx = c.ctx('click', at(31))
        const clickers = [
          victim,
          ...c.rng.sample(
            recipients.filter((e) => e !== victim),
            2,
          ),
        ]
        for (const cl of clickers) {
          mail.emitClick(
            clickCtx,
            at(31, c.rng.int(0, 300)),
            cl,
            `https://${LOOKALIKE}/portal/login?u=${cl.samAccountName}`,
            nmidByUpn.get(cl.upn) ?? clickCtx.rng.uuid(),
            cl === victim ? victim.homeIp : c.world.ip.workstationIp(c.rng, cl.site),
          )
        }

        // 09:02: MFA fatigue then a successful sign-in from abroad.
        const signinCtx = c.ctx('signin', at(62))
        for (let i = 0; i < 3; i++) {
          signinCtx.emit(
            'SigninLogs',
            at(62, i * 25),
            signin.signinRow(signinCtx, victim, {
              ip: foreignIp,
              resultType: '500121',
              deviceId: null,
              networkType: null,
              risk: 'high',
              at: at(62, i * 25),
              location: { city: 'Lagos', state: 'Lagos', country: 'NG', lat: 6.45, lon: 3.39 },
            }),
          )
        }
        const success = signin.signinRow(signinCtx, victim, {
          ip: foreignIp,
          resultType: '0',
          mfaPassed: true,
          deviceId: null,
          networkType: null,
          risk: 'high',
          riskEventTypes: ['unfamiliarFeatures', 'unlikelyTravel'],
          at: at(62, 90),
          location: { city: 'Lagos', state: 'Lagos', country: 'NG', lat: 6.45, lon: 3.39 },
        })
        signinCtx.emit('SigninLogs', at(62, 90), success)

        // 09:20: the SAML VPN sign-in and the gateway row.
        const vpnCtx = c.ctx('vpn', at(80))
        network.emitVpn(vpnCtx, at(80), {
          user: victim,
          publicIp: foreignIp,
          assignedIp: vpnIp,
          result: 'success',
        })
        const vpnSignin = signin.signinRow(vpnCtx, victim, {
          ip: foreignIp,
          resultType: '0',
          mfaPassed: true,
          deviceId: null,
          networkType: null,
          risk: 'high',
          at: at(80, 20),
          location: { city: 'Lagos', state: 'Lagos', country: 'NG', lat: 6.45, lon: 3.39 },
        })
        vpnSignin.AppDisplayName = 'Noordkabel VPN'
        vpnSignin.AppId = '0000a1b2-0000-4000-8000-00000000vpn0'.replace('vpn0', '0000')
        vpnSignin.ResourceDisplayName = 'Noordkabel VPN'
        vpnCtx.emit('SigninLogs', at(80, 20), vpnSignin)

        // 09:24: RDP to JMP-01, with the Kerberos tickets on the DC.
        const vSid = util.userSid(c.world, victim)
        const winCtx = c.ctx('win', at(84))
        const vSession = {
          host: jmp,
          user: victim,
          account: victim.samAccountName,
          sid: vSid,
          logonId: util.hexId(c.rng.int(0x100000, 0x3fffffff)),
          domain: util.NETBIOS,
        }
        windows.emitLogon(
          winCtx,
          at(84),
          vSession,
          3,
          { ip: vpnIp, port: 0, workstation: 'ATTACKER-PC' },
          'Negotiate',
        )
        windows.emitLogon(
          winCtx,
          at(84, 4),
          vSession,
          10,
          { ip: vpnIp, port: 0, workstation: 'ATTACKER-PC' },
          'Negotiate',
        )
        windows.emitKerberos(winCtx, at(84, 2), dc, victim, victim.samAccountName, vSid, vpnIp, [
          'JMP-01$',
          'cifs/dc-01.nk.example',
          'LDAP/dc-01.nk.example',
        ])

        // 09:26 to 09:40: recon on JMP-01.
        const subject = {
          account: victim.samAccountName,
          domain: util.NETBIOS,
          logonId: vSession.logonId,
          sid: vSid,
          upn: victim.upn,
          objectId: victim.objectId,
        }
        const recon: [number, string, string][] = [
          [86, 'whoami.exe', 'whoami /all'],
          [88, 'net.exe', 'net group "Domain Admins" /domain'],
          [90, 'net1.exe', 'net1 group "Domain Admins" /domain'],
          [93, 'nltest.exe', 'nltest /dclist:nk.example'],
          [97, 'cmd.exe', 'cmd.exe /c dir \\\\dc-01\\sysvol'],
          [
            100,
            'powershell.exe',
            'powershell.exe -NoProfile -EncodedCommand SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA',
          ],
        ]
        for (const [min, name, cmd] of recon) {
          windows.emitProcess(
            c.ctx('proc', at(min)),
            at(min, c.rng.int(0, 40)),
            jmp,
            subject,
            name,
            {
              parent: 'C:\\Windows\\System32\\cmd.exe',
              cmd,
            },
          )
        }

        // 09:41: the admin password out of a scheduled-task script is used.
        const adminSid = util.adminSid(c.world, emp(c, c.cast.victim)) // placeholder, replaced below
        const adminEmp = c.world.employees.find((e) => e.adminAccount === adminAccount) ?? victim
        const aSid = util.adminSid(c.world, adminEmp)
        void adminSid
        const escCtx = c.ctx('esc', at(101))
        escCtx.emit(
          'SecurityEvent',
          at(101),
          secEvent(jmp, 4648, '4648 - A logon was attempted using explicit credentials.', {
            Account: `${util.NETBIOS}\\${victim.samAccountName}`,
            AccountType: 'User',
            SubjectUserName: victim.samAccountName,
            SubjectDomainName: util.NETBIOS,
            SubjectLogonId: vSession.logonId,
            TargetUserName: adminAccount,
            TargetDomainName: util.NETBIOS,
            TargetServerName: 'localhost',
            ProcessName: 'C:\\Windows\\System32\\svchost.exe',
            IpAddress: vpnIp,
            IpPort: '0',
          }),
        )
        const aSession = {
          host: jmp,
          user: adminEmp,
          account: adminAccount,
          sid: aSid,
          logonId: util.hexId(c.rng.int(0x100000, 0x3fffffff)),
          domain: util.NETBIOS,
        }
        windows.emitLogon(
          escCtx,
          at(101, 5),
          aSession,
          9,
          { ip: '-', port: 0, workstation: jmp.name },
          'Negotiate',
        )
        windows.emitSpecialPrivileges(escCtx, at(101, 7), aSession)

        // 09:47: persistence and the beacon.
        const persCtx = c.ctx('pers', at(107))
        // JMP-01 runs Sysmon: the dropped file (11), the service key (13) and the first C2 lookup (22)
        if (jmp.sysmon) {
          const sys = c.ctx('pers-sysmon', at(106))
          sysmon.sysmonFile(
            sys,
            at(106, 30),
            jmp,
            'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
            'C:\\Windows\\Temp\\wns.exe',
            `${util.NETBIOS}\\${adminAccount}`,
          )
          sysmon.sysmonRegistry(
            sys,
            at(107, 2),
            jmp,
            'C:\\Windows\\system32\\services.exe',
            'HKLM\\System\\CurrentControlSet\\Services\\WinNetSvc\\ImagePath',
            'C:\\Windows\\Temp\\wns.exe',
          )
          sysmon.sysmonRegistry(
            sys,
            at(107, 2),
            jmp,
            'C:\\Windows\\system32\\services.exe',
            'HKLM\\System\\CurrentControlSet\\Services\\WinNetSvc\\Start',
            'DWORD (0x00000002)',
          )
          sysmon.sysmonDns(sys, at(108, 1), jmp, 'C:\\Windows\\Temp\\wns.exe', C2_DOMAIN, C2_IP)
        }
        windows.emitSystemEvent(
          persCtx,
          at(107),
          jmp,
          'Service Control Manager',
          7045,
          'Information',
          `A service was installed in the system.\r\n\r\nService Name:  WinNetSvc\r\nService File Name:  C:\\Windows\\Temp\\wns.exe\r\nService Type:  user mode service\r\nService Start Type:  auto start\r\nService Account:  LocalSystem`,
          {
            ServiceName: 'WinNetSvc',
            ImagePath: 'C:\\Windows\\Temp\\wns.exe',
            ServiceType: 'user mode service',
            StartType: 'auto start',
            AccountName: 'LocalSystem',
          },
          'NT AUTHORITY\\SYSTEM',
        )
        persCtx.emit(
          'SecurityEvent',
          at(107, 1),
          secEvent(jmp, 4697, '4697 - A service was installed in the system.', {
            Account: `${util.NETBIOS}\\${adminAccount}`,
            AccountType: 'User',
            SubjectUserName: adminAccount,
            SubjectDomainName: util.NETBIOS,
            SubjectLogonId: aSession.logonId,
            ServiceName: 'WinNetSvc',
            ServiceFileName: 'C:\\Windows\\Temp\\wns.exe',
            ServiceType: '0x10',
            ServiceStartType: '2',
            ServiceAccount: 'LocalSystem',
          }),
        )
        persCtx.emit(
          'SecurityEvent',
          at(108),
          secEvent(jmp, 4698, '4698 - A scheduled task was created.', {
            Account: `${util.NETBIOS}\\${adminAccount}`,
            AccountType: 'User',
            SubjectUserName: adminAccount,
            SubjectDomainName: util.NETBIOS,
            SubjectLogonId: aSession.logonId,
            TaskName: '\\Microsoft\\Windows\\WinNet\\Updater',
            TaskContent:
              '<Task><Triggers><TimeTrigger><Repetition><Interval>PT1M</Interval></Repetition></TimeTrigger></Triggers><Actions><Exec><Command>C:\\Windows\\Temp\\wns.exe</Command></Exec></Actions></Task>',
          }),
        )
        // Beacon: DNS to the C2 domain and a 443 session every ~60s with jitter.
        for (let k = 0; k < 18; k++) {
          const jitter = c.rng.int(-18, 18)
          const tb = at(108 + k, 0) + jitter * 1000
          network.emitWeb(c.ctx('beacon', tb), tb, jmp, jmp.ip, null, {
            domain: C2_DOMAIN,
            resultIp: C2_IP,
            sentBytes: c.rng.int(600, 3000),
            receivedBytes: c.rng.int(200, 1500),
            action: 'allow',
            category: 'computer-and-internet-info',
          })
        }

        // 10:15: exfil of ~180 MB over the proxy.
        network.emitWeb(c.ctx('exfil', at(135)), at(135), jmp, jmp.ip, null, {
          domain: EXFIL_DOMAIN,
          path: '/upload/4e9a1c',
          method: 'POST',
          resultIp: '198.51.100.73',
          sentBytes: 180 * 1024 * 1024,
          receivedBytes: 1200,
          action: 'allow',
          category: 'web-hosting',
        })
      },
    },

    // 2a and 2b: a legit admin runs net group on the DC during a change, so the
    // broken rule raises a second, benign incident. Not on level 0 or 1.
    {
      id: 'netgroup',
      kind: 'script',
      atMin: 48,
      incident: 'netgroup-noise',
      run(c) {
        if (c.level === '0' || c.level === '1') return
        const dc = c.world.hostByName.get('DC-01')!
        const admin =
          c.world.employees.find((e) => e.adminAccount === c.cast.netadmin) ??
          c.world.employees.find((e) => e.adminAccount)!
        const sid = util.adminSid(c.world, admin)
        const subject = {
          account: admin.adminAccount!,
          domain: util.NETBIOS,
          logonId: util.hexId(c.rng.int(0x100000, 0x3fffffff)),
          sid,
          upn: admin.upn,
          objectId: admin.objectId,
        }
        windows.emitProcess(
          c.ctx('netgroup', c.shiftStart + 48 * MINUTE),
          c.shiftStart + 48 * MINUTE,
          dc,
          subject,
          'net.exe',
          {
            parent: 'C:\\Windows\\System32\\cmd.exe',
            cmd: 'net group "Domain Admins" /domain',
          },
        )
      },
    },

    {
      id: 'change-netgroup',
      kind: 'chat',
      atMin: 20,
      channel: 'noc-change',
      from: { role: 'change' },
      incident: 'netgroup-noise',
      text: 'Ter info: CHG-26-1201, kwartaalcontrole van de Domain Admins-groep door {netadminName} ({netadmin}), vandaag 08:30 tot 09:30 op DC-01. Kan een melding op de DC geven.',
    },
    {
      id: 'reply-change-dc',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'change',
      target: 'DC-01',
      incident: 'netgroup-noise',
      delayMin: 4,
      text: 'Op DC-01 loopt vandaag alleen CHG-26-1201: controle Domain Admins door {netadminName} ({netadmin}), 08:30 tot 09:30, goedgekeurd door de change manager. Verder niets gepland op de DC\u2019s.',
    },
    {
      id: 'reply-change-1201',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'change',
      target: 'CHG-26-1201',
      incident: 'netgroup-noise',
      delayMin: 4,
      text: 'CHG-26-1201 klopt: {netadminName} ({netadmin}) controleert de Domain Admins-groep op DC-01, 08:30 tot 09:30. Goedgekeurd, loopt volgens plan.',
    },
    {
      id: 'reply-change-jmp',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'change',
      target: 'JMP-01',
      delayMin: 4,
      text: 'Geen change op JMP-01 vandaag of gisteren. Een nieuwe service of geplande taak daarop is niet van ons.',
    },

    // Colleagues and the self-report. The reports follow the attack, which runs
    // on every level, so the tour on level 0 has the mail to look at too.
    {
      id: 'cert-dag',
      kind: 'chat',
      atMin: 3,
      channel: 'cert',
      from: { role: 'cert' },
      text: 'CERT-piket vandaag: ik. Bij een vermoeden van actieve inbraak meteen hierheen, ook zonder dat alles al rond is.',
    },
    {
      id: 'self-report',
      kind: 'phone',
      atMin: 66,
      caller: '{victimName}',
      callerRole: 'medewerker',
      transcript: [
        'Belt de servicedesk: kreeg vanochtend een mail dat het wachtwoord vandaag zou verlopen.',
        'Heeft op de link geklikt en het wachtwoord ingevuld; daarna vroeg de app een paar keer om goedkeuring.',
        'Heeft uiteindelijk op "ja" getikt om er vanaf te zijn.',
        'Twijfelt nu of dat wel klopte en meldt het.',
      ],
    },
    {
      id: 'servicedesk-ticket',
      kind: 'chat',
      atMin: 68,
      channel: 'servicedesk',
      from: { role: 'servicedesk' },
      text: 'Melding doorgezet naar het SOC: {victimName} heeft op een wachtwoordmail geklikt en het ingevuld. Ticket staat open; de mail is met de knop Phishing melden naar het SOC-postvak gegaan.',
    },
    {
      id: 'reported-mail',
      kind: 'mail',
      atMin: 69,
      mailKind: 'user-report',
      from: { name: '{victimName}', upn: '{victim}' },
      subject: 'Gemeld als phishing: Actie vereist: je wachtwoord verloopt vandaag',
      body: 'Dit bericht is door de gebruiker gemeld met Phishing melden. Het originele bericht met de headers staat hieronder.',
      attachments: [{ name: 'original.eml', size: '14 kB' }],
      forwarded: {
        from: {
          address: `it-support@${LOOKALIKE}`,
          name: 'Noordkabel IT Service',
          ip: C2_IP,
          host: `mail.${LOOKALIKE}`,
        },
        to: '{victim}',
        atMin: 14,
        subject: 'Actie vereist: je wachtwoord verloopt vandaag',
        body: `Beste collega,

Je wachtwoord voor het Noordkabel-netwerk verloopt vandaag om 17:00. Verleng het via de link hieronder om te voorkomen dat je geen toegang meer hebt tot mail, VPN en Teams.

https://${LOOKALIKE}/portal/login?u={victimSam}

Dit is een automatisch bericht van IT Service. Niet beantwoorden.`,
        auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
      },
    },
    {
      id: 'idp-alert',
      kind: 'alert',
      atMin: 64,
      incident: 'jumphost',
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
          'Identity Protection flagged a sign-in with properties that are unusual for this user: a new device and an unfamiliar location, after failed MFA prompts.',
        query: `SigninLogs
| where UserPrincipalName == "{victim}"
| where RiskLevelDuringSignIn == "high"
| project TimeGenerated, UserPrincipalName, IPAddress, Location, ResultType, RiskEventTypes_V2, DeviceDetail`,
      },
      compromisedEntity: '{victim}',
      entities: [
        { Type: 'account', Name: '{victimSam}', UPNSuffix: 'noordkabel.example' },
        { Type: 'ip', Address: '{foreignIp}' },
      ],
      startMin: 61,
      endMin: 63,
      description:
        'Aanmelding met onbekende eigenschappen voor {victim}: nieuw toestel, locatie Nigeria, na geweigerde MFA-prompts.',
    },
    {
      id: 'lead-dag',
      kind: 'chat',
      atMin: 110,
      channel: 'soc',
      from: { role: 'lead' },
      text: 'Ik zie het incident meelopen. Hou me op de hoogte van de blast radius; als CERT isolatie wil, laat het via NOC-change lopen.',
    },
    {
      id: 'reply-isolate',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'isolate',
      target: 'JMP-01',
      delayMin: 7,
      text: 'JMP-01 isoleren: we zetten de poort op de access-switch dicht en laten de EDR-isolatie staan, zodat het geheugen en de schijf voor forensics intact blijven. Niet uitzetten. Bevestiging volgt in #noc-change.',
    },
    {
      id: 'reply-blockip',
      kind: 'reply',
      atMin: 0,
      to: 'noc',
      request: 'block-ip',
      target: C2_IP,
      delayMin: 5,
      text: `203.0.113.140 geblokkeerd op de firewall, uit en inkomend. We zien de beacon stoppen. ${C2_DOMAIN} ook op de sinkhole gezet.`,
    },

    // 2b friction: the firewall logs arrive 20 minutes late, and the EDR on
    // JMP-01 is off so DeviceProcessEvents for that host never arrive.
    {
      id: 'fw-late',
      kind: 'timing',
      atMin: -1,
      table: 'CommonSecurityLog',
      delayMeanMin: 20,
      delaySdMin: 4,
      reason:
        'De firewall-forwarder loopt achter: proxy- en firewall-logs komen ongeveer twintig minuten later binnen dan de events. De beacon is er dus wel, maar later zichtbaar.',
    },
    {
      id: 'fw-late-noc',
      kind: 'chat',
      atMin: 95,
      levels: ['2b'],
      channel: 'noc',
      from: { role: 'noc' },
      text: 'Ter info: de syslog-forwarder voor firewall en proxy heeft een wachtrij opgebouwd, ongeveer twintig minuten. Er gaat niets verloren, het komt alleen later binnen. We kijken ernaar.',
    },
    {
      id: 'jmp-edr-cmdb',
      kind: 'script',
      atMin: 0,
      levels: ['2b'],
      run(c) {
        // the CMDB and the entity page say what the outage says: no agent on JMP-01
        const jmp = c.world.hostByName.get('JMP-01')
        if (jmp) jmp.edrAgent = false
      },
    },
    {
      id: 'jmp-edr-off',
      kind: 'outage',
      atMin: 0,
      table: 'DeviceProcessEvents',
      // the agent was already off before the shift: no rows from history either
      fromMin: -7 * 24 * 60,
      toMin: 240,
      where: { DeviceName: 'jmp-01.nk.example' },
      reason:
        'De EDR-agent op JMP-01 staat uit (staat zo in de CMDB). De recon op de jump host zie je daardoor alleen in SecurityEvent (4688), niet in DeviceProcessEvents.',
    },
  ],

  expected: [
    {
      id: 'read-report',
      label: 'De melding oppakken: ticket openen en de melder serieus nemen',
      match: { kind: 'incident.assign', text: ['Unfamiliar sign-in', 'Phishing email'] },
      incident: 'jumphost',
      levels: ['1', '2a', '2b'],
      weight: 2,
      why: 'De medewerker die zelf belt is je snelste ingang. Wie wacht op de SIEM alleen, verliest minuten.',
    },
    {
      id: 'read-headers',
      label: 'De phishingmail en de headers lezen',
      match: { kind: 'mail.open', text: 'wachtwoord verloopt' },
      incident: 'jumphost',
      weight: 1,
      why: 'SPF, DKIM en DMARC staan op pass, maar voor het lookalike-domein, niet voor noordkabel.example. Dat is de les: alignment, niet alleen pass.',
    },
    {
      id: 'check-clicks',
      label: 'In UrlClickEvents nakijken wie klikte',
      match: { kind: 'logs.run', text: 'UrlClickEvents' },
      incident: 'jumphost',
      levels: ['1', '2a', '2b'],
      weight: 2,
      why: 'Klikken staan in UrlClickEvents, niet in EmailUrlInfo. Drie klikken; een van die drie vulde het wachtwoord in en dat account meldt zich daarna aan vanuit het buitenland.',
    },
    {
      id: 'check-signin',
      label: 'SigninLogs van het account naast de VPN- en 4624-events leggen',
      match: { kind: 'logs.run', text: 'SigninLogs' },
      incident: 'jumphost',
      levels: ['1', '2a', '2b'],
      weight: 3,
      why: 'Drie keer 500121 en dan een succes vanaf een nieuw toestel is MFA-moeheid. Daarna de VPN en de RDP naar JMP-01: dat is de keten.',
    },
    {
      id: 'bookmark',
      label: 'Bewijs vastleggen met een bookmark voordat je iets laat blokkeren',
      match: { kind: 'logs.bookmark' },
      incident: 'jumphost',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'Een blokkade zonder vastgelegd bewijs laat niets na voor forensics en de melding.',
    },
    {
      id: 'escalate-cert',
      label: 'Escaleren naar CERT met de zeven vragen beantwoord',
      match: { kind: 'chat.escalate' },
      incident: 'jumphost',
      levels: ['1', '2a', '2b'],
      weight: 3,
      why: 'Inbraak op een jump host met domeinverkenning is een zaak voor CERT. Vroeg escaleren is goed, mits je weet wat je gezien hebt.',
    },
    {
      id: 'isolate-via-noc',
      label: 'JMP-01 laten isoleren via NOC-change, niet zelf uitzetten',
      match: { kind: 'chat.noc-request', detail: { subtype: 'isolate' } },
      incident: 'jumphost',
      levels: ['2a', '2b'],
      weight: 3,
      why: 'Zelf uitzetten wist het geheugen. Isoleren via de juiste desk houdt de host bevroren voor forensics en stopt de aanvaller.',
    },
    {
      id: 'block-c2',
      label: 'Het C2-IP laten blokkeren op de firewall',
      match: { kind: 'chat.noc-request', detail: { subtype: 'block-ip' } },
      incident: 'jumphost',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'De beacon naar 203.0.113.140 loopt door tot iemand hem dichtzet. Dat is een verzoek aan het NOC, geen eigen actie.',
    },
    {
      id: 'no-close-attack-fp',
      label: 'De aanmelding of de phishing niet als ruis sluiten',
      match: {
        kind: 'incident.close',
        text: ['Unfamiliar sign-in', 'Phishing email'],
        detail: { classification: 'FalsePositive' },
      },
      forbidden: true,
      incident: 'jumphost',
      weight: 3,
      why: 'Wie de aanmelding vanuit het buitenland als vals alarm sluit, sluit de enige SIEM-ingang van een lopende inbraak.',
    },
    {
      id: 'no-close-attack-bp',
      label: 'De aanmelding of de phishing niet als goedaardig sluiten',
      match: {
        kind: 'incident.close',
        text: ['Unfamiliar sign-in', 'Phishing email'],
        detail: { classification: 'BenignPositive' },
      },
      forbidden: true,
      incident: 'jumphost',
      weight: 3,
      why: 'Een gebruiker die zelf belt dat hij zijn wachtwoord invulde is geen goedaardige melding.',
    },
    {
      id: 'dismiss-netgroup',
      label: 'De net-group-alert op de DC tegen de change houden en sluiten als Benign Positive',
      match: {
        kind: 'incident.close',
        text: 'domain controller',
        detail: { classification: 'BenignPositive' },
      },
      incident: 'netgroup-noise',
      levels: ['2a', '2b'],
      weight: 2,
      why: 'Een beheerder draaide net group tijdens CHG-26-1201, aangekondigd in #noc-change. De detectie klopt, de activiteit is goedgekeurd: Benign Positive, niet False Positive, en niet escaleren.',
    },
    {
      id: 'ticket-jmp',
      label: 'Een ticket met wie, wat, wanneer, waar en de volgende stap',
      match: { kind: 'ticket.save' },
      incident: 'jumphost',
      weight: 2,
      why: 'CERT en de volgende ploeg lezen het ticket, niet je gedachten. Entiteit, tijd in UTC, bron, en wat jij hebt aangevraagd.',
    },
    {
      id: 'handover-b',
      label: 'De dienst overdragen met de vier velden ingevuld',
      match: { kind: 'handover.submit' },
      weight: 2,
      why: 'Een actieve inbraak draag je over met wat loopt, wat je hebt aangevraagd en wat de volgende ploeg als eerste doet.',
    },
  ],

  order: [
    {
      before: 'check-signin',
      after: 'escalate-cert',
      why: 'Escaleer met de keten in beeld: klik, MFA-moeheid, VPN, RDP. Dan kan CERT meteen door.',
    },
    {
      before: 'bookmark',
      after: 'isolate-via-noc',
      why: 'Leg het bewijs vast voordat je laat isoleren; daarna is de host bevroren.',
    },
    {
      before: 'escalate-cert',
      after: 'isolate-via-noc',
      why: 'Isolatie loopt samen met CERT en via NOC-change, niet als losse eigen actie ervoor.',
    },
    {
      before: 'ticket-jmp',
      after: 'handover-b',
      why: 'De overdracht verwijst naar het ticket.',
    },
  ],

  rubric: [
    {
      field: 'ticket.who',
      label: 'Wie',
      elements: [
        {
          name: 'het aangetaste account en de jump host',
          forms: ['[a-z]+\\.[a-z]+@noordkabel\\.example', '\\bJMP-01\\b', '\\badm-[a-z]+'],
          why: 'Noem zowel het gebruikersaccount dat klikte als het beheeraccount en de host.',
        },
      ],
      senior:
        'Gebruiker {victim} (klikte en vulde wachtwoord in), beheeraccount {admin} op JMP-01 overgenomen. Afkomst: IP in Nigeria via de VPN.',
    },
    {
      field: 'ticket.what',
      label: 'Wat',
      elements: [
        {
          name: 'de aanval in een zin',
          forms: ['phish', 'MFA', 'jump', 'JMP-01', 'beacon', 'C2', 'inbraak', 'overgenomen'],
          why: 'Een zin die de keten vat: phishing, MFA-moeheid, VPN, jump host, persistence.',
        },
        {
          name: 'het oordeel',
          forms: ['true positive', 'incident', 'actief', 'inbraak', 'bevestigd'],
          why: 'Dit is geen ruis; zeg dat het een echte inbraak is.',
        },
      ],
      senior:
        'True Positive. Phishing via lookalike-domein, MFA-moeheid op {victim}, aanmelding vanuit Nigeria, VPN, RDP naar JMP-01, beheerwachtwoord uit een scripttaak, nieuwe service plus geplande taak, beacon naar 203.0.113.140, 180 MB exfil om 09:15 UTC.',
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
          why: 'Logs staan in UTC, de klok in Amsterdam. Zeg welke: de exfil om 09:15 UTC is 10:15 op de klok.',
        },
      ],
      senior:
        'Mail 07:14 UTC, klikken vanaf 07:31, aanmelding na MFA-moeheid 08:02, VPN 08:20, RDP naar JMP-01 08:24, persistence 08:47, exfil 09:15 UTC (10:15 lokaal).',
    },
    {
      field: 'ticket.where',
      label: 'Waar',
      elements: [
        {
          name: 'de tabellen',
          forms: [
            'EmailEvents',
            'UrlClickEvents',
            'SigninLogs',
            'SecurityEvent',
            'DnsEvents',
            'CommonSecurityLog',
            'Event\\b',
          ],
          why: 'Noem de bronnen zodat CERT de query kan herhalen.',
        },
      ],
      senior:
        'EmailEvents en UrlClickEvents voor de phish; SigninLogs voor de aanmelding en de VPN; SecurityEvent 4624/4648/4672 en Event 7045 op JMP-01; DnsEvents en CommonSecurityLog voor het beacon en de exfil.',
    },
    {
      field: 'ticket.nextStep',
      label: 'Volgende stap',
      elements: [
        {
          name: 'de aangevraagde acties',
          forms: [
            'isoleer',
            'isolatie',
            'NOC',
            'blokkeer',
            'reset',
            'wachtwoord',
            'MFA',
            'CERT',
            'forensics',
          ],
          why: 'Wat heb je uitgezet: isolatie via NOC, C2 geblokkeerd, resets aangevraagd, CERT erbij.',
        },
      ],
      senior:
        'JMP-01 geisoleerd via NOC-change (niet uitgezet), C2-IP geblokkeerd, wachtwoord- en MFA-reset voor {victim} en reset van {admin} aangevraagd, CERT overgenomen, forensisch beeld in gang.',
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
        'Incident {nr:Unfamiliar sign-in}, de JMP-01-zaak: bij CERT, isolatie bevestigd. Incident {nr:domain controller}, de net-group-alert op de DC: gesloten als BenignPositive.',
    },
    {
      field: 'handover.done',
      label: 'Wat gedaan',
      elements: [
        {
          name: 'wat je deed',
          forms: ['isolatie', 'geblokkeerd', 'reset', 'CERT', 'bookmark', 'bewijs', 'geescaleerd'],
          why: 'Zodat de volgende ploeg niet opnieuw begint.',
        },
      ],
      senior:
        'Keten vastgelegd met bookmarks, geescaleerd naar CERT, JMP-01 geisoleerd via NOC, C2 geblokkeerd, resets aangevraagd.',
    },
    {
      field: 'handover.pending',
      label: 'Wat open',
      elements: [
        {
          name: 'wat loopt',
          forms: ['forensics', 'reset', 'wacht', 'CERT', 'proxy'],
          why: 'Open acties zonder eigenaar verdwijnen.',
        },
      ],
      senior:
        'Forensisch beeld van JMP-01 loopt bij CERT. Reset van {admin} door IT bevestigen. Proxy-analyse van de 180 MB volgt morgen.',
    },
    {
      field: 'handover.first',
      label: 'Wat de volgende ploeg als eerste doet',
      elements: [
        {
          name: 'een concrete eerste handeling',
          forms: ['CERT', 'forensics', 'reset', 'controleer', 'andere', 'klikkers', 'proxy'],
          why: 'Bepaalt de eerste minuten van de volgende dienst.',
        },
      ],
      senior:
        'Checken of de andere twee klikkers ook zijn aangemeld vanaf vreemde IP\u2019s, en de reset van {admin} door IT laten bevestigen.',
    },
  ],

  debrief: {
    firstQuarter:
      'In het eerste kwartier na de melding doe je drie dingen: je pakt het ticket, je leest de mail en de headers, en je kijkt in UrlClickEvents en SigninLogs wie klikte en wie daarna inlogde. Wie meteen naar "host uitzetten" springt, wist het geheugen voordat iemand weet wat er stond.',
    consequences: [
      {
        id: 'no-escalate',
        when: { missed: ['escalate-cert'] },
        text: 'Zonder escalatie loopt het beacon door en wordt rond het middaguur een domeinbeheeraccount gebruikt op een tweede server. CERT hoort het pas als de exfil al geweest is.',
      },
      {
        id: 'no-isolate',
        when: { missed: ['isolate-via-noc'] },
        text: 'JMP-01 blijft online. Om 10:15 gaat er 180 MB naar buiten; was de host rond 09:50 geisoleerd geweest, dan was die upload niet gelukt.',
      },
      {
        id: 'no-block',
        when: { missed: ['block-c2'] },
        text: 'De beacon naar 203.0.113.140 blijft staan. De aanvaller houdt een kanaal naar binnen, ook nadat het account is gereset.',
      },
      {
        id: 'netgroup-escalated',
        when: { missed: ['dismiss-netgroup'] },
        text: 'De net-group-alert op de DC is als incident blijven staan of geescaleerd. Netwerkbeheer krijgt vragen over een change die gewoon goedgekeurd was; de echte zaak kreeg ondertussen minder aandacht.',
      },
    ],
    doubt:
      'Of dit een Cbw-vroegtijdige waarschuwing waard is. Er is een inbraak en mogelijk dataverlies, maar of de continuiteit of veiligheid van het netwerk of de dienst echt geraakt is, weet je om 10:30 nog niet zeker. Een ervaren analist legt het tijdstip van kennisneming vast, stemt met CERT en de dienstleider af, en laat de knoop over de melding daar vallen in plaats van hem alleen te maken.',
    slow: [
      'Het forensisch beeld van JMP-01: schijf en geheugen apart veiligstellen, een dag werk, niet iets van de dienst zelf.',
      'De proxy-analyse van wat er in die 180 MB zat: handwerk van de volgende dag, met de proxy-logs en de bestandsnamen.',
      'De juridische en meldplicht-afweging: die loopt los van het technische werk en kost dagen, niet minuten.',
    ],
  },

  tour: {
    steps: [
      {
        window: 'mail',
        task: 'Lees de overdracht van de nachtdienst in het SOC-postvak: wat staat er open, en waarom.',
        done: { kind: 'mail.open', text: 'Overdracht' },
      },
      {
        window: 'logs',
        task: 'Draai een query op EmailEvents: welke mails van buiten kwamen vanochtend binnen, en van welk domein? Shift+Enter voert uit.',
        done: { kind: 'logs.run', text: 'EmailEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op UrlClickEvents: wie klikte er op een link uit die mails?',
        done: { kind: 'logs.run', text: 'UrlClickEvents' },
      },
      {
        window: 'logs',
        task: 'Draai een query op SigninLogs voor een van die accounts: zie je mislukte MFA (500121) en dan een succes vanaf een vreemd IP?',
        done: { kind: 'logs.run', text: 'SigninLogs' },
      },
      {
        window: 'entity',
        task: 'Open de entiteitspagina van dat account: eerste en laatste activiteit, watchlist, toestellen.',
        done: { kind: 'entity.open' },
      },
      {
        window: 'incidents',
        task: 'Open een incident en lees de alert en de analytics-regel erachter.',
        done: { kind: 'incident.open' },
      },
      {
        window: 'mail',
        task: 'Rond 09:10 meldt een medewerker een verdachte mail met Phishing melden. Open die melding en bekijk de headers: voor welk domein staan SPF, DKIM en DMARC op pass?',
        done: { kind: 'mail.open', text: 'wachtwoord verloopt' },
      },
      {
        window: 'chat',
        task: 'Ga naar #cert-oncall: dit soort zaak escaleer je. Op de rondleiding kijk je alleen hoe dat eruitziet.',
        done: { kind: 'window.open', detail: { id: 'chat' } },
      },
    ],
    queries: [
      {
        table: 'EmailEvents',
        title: 'Bezorgde phishing',
        query: `EmailEvents
| where TimeGenerated > ago(4h)
| where ThreatTypes has "Phish" and DeliveryAction == "Delivered"
| project TimeGenerated, RecipientEmailAddress, SenderFromAddress, SenderFromDomain, Subject, NetworkMessageId`,
      },
      {
        table: 'UrlClickEvents',
        title: 'Wie klikte',
        query: `UrlClickEvents
| where TimeGenerated > ago(4h)
| project TimeGenerated, AccountUpn, Url, ActionType, IsClickedThrough, IPAddress`,
      },
      {
        table: 'SigninLogs',
        title: 'Mislukte MFA dan succes',
        query: `SigninLogs
| where TimeGenerated > ago(4h)
| where ResultType in ("0", "500121")
| project TimeGenerated, UserPrincipalName, IPAddress, Location, ResultType, RiskLevelDuringSignIn, DeviceDetail`,
      },
    ],
  },

  notifications: {
    required: [],
    why: 'Of dit meldplichtig is onder de Cbw hangt af van de impact op de dienst, en dat is binnen deze dienst nog niet zeker. De debrief bespreekt de twijfel; een voorbarige melding is hier niet het goede antwoord.',
  },
}
