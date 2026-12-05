// Web sessions fan out to DnsEvents, the firewall (CommonSecurityLog, PAN-OS
// TRAFFIC and URL logs) and DeviceNetworkEvents on EDR hosts. VPN sessions
// write GlobalProtect rows. Linux boxes write Syslog.
import type { HourCtx, Source } from '../context'
import { COMMON_DOMAINS, INTERNAL_DOMAIN, LINUX_PROCESSES, USER_AGENTS } from '../names'
import { localParts, officeActivity, opsActivity } from '../time'
import { eventDataXml, fakeHash } from '../util'
import type { Employee, Host } from '../world'
import { fnv1a } from '../rng'

const APP_FOR_DOMAIN = (d: string): { app: string; category: string; port: number } => {
  if (
    d.includes('microsoft') ||
    d.includes('office') ||
    d.includes('msftauth') ||
    d.includes('live.com') ||
    d.includes('sharepoint') ||
    d.includes('windowsupdate')
  )
    return { app: 'ms-office365', category: 'computer-and-internet-info', port: 443 }
  if (d.includes('google') || d.includes('gstatic'))
    return { app: 'google-base', category: 'search-engines', port: 443 }
  if (d.includes('youtube')) return { app: 'youtube-base', category: 'streaming-media', port: 443 }
  if (d.includes('github'))
    return { app: 'github-base', category: 'computer-and-internet-info', port: 443 }
  if (d.includes('digicert'))
    return { app: 'ocsp', category: 'computer-and-internet-info', port: 80 }
  if (d.includes('ntp')) return { app: 'ntp', category: 'any', port: 123 }
  if (d.includes('nos.nl') || d.includes('nu.nl'))
    return { app: 'web-browsing', category: 'news', port: 443 }
  if (d.includes('linkedin'))
    return { app: 'linkedin-base', category: 'social-networking', port: 443 }
  if (d.includes('slack') || d.includes('zoom'))
    return { app: 'ssl', category: 'business-and-economy', port: 443 }
  return { app: 'ssl', category: 'computer-and-internet-info', port: 443 }
}

/** Stable public IP for a domain, from the documentation ranges. */
export function resolve(domain: string): string {
  const h = fnv1a(domain)
  return `${['203.0.113', '198.51.100', '192.0.2'][h % 3]}.${((h >>> 8) % 254) + 1}`
}

export interface WebOptions {
  domain: string
  path?: string
  method?: string
  action?: 'allow' | 'deny' | 'drop' | 'reset-both' | 'block-url'
  category?: string
  sentBytes?: number
  receivedBytes?: number
  userAgent?: string
  edr?: boolean
  dns?: boolean
  queryType?: 'A' | 'AAAA' | 'TXT' | 'MX' | 'SRV' | 'PTR'
  resultIp?: string | null
}

export function emitWeb(
  ctx: HourCtx,
  t: number,
  host: Host | null,
  clientIp: string,
  user: Employee | null,
  o: WebOptions,
): void {
  const r = ctx.rng
  const site = host?.site ?? 'HQ Utrecht'
  const dns = ctx.world.hostByName.get(site === 'Groningen' ? 'DC-02' : 'DC-01')!
  const nx = o.resultIp === null
  const ipAddr = o.resultIp ?? resolve(o.domain)
  if (o.dns !== false) {
    ctx.emit('DnsEvents', t, {
      Computer: dns.fqdn,
      ClientIP: clientIp,
      Name: o.domain,
      QueryType: o.queryType ?? 'A',
      IPAddresses: nx ? '' : ipAddr,
      Result: nx ? 'Name Error' : 'Success',
      // the DNS response code: 0 NOERROR, 3 NXDOMAIN
      ResultCode: nx ? 3 : 0,
      SubType: 'LookupQuery',
      EventId: 257,
      MaliciousIP: '',
      IndicatorThreatType: '',
      // an int in the real table, only filled for threat-intel matches
      Severity: null,
      ThreatDescription: '',
      Confidence: '',
    })
  }
  if (nx) return
  const meta = APP_FOR_DOMAIN(o.domain)
  const action = o.action ?? 'allow'
  const sport = r.int(49152, 65535)
  const sent = o.sentBytes ?? r.int(600, 40_000)
  const recv = o.receivedBytes ?? r.int(1_000, 900_000)
  const t2 = t + r.int(5, 120)
  const fw = ctx.world.hostByName.get('FW-01')!
  const fromZone = clientIp.startsWith('10.60.')
    ? 'vpn-users'
    : host && host.role !== 'workstation'
      ? 'trust-servers'
      : 'trust-users'
  const rule =
    action === 'allow' || action === 'block-url'
      ? fromZone === 'trust-servers'
        ? 'Servers-to-Internet'
        : 'Users-to-Internet'
      : 'Deny-All'
  const duration = action === 'allow' ? r.int(1, 60) : 0
  // PAN-OS CEF: the Signature ID header carries the log subtype, the Name header the log type.
  const traffic = {
    DeviceVendor: 'Palo Alto Networks',
    DeviceProduct: 'PAN-OS',
    DeviceVersion: '11.1.4',
    Protocol: meta.port === 123 ? 'udp' : 'tcp',
    SourceIP: clientIp,
    SourcePort: sport,
    SourceUserName: user ? `nk\\${user.samAccountName}` : '',
    SourceHostName: host?.name ?? '',
    DestinationIP: ipAddr,
    DestinationPort: meta.port,
    DestinationHostName: '',
    DestinationUserName: '',
    DeviceInboundInterface:
      fromZone === 'vpn-users'
        ? 'tunnel.1'
        : site === 'Groningen'
          ? 'ethernet1/4'
          : site === 'Rotterdam'
            ? 'ethernet1/3'
            : 'ethernet1/2',
    DeviceOutboundInterface: 'ethernet1/1',
    DeviceCustomString1: rule,
    DeviceCustomString1Label: 'Rule',
    DeviceCustomString3: 'vsys1',
    DeviceCustomString3Label: 'VirtualLocation',
    DeviceCustomString4: fromZone,
    DeviceCustomString4Label: 'FromZone',
    DeviceCustomString5: 'untrust',
    DeviceCustomString5Label: 'ToZone',
    DeviceCustomString6: 'LFP-Sentinel',
    DeviceCustomString6Label: 'LogSetting',
    DeviceCustomNumber1: r.int(100000, 9999999),
    DeviceCustomNumber1Label: 'SessionID',
    EventCount: 1,
    Computer: fw.fqdn,
    DeviceName: fw.name,
    DeviceAddress: fw.ip,
    ReceiptTime: String(t2),
  }
  // TRAFFIC log, written when the session ends.
  ctx.emit('CommonSecurityLog', t2 + duration * 1000, {
    ...traffic,
    DeviceEventClassID:
      action === 'allow' || action === 'block-url' ? 'end' : action === 'deny' ? 'deny' : 'drop',
    Activity: 'TRAFFIC',
    LogSeverity: action === 'allow' ? '1' : '3',
    DeviceAction: action === 'block-url' ? 'allow' : action,
    SimplifiedDeviceAction: action === 'allow' || action === 'block-url' ? 'allow' : 'deny',
    ApplicationProtocol: meta.app,
    RequestURL: '',
    RequestMethod: '',
    RequestClientApplication: '',
    RequestContext: '',
    SentBytes: action === 'allow' ? sent : 0,
    ReceivedBytes: action === 'allow' ? recv : 0,
    DeviceCustomNumber2: action === 'allow' ? r.int(10, 900) : r.int(1, 3),
    DeviceCustomNumber2Label: 'PacketsTotal',
    DeviceCustomNumber3: duration,
    DeviceCustomNumber3Label: 'SessionDuration',
    FlexString1: action === 'allow' ? '0x400053' : '0x0',
    FlexString1Label: 'Flags',
    AdditionalExtensions: `PanOSSessionEndReason=${action === 'allow' ? r.pick(['tcp-fin', 'tcp-rst-from-client', 'aged-out', 'tcp-rst-from-server']) : 'policy-deny'};PanOSDestinationLocation=${ipAddr.startsWith('203.0.113') ? 'US' : 'NL'};PanOSSourceLocation=10.0.0.0-10.255.255.255`,
    Message: '',
    StartTime: t2,
    EndTime: t2 + duration * 1000,
  })
  // URL filtering log for web traffic.
  if (meta.port === 443 || meta.port === 80) {
    ctx.emit('CommonSecurityLog', t2 + 50, {
      ...traffic,
      DeviceEventClassID: 'url',
      Activity: 'THREAT',
      LogSeverity: action === 'block-url' ? '3' : '1',
      DeviceAction: action === 'block-url' ? 'block-url' : 'alert',
      SimplifiedDeviceAction: action === 'block-url' ? 'deny' : 'allow',
      ApplicationProtocol: meta.port === 443 ? 'ssl' : 'web-browsing',
      RequestURL: `${o.domain}${o.path ?? '/'}`,
      RequestMethod: o.method ?? (meta.port === 443 ? '' : 'GET'),
      RequestClientApplication: meta.port === 80 ? (o.userAgent ?? r.pick(USER_AGENTS)) : '',
      RequestContext: meta.port === 80 ? 'text/html' : '',
      SentBytes: 0,
      ReceivedBytes: 0,
      DeviceCustomString2: o.category ?? meta.category,
      DeviceCustomString2Label: 'URLCategory',
      DeviceCustomNumber2: 1,
      DeviceCustomNumber2Label: 'RepeatCount',
      AdditionalExtensions: `PanOSThreatCategory=${o.category ?? meta.category};PanOSURLCategoryList=${o.category ?? meta.category},low-risk`,
      Message: `${o.domain}${o.path ?? '/'}`,
      StartTime: t2,
      EndTime: t2,
    })
  }
  // Sysmon network connection on servers that run it.
  if (host?.sysmon && o.edr !== false && r.chance(0.5)) {
    ctx.emit('Event', t2, {
      Computer: host.fqdn,
      Source: 'Microsoft-Windows-Sysmon',
      EventLog: 'Microsoft-Windows-Sysmon/Operational',
      EventID: 3,
      EventLevel: 4,
      EventLevelName: 'Information',
      EventCategory: 3,
      UserName: 'NT AUTHORITY\\SYSTEM',
      RenderedDescription: `Network connection detected:\r\nRuleName: -\r\nUtcTime: ${new Date(t2).toISOString().replace('T', ' ').slice(0, 23)}\r\nProcessId: ${r.int(800, 9000)}\r\nImage: C:\\Windows\\System32\\svchost.exe\r\nUser: NT AUTHORITY\\NETWORK SERVICE\r\nProtocol: tcp\r\nInitiated: true\r\nSourceIp: ${clientIp}\r\nSourcePort: ${sport}\r\nDestinationIp: ${ipAddr}\r\nDestinationHostname: ${o.domain}\r\nDestinationPort: ${meta.port}`,
      ParameterXml: '',
      EventData: eventDataXml({
        RuleName: '-',
        UtcTime: new Date(t2).toISOString().replace('T', ' ').slice(0, 23),
        ProcessGuid: `{${r.uuid()}}`,
        ProcessId: r.int(800, 9000),
        Image: 'C:\\Windows\\System32\\svchost.exe',
        User: 'NT AUTHORITY\\NETWORK SERVICE',
        Protocol: 'tcp',
        Initiated: 'true',
        SourceIsIpv6: 'false',
        SourceIp: clientIp,
        SourceHostname: host.fqdn,
        SourcePort: sport,
        DestinationIsIpv6: 'false',
        DestinationIp: ipAddr,
        DestinationHostname: o.domain,
        DestinationPort: meta.port,
        DestinationPortName: meta.port === 443 ? 'https' : meta.port === 80 ? 'http' : '',
      }),
    })
  }
  // EDR network event on the endpoint.
  if (host?.edrAgent && o.edr !== false && r.chance(0.6)) {
    const proc = user
      ? r.weighted([
          ['msedge.exe', 55],
          ['OUTLOOK.EXE', 15],
          ['ms-teams.exe', 15],
          ['OneDrive.exe', 5],
          ['svchost.exe', 10],
        ] as const)
      : 'svchost.exe'
    const folder =
      proc === 'msedge.exe'
        ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
        : proc === 'OUTLOOK.EXE'
          ? 'C:\\Program Files\\Microsoft Office\\root\\Office16\\OUTLOOK.EXE'
          : proc === 'svchost.exe'
            ? 'C:\\Windows\\System32\\svchost.exe'
            : `C:\\Program Files\\${proc}`
    ctx.emit('DeviceNetworkEvents', t2, {
      Timestamp: t2,
      DeviceId: host.deviceId,
      DeviceName: host.fqdn,
      ActionType:
        action === 'allow' || action === 'block-url' ? 'ConnectionSuccess' : 'ConnectionFailed',
      RemoteIP: ipAddr,
      RemotePort: meta.port,
      RemoteUrl: o.domain,
      LocalIP: clientIp,
      LocalPort: sport,
      Protocol: meta.port === 123 ? 'Udp' : 'Tcp',
      LocalIPType: 'Private',
      RemoteIPType: 'Public',
      InitiatingProcessAccountDomain: user ? 'nk' : 'nt authority',
      InitiatingProcessAccountName: user ? user.samAccountName : 'system',
      InitiatingProcessAccountSid: user ? '' : 'S-1-5-18',
      InitiatingProcessAccountUpn: user?.upn ?? '',
      InitiatingProcessAccountObjectId: user?.objectId ?? '',
      InitiatingProcessLogonId: String(r.int(100000, 9999999)),
      InitiatingProcessIntegrityLevel: user ? 'Medium' : 'System',
      InitiatingProcessTokenElevation: 'TokenElevationTypeDefault',
      InitiatingProcessSHA1: fakeHash(folder, 40),
      InitiatingProcessSHA256: fakeHash(folder, 64),
      InitiatingProcessMD5: fakeHash(folder, 32),
      InitiatingProcessFileName: proc,
      InitiatingProcessFileSize: 3_000_000,
      InitiatingProcessId: r.int(1200, 32000),
      InitiatingProcessCommandLine:
        proc === 'msedge.exe'
          ? `"${folder}" --type=utility --utility-sub-type=network.mojom.NetworkService`
          : proc === 'svchost.exe'
            ? 'svchost.exe -k NetworkService -p -s Dnscache'
            : `"${folder}"`,
      InitiatingProcessCreationTime: t2 - r.int(60_000, 8 * 3600_000),
      InitiatingProcessFolderPath: folder,
      InitiatingProcessParentId: r.int(400, 2000),
      InitiatingProcessParentFileName: proc === 'svchost.exe' ? 'services.exe' : 'explorer.exe',
      InitiatingProcessParentCreationTime: t2 - 86400_000,
      ReportId: r.int(1000, 99999999),
      AdditionalFields: {},
    })
  }
}

export interface VpnOptions {
  user: Employee
  publicIp: string
  assignedIp: string
  result: 'success' | 'failure'
  reason?: string
  client?: string
}

export function emitVpn(ctx: HourCtx, t: number, o: VpnOptions): void {
  const vpn = ctx.world.hostByName.get('VPN-01')!
  const client = o.client ?? 'GlobalProtect 6.2.5'
  const ext = (event: string, status: string, privateIp: string, desc: string) =>
    `PanOSEventIDValue=${event};PanOSEventStatus=${status};PanOSGateway=GP-Gateway-NL;PanOSPortal=GP-Portal;PanOSPrivateIPv4=${privateIp};PanOSPublicIPv4=${o.publicIp};PanOSClientVersion=${client};PanOSEndpointOSType=Windows;PanOSAuthMethod=SAML;PanOSTunnelType=IPSec;PanOSSourceRegion=NL;PanOSConnectionMethod=on-demand;PanOSDescription=${desc}`
  const common = {
    DeviceVendor: 'Palo Alto Networks',
    DeviceProduct: 'PAN-OS',
    DeviceVersion: '11.1.4',
    DeviceEventClassID: 'globalprotect',
    Activity: 'GLOBALPROTECT',
    SourceIP: o.publicIp,
    SourceUserName: `nk\\${o.user.samAccountName}`,
    SourceHostName: o.user.deviceName,
    DestinationIP: vpn.ip,
    DestinationUserName: '',
    Protocol: 'udp',
    Computer: vpn.fqdn,
    DeviceName: vpn.name,
    DeviceAddress: vpn.ip,
    DeviceCustomString3: 'vsys1',
    DeviceCustomString3Label: 'VirtualLocation',
    EventCount: 1,
    ApplicationProtocol: 'panos-global-protect',
    ReceiptTime: String(t),
  }
  ctx.emit('CommonSecurityLog', t, {
    ...common,
    LogSeverity: o.result === 'success' ? '1' : '3',
    DeviceAction: o.result,
    AdditionalExtensions: ext(
      'gateway-auth',
      o.result,
      '',
      o.result === 'success'
        ? 'login succeeded'
        : (o.reason ?? 'Authentication failed: Invalid username or password'),
    ),
    Message:
      o.result === 'success'
        ? 'login succeeded'
        : (o.reason ?? 'Authentication failed: Invalid username or password'),
    StartTime: t,
    EndTime: t,
  })
  if (o.result === 'success') {
    ctx.emit('CommonSecurityLog', t + ctx.rng.int(1500, 6000), {
      ...common,
      LogSeverity: '1',
      DeviceAction: 'success',
      AdditionalExtensions: ext(
        'gateway-connected',
        'success',
        o.assignedIp,
        'client configuration generated',
      ),
      Message: 'client configuration generated',
      StartTime: t,
      EndTime: t,
    })
  }
}

export function emitSyslog(
  ctx: HourCtx,
  t: number,
  host: Host,
  facility: string,
  severity: string,
  process: string,
  pid: number,
  message: string,
): void {
  ctx.emit('Syslog', t, {
    Computer: host.fqdn,
    HostIP: host.ip,
    HostName: host.name.toLowerCase(),
    Facility: facility,
    SeverityLevel: severity,
    ProcessName: process,
    ProcessID: String(pid),
    SyslogMessage: message,
    EventTime: t,
    SourceSystem: 'Linux',
  })
}

function linuxBackground(ctx: HourCtx, host: Host): void {
  const r = ctx.rng
  const n = r.poisson(
    (host.name.startsWith('LNX-WEB') || host.name === 'MX-01' ? 14 : 6) *
      opsActivity(ctx.hourStart) *
      ctx.density,
  )
  const exposed = host.name.startsWith('LNX-WEB') || host.name === 'MX-01'
  for (let i = 0; i < n; i++) {
    const t = ctx.hourStart + r.int(0, 3599_000)
    const p = r.pick(LINUX_PROCESSES)
    const pid = r.int(300, 60000)
    if (p === 'cron') {
      emitSyslog(
        ctx,
        t,
        host,
        'cron',
        'info',
        'CRON',
        pid,
        `(root) CMD (${r.pick(['/usr/lib/sysstat/sa1 1 1', 'command -v debian-sa1 > /dev/null && debian-sa1 1 1', '/opt/noordkabel/bin/rotate-logs.sh', '/usr/bin/certbot renew --quiet', 'test -x /usr/sbin/anacron || ( cd / && run-parts --report /etc/cron.daily )'])})`,
      )
    } else if (p === 'sshd') {
      const admin = r.pick(['deploy', 'ansible', 'ops'])
      const jump = ctx.world.hostByName.get(r.pick(['JMP-01', 'JMP-02', 'LNX-MON01']))!
      if (r.chance(0.8)) {
        emitSyslog(
          ctx,
          t,
          host,
          'auth',
          'info',
          'sshd',
          pid,
          `Accepted publickey for ${admin} from ${jump.ip} port ${r.int(40000, 65000)} ssh2: ED25519 SHA256:${fakeHash(admin + host.name, 40).slice(0, 43)}`,
        )
        emitSyslog(
          ctx,
          t + 20,
          host,
          'auth',
          'info',
          'sshd',
          pid,
          `pam_unix(sshd:session): session opened for user ${admin}(uid=${1000 + ['deploy', 'ansible', 'ops'].indexOf(admin)}) by (uid=0)`,
        )
        emitSyslog(
          ctx,
          t + r.int(5000, 600_000),
          host,
          'auth',
          'info',
          'sshd',
          pid,
          `pam_unix(sshd:session): session closed for user ${admin}`,
        )
      } else if (exposed) {
        const ip = ctx.world.ip.foreignIp(r)
        const user = r.pick(['admin', 'root', 'ubuntu', 'test', 'oracle', 'pi', 'git'])
        const k = r.int(2, 6)
        for (let j = 0; j < k; j++)
          emitSyslog(
            ctx,
            t + j * r.int(1500, 4000),
            host,
            'auth',
            'info',
            'sshd',
            pid + j,
            user === 'root'
              ? `Failed password for root from ${ip} port ${r.int(30000, 65000)} ssh2`
              : `Invalid user ${user} from ${ip} port ${r.int(30000, 65000)}`,
          )
      }
    } else if (p === 'sudo') {
      const admin = r.pick(['deploy', 'ops'])
      emitSyslog(
        ctx,
        t,
        host,
        'authpriv',
        'notice',
        'sudo',
        pid,
        `   ${admin} : TTY=pts/0 ; PWD=/home/${admin} ; USER=root ; COMMAND=${r.pick(['/usr/bin/systemctl restart nginx', '/usr/bin/journalctl -u crm-api -n 200', '/usr/bin/apt-get update', '/usr/bin/tail -f /var/log/nginx/error.log', '/usr/bin/docker ps'])}`,
      )
      emitSyslog(
        ctx,
        t + 5,
        host,
        'authpriv',
        'info',
        'sudo',
        pid,
        `pam_unix(sudo:session): session opened for user root(uid=0) by ${admin}(uid=${admin === 'deploy' ? 1000 : 1002})`,
      )
    } else if (p === 'systemd') {
      emitSyslog(
        ctx,
        t,
        host,
        'daemon',
        'info',
        'systemd',
        1,
        r.pick([
          'Started Daily apt download activities.',
          'Starting Cleanup of Temporary Directories...',
          'Finished Cleanup of Temporary Directories.',
          'Started Session 4821 of User deploy.',
          'Reloading.',
          'Starting Rotate log files...',
          'Finished Rotate log files.',
        ]),
      )
    } else if (p === 'nginx' && host.name.startsWith('LNX-WEB')) {
      emitSyslog(
        ctx,
        t,
        host,
        'local7',
        r.chance(0.9) ? 'info' : 'err',
        'nginx',
        pid,
        r.chance(0.9)
          ? `${ctx.world.ip.homeIp(r)} - - "GET /${r.pick(['', 'mijn', 'api/v2/status', 'login', 'static/app.js', 'facturen'])} HTTP/2.0" ${r.weighted(
              [
                [200, 85],
                [302, 8],
                [404, 5],
                [500, 2],
              ] as const,
            )} ${r.int(200, 90000)} "${r.pick(USER_AGENTS)}"`
          : `[error] ${pid}#${pid}: *${r.int(1000, 99999)} upstream timed out (110: Connection timed out) while reading response header from upstream, client: ${ctx.world.ip.homeIp(r)}, server: www.noordkabel.example, request: "GET /api/v2/invoices HTTP/2.0", upstream: "http://10.20.7.16:8080/api/v2/invoices"`,
      )
    } else if (p === 'postfix/smtpd' && host.name === 'MX-01') {
      const ip = ctx.world.ip.foreignIp(r)
      emitSyslog(
        ctx,
        t,
        host,
        'mail',
        'info',
        'postfix/smtpd',
        pid,
        r.chance(0.7)
          ? `connect from unknown[${ip}]`
          : r.chance(0.5)
            ? `NOQUEUE: reject: RCPT from unknown[${ip}]: 554 5.7.1 Service unavailable; Client host [${ip}] blocked using zen.spamhaus.org; from=<${r.hex(6)}@${r.pick(['promo-mail.example', 'offers-today.example'])}> to=<info@noordkabel.example> proto=ESMTP helo=<mail.${r.hex(5)}.example>`
            : `disconnect from unknown[${ip}] ehlo=1 quit=1 commands=2`,
      )
    } else {
      emitSyslog(
        ctx,
        t,
        host,
        'syslog',
        'info',
        'rsyslogd',
        pid,
        r.pick([
          '[origin software="rsyslogd" swVersion="8.2312.0" x-pid="612" x-info="https://www.rsyslog.com"] rsyslogd was HUPed',
          "action 'action-0-builtin:omfile' resumed (module 'builtin:omfile')",
        ]),
      )
    }
  }
}

export const networkSource: Source = {
  name: 'network',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    // Workstations browsing: a session is one domain with DNS + firewall + EDR.
    const sessions = r.poisson(ctx.world.workstations.length * 4 * act * ctx.density)
    for (let i = 0; i < sessions; i++) {
      const ws = r.pick(ctx.world.workstations)
      const user = (ws.owner ? ctx.world.employeeById.get(ws.owner) : undefined) ?? null
      const dom = r.weighted(COMMON_DOMAINS)
      const t = ctx.hourStart + r.int(0, 3599_000)
      emitWeb(ctx, t, ws, ws.ip, user, { domain: dom, queryType: r.chance(0.12) ? 'AAAA' : 'A' })
    }
    // Home workers behind the VPN: same traffic from pool addresses.
    const vpnUsers = ctx.world.employees.filter((e) => e.usesVpn)
    const vpnSessions = r.poisson(vpnUsers.length * 0.5 * act * ctx.density)
    for (let i = 0; i < vpnSessions; i++) {
      const e = r.pick(vpnUsers)
      const dom = r.weighted(COMMON_DOMAINS)
      emitWeb(ctx, ctx.hourStart + r.int(0, 3599_000), null, r.pick(ctx.world.ip.vpnPool), e, {
        domain: dom,
      })
    }
    // VPN logons, peaks at 08:00 local; a few typos.
    const { hour } = localParts(ctx.hourStart)
    const logons = r.poisson(
      vpnUsers.length * (hour === 7 || hour === 8 ? 0.35 : 0.04 * act + 0.005) * ctx.density,
    )
    for (let i = 0; i < logons; i++) {
      const e = r.pick(vpnUsers)
      const t = ctx.hourStart + r.int(0, 3599_000)
      if (r.chance(0.06))
        emitVpn(ctx, t, { user: e, publicIp: e.homeIp, assignedIp: '', result: 'failure' })
      emitVpn(ctx, t + r.int(10_000, 40_000), {
        user: e,
        publicIp: e.homeIp,
        assignedIp: r.pick(ctx.world.ip.vpnPool),
        result: 'success',
      })
    }
    // Servers talking out: updates, telemetry, OCSP. A few NXDOMAIN typos and stale records.
    const srv = r.poisson(ctx.world.servers.length * 1.0 * opsActivity(ctx.hourStart) * ctx.density)
    for (let i = 0; i < srv; i++) {
      const h = r.pick(ctx.world.servers)
      const dom = r.weighted([
        ['ctldl.windowsupdate.com', 10],
        ['update.microsoft.com', 8],
        ['ocsp.digicert.com', 12],
        ['settings-win.data.microsoft.com', 6],
        ['time.windows.com', 4],
        ['dl.delivery.mp.microsoft.com', 4],
        ['login.microsoftonline.com', 6],
        ['archive.ubuntu.com', 3],
        ['security.ubuntu.com', 3],
      ] as const)
      emitWeb(ctx, ctx.hourStart + r.int(0, 3599_000), h, h.ip, null, { domain: dom })
    }
    const nx = r.poisson(12 * act * ctx.density + 1)
    for (let i = 0; i < nx; i++) {
      const ws = r.pick(ctx.world.workstations)
      emitWeb(ctx, ctx.hourStart + r.int(0, 3599_000), ws, ws.ip, null, {
        domain: r.pick([
          'wpad.nk.example',
          'intranet-old.nk.example',
          'srv-print02.nk.example',
          'www.nos.nl.nk.example',
          'teams.microsoft.com.nk.example',
          'isatap.nk.example',
        ]),
        resultIp: null,
      })
    }
    // Firewall denies: inbound scans on the public range and blocked outbound ports.
    const denies = r.poisson(25 * ctx.density)
    const fw = ctx.world.hostByName.get('FW-01')!
    for (let i = 0; i < denies; i++) {
      const inbound = r.chance(0.8)
      const t = ctx.hourStart + r.int(0, 3599_000)
      ctx.emit('CommonSecurityLog', t, {
        DeviceVendor: 'Palo Alto Networks',
        DeviceProduct: 'PAN-OS',
        DeviceVersion: '11.1.4',
        DeviceEventClassID: inbound ? 'deny' : 'drop',
        Activity: 'TRAFFIC',
        LogSeverity: '3',
        DeviceAction: inbound ? 'deny' : 'drop',
        SimplifiedDeviceAction: 'deny',
        ApplicationProtocol: inbound
          ? r.pick(['not-applicable', 'incomplete', 'ssh', 'rdp', 'ms-rdp'])
          : r.pick(['not-applicable', 'smtp', 'netbios-ns']),
        Protocol: 'tcp',
        SourceIP: inbound ? ctx.world.ip.foreignIp(r) : ctx.world.ip.workstationIp(r, 'HQ Utrecht'),
        SourcePort: r.int(1024, 65535),
        SourceUserName: '',
        SourceHostName: '',
        DestinationIP: inbound ? `198.51.100.${r.int(10, 30)}` : ctx.world.ip.foreignIp(r),
        DestinationPort: inbound
          ? r.weighted([
              [22, 20],
              [3389, 20],
              [445, 15],
              [23, 10],
              [8080, 8],
              [1433, 5],
              [5900, 5],
              [443, 10],
              [80, 7],
            ] as const)
          : r.pick([25, 137, 445, 3389]),
        DestinationHostName: '',
        DestinationUserName: '',
        RequestURL: '',
        RequestMethod: '',
        RequestClientApplication: '',
        RequestContext: '',
        SentBytes: 0,
        ReceivedBytes: 0,
        DeviceInboundInterface: inbound ? 'ethernet1/1' : 'ethernet1/2',
        DeviceOutboundInterface: inbound ? 'ethernet1/2' : 'ethernet1/1',
        DeviceCustomString1: inbound ? 'Inbound-Deny-All' : 'Block-Outbound-Risky',
        DeviceCustomString1Label: 'Rule',
        DeviceCustomString3: 'vsys1',
        DeviceCustomString3Label: 'VirtualLocation',
        DeviceCustomString4: inbound ? 'untrust' : 'trust-users',
        DeviceCustomString4Label: 'FromZone',
        DeviceCustomString5: inbound ? 'dmz' : 'untrust',
        DeviceCustomString5Label: 'ToZone',
        DeviceCustomString6: 'LFP-Sentinel',
        DeviceCustomString6Label: 'LogSetting',
        DeviceCustomNumber1: r.int(100000, 9999999),
        DeviceCustomNumber1Label: 'SessionID',
        DeviceCustomNumber2: 1,
        DeviceCustomNumber2Label: 'PacketsTotal',
        DeviceCustomNumber3: 0,
        DeviceCustomNumber3Label: 'SessionDuration',
        EventCount: 1,
        FlexString1: '0x0',
        FlexString1Label: 'Flags',
        AdditionalExtensions: 'PanOSSessionEndReason=policy-deny',
        Message: '',
        Computer: fw.fqdn,
        DeviceName: fw.name,
        DeviceAddress: fw.ip,
        ReceiptTime: String(t),
        StartTime: t,
        EndTime: t,
      })
    }
    for (const h of ctx.world.hosts)
      if (h.os.startsWith('Ubuntu') || h.os.startsWith('RHEL') || h.os === 'Linux')
        if (h.role !== 'firewall' && h.role !== 'proxy' && h.role !== 'vpngateway')
          linuxBackground(ctx, h)
  },
}

/** One lookup on a domain controller's DNS server, as the DNS analytic log writes it (event 257). */
export function emitDns(
  ctx: HourCtx,
  t: number,
  clientIp: string,
  name: string,
  queryType: 'A' | 'AAAA' | 'TXT' | 'MX' | 'SRV' | 'PTR',
  ok: boolean,
  answers = '',
  server: 'DC-01' | 'DC-02' = 'DC-01',
): void {
  ctx.emit('DnsEvents', t, {
    Computer: ctx.world.hostByName.get(server)!.fqdn,
    ClientIP: clientIp,
    Name: name,
    QueryType: queryType,
    IPAddresses: ok ? answers : '',
    Result: ok ? 'Success' : 'Name Error',
    ResultCode: ok ? 0 : 3,
    SubType: 'LookupQuery',
    EventId: 257,
    MaliciousIP: '',
    IndicatorThreatType: '',
    Severity: null,
    ThreatDescription: '',
    Confidence: '',
  })
}

/** The reverse-lookup name of an IPv4 address. */
export function ptrName(ip: string): string {
  return `${ip.split('.').reverse().join('.')}.in-addr.arpa`
}

const AD_SITE: Record<string, string> = {
  'HQ Utrecht': 'Utrecht',
  Groningen: 'Groningen',
  Rotterdam: 'Rotterdam',
  Thuis: 'Utrecht',
}

/**
 * The DNS that keeps an estate running, not browsing: domain members finding a
 * domain controller (SRV), the log collector resolving the devices that send to
 * it (PTR), and the mail gateway checking SPF, DKIM and DMARC of senders (TXT).
 * A separate source, so the random stream of the browsing traffic stays the same.
 */
export const dnsInfraSource: Source = {
  name: 'dns-infra',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    const ops = opsActivity(ctx.hourStart)
    const at = () => ctx.hourStart + r.int(0, 3599_000)
    // DC locator: at logon, every Group Policy refresh (90 minutes) and Kerberos renewals
    const members = [
      ...ctx.world.workstations,
      ...ctx.world.servers.filter((h) => h.os.startsWith('Windows')),
    ]
    const srv = r.poisson(
      ctx.world.workstations.length * 0.7 * act * ctx.density + 18 * ops * ctx.density,
    )
    for (let i = 0; i < srv; i++) {
      const h = r.pick(members)
      const site = AD_SITE[h.site] ?? 'Utrecht'
      const name = r.weighted([
        [`_ldap._tcp.${site}._sites.dc._msdcs.${INTERNAL_DOMAIN}`, 40],
        [`_ldap._tcp.dc._msdcs.${INTERNAL_DOMAIN}`, 20],
        [`_kerberos._tcp.${site}._sites.dc._msdcs.${INTERNAL_DOMAIN}`, 25],
        [`_kerberos._tcp.dc._msdcs.${INTERNAL_DOMAIN}`, 10],
        [`_ldap._tcp.pdc._msdcs.${INTERNAL_DOMAIN}`, 5],
      ] as const)
      emitDns(ctx, at(), h.ip, name, 'SRV', true, '', h.site === 'Groningen' ? 'DC-02' : 'DC-01')
    }
    // the collector looks up who is sending: firewall, VPN, proxy and the Linux boxes
    const log = ctx.world.hostByName.get('LNX-LOG01')
    if (log) {
      const senders = ctx.world.hosts.filter((h) =>
        ['firewall', 'vpngateway', 'proxy', 'linux', 'mailgateway'].includes(h.role),
      )
      const ptr = r.poisson(10 * ops * ctx.density + 1)
      for (let i = 0; i < ptr; i++) {
        const h = r.pick(senders)
        emitDns(ctx, at(), log.ip, ptrName(h.ip), 'PTR', true)
      }
    }
    // the mail gateway checks the sender's SPF and DMARC, and the DKIM key named in the signature
    const mx = ctx.world.hostByName.get('MX-01')
    const domains = [...ctx.world.mailDomains.values()].filter(
      (d) => d.domain !== 'noordkabel.example',
    )
    if (mx && domains.length) {
      const checks = r.poisson(30 * act * ctx.density + 2)
      for (let i = 0; i < checks; i++) emitMailAuthLookups(ctx, at(), mx.ip, r.pick(domains))
    }
  },
}

/** SPF, DMARC and DKIM lookups for one inbound message. A domain without DMARC answers Name Error. */
export function emitMailAuthLookups(
  ctx: HourCtx,
  t: number,
  mxIp: string,
  d: { domain: string; dkim: boolean; dmarc: string | null },
): void {
  emitDns(ctx, t, mxIp, d.domain, 'TXT', true)
  emitDns(ctx, t + 40, mxIp, `_dmarc.${d.domain}`, 'TXT', d.dmarc !== null)
  if (d.dkim) emitDns(ctx, t + 90, mxIp, `selector1._domainkey.${d.domain}`, 'TXT', true)
}
