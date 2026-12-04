// Windows activity: logon sessions, Kerberos on the DCs, process creation,
// service state changes, patch nights. One activity fans out to every table that
// would really see it: SecurityEvent, Event (System and Sysmon), DeviceLogonEvents,
// DeviceProcessEvents. Codes and field conventions follow the real event log.
import type { HourCtx, Source } from '../context'
import { MINUTE, localParts, officeActivity, opsActivity } from '../time'
import type { Row } from '../types'
import { NETBIOS, adminSid, eventDataXml, fakeHash, fileNameOf, hexId, userSid } from '../util'
import type { Employee, Host } from '../world'
import { PROCESS_NAMES_DC, PROCESS_NAMES_SERVER, PROCESS_NAMES_WORKSTATION } from '../names'
import type { Rng } from '../rng'

export const LOGON_TYPE_NAME: Record<number, string> = {
  2: 'Interactive',
  3: 'Network',
  4: 'Batch',
  5: 'Service',
  7: 'Unlock',
  8: 'NetworkCleartext',
  9: 'NewCredentials',
  10: 'RemoteInteractive',
  11: 'CachedInteractive',
}

export const ACTIVITY: Record<number, string> = {
  4624: '4624 - An account was successfully logged on.',
  4625: '4625 - An account failed to log on.',
  4634: '4634 - An account was logged off.',
  4647: '4647 - User initiated logoff.',
  4648: '4648 - A logon was attempted using explicit credentials.',
  4672: '4672 - Special privileges assigned to new logon.',
  4688: '4688 - A new process has been created.',
  4689: '4689 - A process has exited.',
  4698: '4698 - A scheduled task was created.',
  4720: '4720 - A user account was created.',
  4728: '4728 - A member was added to a security-enabled global group.',
  4732: '4732 - A member was added to a security-enabled local group.',
  4740: '4740 - A user account was locked out.',
  4768: '4768 - A Kerberos authentication ticket (TGT) was requested.',
  4769: '4769 - A Kerberos service ticket was requested.',
  4771: '4771 - Kerberos pre-authentication failed.',
  4776: '4776 - The computer attempted to validate the credentials for an account.',
  5140: '5140 - A network share object was accessed.',
  4663: '4663 - An attempt was made to access an object.',
  1102: '1102 - The audit log was cleared.',
}

interface ProcessSpec {
  path: string
  parent: string
  cmd: (r: Rng, user: string) => string
  signer: 'OsVendor' | 'Microsoft' | 'Unknown'
  integrity: 'Low' | 'Medium' | 'High' | 'System'
}

const PF = 'C:\\Program Files'
const SYS = 'C:\\Windows\\System32'
const OFFICE = `${PF}\\Microsoft Office\\root\\Office16`
const TEAMS = `${PF}\\WindowsApps\\MSTeams_24295.605.3225.8804_x64__8wekyb3d8bbwe`

export const PROCESS_CATALOG: Record<string, ProcessSpec> = {
  'OUTLOOK.EXE': {
    path: `${OFFICE}\\OUTLOOK.EXE`,
    parent: `${SYS}\\..\\explorer.exe`,
    cmd: () => `"${OFFICE}\\OUTLOOK.EXE" `,
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'Teams.exe': {
    path: `${TEAMS}\\ms-teams.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: () => `"${TEAMS}\\ms-teams.exe" `,
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'msedge.exe': {
    path: `${PF} (x86)\\Microsoft\\Edge\\Application\\msedge.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: (r) =>
      r.chance(0.7)
        ? `"${PF} (x86)\\Microsoft\\Edge\\Application\\msedge.exe" --type=renderer --lang=nl --js-flags=--ms-user-locale= --no-appcompat-clear --mojo-platform-channel-handle=${r.int(1000, 9000)} --field-trial-handle=${r.int(1000, 9000)}`
        : `"${PF} (x86)\\Microsoft\\Edge\\Application\\msedge.exe" --single-argument https://outlook.office.com/mail/`,
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'chrome.exe': {
    path: `${PF}\\Google\\Chrome\\Application\\chrome.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: () => `"${PF}\\Google\\Chrome\\Application\\chrome.exe" `,
    signer: 'Unknown',
    integrity: 'Medium',
  },
  'EXCEL.EXE': {
    path: `${OFFICE}\\EXCEL.EXE`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: (r) =>
      `"${OFFICE}\\EXCEL.EXE" "C:\\Users\\USER\\OneDrive - Noordkabel\\Documenten\\${r.pick(['Planning', 'Rapportage', 'Overzicht', 'Budget'])} ${r.int(2024, 2026)}.xlsx"`,
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'WINWORD.EXE': {
    path: `${OFFICE}\\WINWORD.EXE`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: (r) =>
      `"${OFFICE}\\WINWORD.EXE" /n "C:\\Users\\USER\\Downloads\\${r.pick(['Notulen', 'Offerte', 'Contract', 'Brief'])}.docx" /o ""`,
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'explorer.exe': {
    path: 'C:\\Windows\\explorer.exe',
    parent: `${SYS}\\userinit.exe`,
    cmd: () => 'C:\\Windows\\Explorer.EXE',
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'svchost.exe': {
    path: `${SYS}\\svchost.exe`,
    parent: `${SYS}\\services.exe`,
    cmd: (r) =>
      `${SYS}\\svchost.exe -k ${r.pick(['netsvcs -p -s Schedule', 'LocalServiceNetworkRestricted -p -s NlaSvc', 'NetworkService -p -s Dnscache', 'LocalSystemNetworkRestricted -p -s WdiSystemHost', 'netsvcs -p -s wuauserv', 'UnistackSvcGroup -s CDPUserSvc'])}`,
    signer: 'OsVendor',
    integrity: 'System',
  },
  'OneDrive.exe': {
    path: 'C:\\Users\\USER\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe',
    parent: 'C:\\Windows\\explorer.exe',
    cmd: () => '"C:\\Users\\USER\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe" /background',
    signer: 'Microsoft',
    integrity: 'Medium',
  },
  'SearchHost.exe': {
    path: 'C:\\Windows\\SystemApps\\MicrosoftWindows.Client.CBS_cw5n1h2txyewy\\SearchHost.exe',
    parent: `${SYS}\\sihost.exe`,
    cmd: () =>
      '"C:\\Windows\\SystemApps\\MicrosoftWindows.Client.CBS_cw5n1h2txyewy\\SearchHost.exe" -ServerName:CortanaUI.AppX8z9r6jm96hw4bsbneegw0kyxx296wr9t.mca',
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'RuntimeBroker.exe': {
    path: `${SYS}\\RuntimeBroker.exe`,
    parent: `${SYS}\\svchost.exe`,
    cmd: () => `${SYS}\\RuntimeBroker.exe -Embedding`,
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'conhost.exe': {
    path: `${SYS}\\conhost.exe`,
    parent: `${SYS}\\cmd.exe`,
    cmd: () => '\\??\\C:\\Windows\\system32\\conhost.exe 0xffffffff -ForceV1',
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'cmd.exe': {
    path: `${SYS}\\cmd.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: (r) =>
      r.chance(0.5)
        ? '"C:\\Windows\\system32\\cmd.exe" '
        : `C:\\Windows\\system32\\cmd.exe /c ${r.pick(['ipconfig /all', 'ping 10.20.1.10', 'gpupdate /force', 'whoami', 'net use'])}`,
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'powershell.exe': {
    path: `${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe`,
    parent: `${SYS}\\svchost.exe`,
    cmd: (r) =>
      r.pick([
        `${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\\ProgramData\\Intune\\Scripts\\inventory.ps1`,
        `${SYS}\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -Command "Get-Service | Where-Object Status -eq Stopped"`,
        `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -ExecutionPolicy AllSigned -NoProfile -NonInteractive -Command "& {$OutputEncoding = [Console]::OutputEncoding =[System.Text.Encoding]::UTF8; Get-ComputerInfo | ConvertTo-Json}"`,
      ]),
    signer: 'OsVendor',
    integrity: 'High',
  },
  'MsMpEng.exe': {
    path: 'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe',
    parent: `${SYS}\\services.exe`,
    cmd: () =>
      '"C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe"',
    signer: 'Microsoft',
    integrity: 'System',
  },
  'Acrobat.exe': {
    path: `${PF}\\Adobe\\Acrobat DC\\Acrobat\\Acrobat.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: (r) =>
      `"${PF}\\Adobe\\Acrobat DC\\Acrobat\\Acrobat.exe" "C:\\Users\\USER\\Downloads\\${r.pick(['factuur', 'contract', 'handleiding'])}-${r.int(100, 9999)}.pdf"`,
    signer: 'Unknown',
    integrity: 'Medium',
  },
  'notepad.exe': {
    path: `${SYS}\\notepad.exe`,
    parent: 'C:\\Windows\\explorer.exe',
    cmd: () => '"C:\\Windows\\system32\\notepad.exe" ',
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'w3wp.exe': {
    path: 'C:\\Windows\\SysWOW64\\inetsrv\\w3wp.exe',
    parent: `${SYS}\\inetsrv\\svchost.exe`,
    cmd: (r) =>
      `c:\\windows\\system32\\inetsrv\\w3wp.exe -ap "${r.pick(['KlantPortaal', 'IntranetPool', 'DefaultAppPool', 'ApiPool'])}" -v "v4.0" -l "webengine4.dll" -a \\\\.\\pipe\\iisipm${r.hex(8)} -h "C:\\inetpub\\temp\\apppools\\config.xml" -w "" -m 0`,
    signer: 'OsVendor',
    integrity: 'High',
  },
  'sqlservr.exe': {
    path: `${PF}\\Microsoft SQL Server\\MSSQL16.MSSQLSERVER\\MSSQL\\Binn\\sqlservr.exe`,
    parent: `${SYS}\\services.exe`,
    cmd: () =>
      `"${PF}\\Microsoft SQL Server\\MSSQL16.MSSQLSERVER\\MSSQL\\Binn\\sqlservr.exe" -sMSSQLSERVER`,
    signer: 'Microsoft',
    integrity: 'System',
  },
  'wmiprvse.exe': {
    path: 'C:\\Windows\\System32\\wbem\\WmiPrvSE.exe',
    parent: `${SYS}\\svchost.exe`,
    cmd: () => 'C:\\Windows\\system32\\wbem\\wmiprvse.exe -secured -Embedding',
    signer: 'OsVendor',
    integrity: 'System',
  },
  'MonitoringHost.exe': {
    path: `${PF}\\Microsoft Monitoring Agent\\Agent\\MonitoringHost.exe`,
    parent: `${PF}\\Microsoft Monitoring Agent\\Agent\\HealthService.exe`,
    cmd: () => `"${PF}\\Microsoft Monitoring Agent\\Agent\\MonitoringHost.exe" -Embedding`,
    signer: 'Microsoft',
    integrity: 'System',
  },
  'TiWorker.exe': {
    path: 'C:\\Windows\\WinSxS\\amd64_microsoft-windows-servicingstack_31bf3856ad364e35_10.0.20348.2655_none_2a2f5b8fa6fb2f90\\TiWorker.exe',
    parent: `${SYS}\\svchost.exe`,
    cmd: () =>
      'C:\\Windows\\winsxs\\amd64_microsoft-windows-servicingstack_31bf3856ad364e35_10.0.20348.2655_none_2a2f5b8fa6fb2f90\\TiWorker.exe -Embedding',
    signer: 'OsVendor',
    integrity: 'System',
  },
  'backup-agent.exe': {
    path: `${PF}\\Veeam\\Backup and Replication\\Backup\\VeeamAgent.exe`,
    parent: `${PF}\\Veeam\\Backup and Replication\\Backup\\VeeamDeploymentSvc.exe`,
    cmd: (r) =>
      `"${PF}\\Veeam\\Backup and Replication\\Backup\\VeeamAgent.exe" ${r.int(10000, 65000)} 127.0.0.1`,
    signer: 'Unknown',
    integrity: 'System',
  },
  'java.exe': {
    path: `${PF}\\Java\\jdk-17\\bin\\java.exe`,
    parent: `${SYS}\\services.exe`,
    cmd: () =>
      `"${PF}\\Java\\jdk-17\\bin\\java.exe" -Xms2g -Xmx4g -jar C:\\Apps\\billing-connector\\connector.jar`,
    signer: 'Unknown',
    integrity: 'System',
  },
  'node.exe': {
    path: `${PF}\\nodejs\\node.exe`,
    parent: `${PF}\\nodejs\\nssm.exe`,
    cmd: () => `"${PF}\\nodejs\\node.exe" C:\\Apps\\portal-gateway\\server.js`,
    signer: 'Unknown',
    integrity: 'System',
  },
  'python.exe': {
    path: 'C:\\Python312\\python.exe',
    parent: `${SYS}\\svchost.exe`,
    cmd: () => 'C:\\Python312\\python.exe C:\\Apps\\reports\\nightly.py --date today',
    signer: 'Unknown',
    integrity: 'High',
  },
  'taskhostw.exe': {
    path: `${SYS}\\taskhostw.exe`,
    parent: `${SYS}\\svchost.exe`,
    cmd: () => 'taskhostw.exe {222A245B-E637-4AE9-A93F-A59CA119A75E}',
    signer: 'OsVendor',
    integrity: 'Medium',
  },
  'dllhost.exe': {
    path: `${SYS}\\dllhost.exe`,
    parent: `${SYS}\\svchost.exe`,
    cmd: () => `${SYS}\\DllHost.exe /Processid:{3EB3C877-1F16-487C-9050-104DBCD66683}`,
    signer: 'OsVendor',
    integrity: 'Medium',
  },
}

function processSpec(name: string): ProcessSpec {
  return (
    PROCESS_CATALOG[name] ?? {
      path: `${SYS}\\${name}`,
      parent: `${SYS}\\svchost.exe`,
      cmd: () => `${SYS}\\${name}`,
      signer: 'OsVendor',
      integrity: 'Medium',
    }
  )
}

interface Session {
  host: Host
  user: Employee
  account: string
  sid: string
  logonId: string
  domain: string
}

const PRIVS =
  'SeSecurityPrivilege\n\t\t\tSeBackupPrivilege\n\t\t\tSeRestorePrivilege\n\t\t\tSeTakeOwnershipPrivilege\n\t\t\tSeDebugPrivilege\n\t\t\tSeSystemEnvironmentPrivilege\n\t\t\tSeLoadDriverPrivilege\n\t\t\tSeImpersonatePrivilege\n\t\t\tSeDelegateSessionUserImpersonatePrivilege'

function base(host: Host, eventId: number, success = true): Row {
  return {
    Computer: host.fqdn,
    EventID: eventId,
    EventSourceName: 'Microsoft-Windows-Security-Auditing',
    Channel: 'Security',
    Level: success ? '8' : '16',
    Activity: ACTIVITY[eventId],
    SourceComputerId: host.deviceId.slice(0, 36),
  }
}

/** Emit 4624 and the EDR mirror. */
export function emitLogon(
  ctx: HourCtx,
  t: number,
  s: Session,
  logonType: number,
  from: { ip: string; port: number; workstation: string },
  pkg: 'Kerberos' | 'NTLM' | 'Negotiate' = 'Kerberos',
): void {
  const subjectMachine = logonType === 2 || logonType === 7 || logonType === 11
  ctx.emit('SecurityEvent', t, {
    ...base(s.host, 4624),
    Account: `${s.domain}\\${s.account}`,
    AccountType: s.account.endsWith('$') ? 'Machine' : 'User',
    LogonType: logonType,
    LogonTypeName: `${logonType} - ${LOGON_TYPE_NAME[logonType]}`,
    IpAddress: from.ip,
    IpPort: String(from.port),
    WorkstationName: from.workstation,
    SubjectUserName: subjectMachine ? `${s.host.name}$` : '-',
    SubjectDomainName: subjectMachine ? NETBIOS : '-',
    SubjectLogonId: subjectMachine ? '0x3e7' : '0x0',
    TargetUserName: s.account,
    TargetDomainName: s.domain,
    TargetLogonId: s.logonId,
    TargetUserSid: s.sid,
    AuthenticationPackageName: pkg,
    LogonProcessName:
      logonType === 5
        ? 'Advapi  '
        : pkg === 'NTLM'
          ? 'NtLmSsp '
          : subjectMachine
            ? 'User32 '
            : 'Kerberos',
    Status: '',
    SubStatus: '',
    FailureReason: '',
    PrivilegeList: '',
  })
  if (s.host.edrAgent && !s.account.endsWith('$')) {
    ctx.emit('DeviceLogonEvents', t, {
      Timestamp: t,
      DeviceId: s.host.deviceId,
      DeviceName: s.host.fqdn,
      ActionType: 'LogonSuccess',
      LogonType: LOGON_TYPE_NAME[logonType],
      AccountDomain: s.domain.toLowerCase(),
      AccountName: s.account,
      AccountSid: s.sid,
      Protocol: pkg === 'NTLM' ? 'NTLM' : 'Kerberos',
      FailureReason: '',
      IsLocalAdmin: s.account.startsWith('adm-'),
      LogonId: String(parseInt(s.logonId, 16)),
      RemoteDeviceName: from.workstation === '-' ? '' : from.workstation,
      RemoteIP: from.ip === '-' ? '' : from.ip,
      RemoteIPType: from.ip.startsWith('10.')
        ? 'Private'
        : from.ip === '127.0.0.1'
          ? 'Loopback'
          : from.ip === '-'
            ? ''
            : 'Public',
      RemotePort: from.port,
      InitiatingProcessAccountName: 'system',
      InitiatingProcessFileName: logonType === 10 ? 'svchost.exe' : 'lsass.exe',
      InitiatingProcessCommandLine:
        logonType === 10 ? 'svchost.exe -k NetworkService -p -s TermService' : 'lsass.exe',
      InitiatingProcessId: logonType === 10 ? 1540 : 812,
      ReportId: ctx.rng.int(1000, 99999999),
      AdditionalFields: {},
    })
  }
}

export function emitLogonFailure(
  ctx: HourCtx,
  t: number,
  host: Host,
  account: string,
  domain: string,
  from: { ip: string; port: number; workstation: string },
  subStatus: '0xc000006a' | '0xc0000064' | '0xc0000234' | '0xc0000071' | '0xc0000072',
  logonType = 3,
): void {
  const reason = {
    '0xc000006a': '%%2313',
    '0xc0000064': '%%2313',
    '0xc0000234': '%%2307',
    '0xc0000071': '%%2309',
    '0xc0000072': '%%2310',
  }[subStatus]
  ctx.emit('SecurityEvent', t, {
    ...base(host, 4625, false),
    Account: `${domain}\\${account}`,
    AccountType: 'User',
    LogonType: logonType,
    LogonTypeName: `${logonType} - ${LOGON_TYPE_NAME[logonType]}`,
    IpAddress: from.ip,
    IpPort: String(from.port),
    WorkstationName: from.workstation,
    SubjectUserName: '-',
    SubjectDomainName: '-',
    SubjectLogonId: '0x0',
    TargetUserName: account,
    TargetDomainName: domain,
    TargetUserSid: 'S-1-0-0',
    AuthenticationPackageName: logonType === 3 ? 'NTLM' : 'Negotiate',
    LogonProcessName: logonType === 3 ? 'NtLmSsp ' : 'User32 ',
    Status: subStatus === '0xc0000234' ? '0xc0000234' : '0xc000006d',
    SubStatus: subStatus,
    FailureReason: reason,
  })
  if (host.edrAgent) {
    ctx.emit('DeviceLogonEvents', t, {
      Timestamp: t,
      DeviceId: host.deviceId,
      DeviceName: host.fqdn,
      ActionType: 'LogonFailed',
      LogonType: LOGON_TYPE_NAME[logonType],
      AccountDomain: domain.toLowerCase(),
      AccountName: account,
      AccountSid: '',
      Protocol: logonType === 3 ? 'NTLM' : 'Negotiate',
      FailureReason: {
        '0xc000006a': 'InvalidUserNameOrPassword',
        '0xc0000064': 'NoSuchUser',
        '0xc0000234': 'AccountLockedOut',
        '0xc0000071': 'PasswordExpired',
        '0xc0000072': 'AccountDisabled',
      }[subStatus],
      IsLocalAdmin: false,
      LogonId: '',
      RemoteDeviceName: from.workstation === '-' ? '' : from.workstation,
      RemoteIP: from.ip === '-' ? '' : from.ip,
      RemoteIPType: from.ip.startsWith('10.') ? 'Private' : 'Public',
      RemotePort: from.port,
      InitiatingProcessAccountName: 'system',
      InitiatingProcessFileName: 'lsass.exe',
      InitiatingProcessCommandLine: 'lsass.exe',
      InitiatingProcessId: 812,
      ReportId: ctx.rng.int(1000, 99999999),
      AdditionalFields: {},
    })
  }
}

export function emitLogoff(
  ctx: HourCtx,
  t: number,
  s: Session,
  logonType: number,
  userInitiated = false,
): void {
  ctx.emit('SecurityEvent', t, {
    ...base(s.host, userInitiated ? 4647 : 4634),
    Account: `${s.domain}\\${s.account}`,
    AccountType: s.account.endsWith('$') ? 'Machine' : 'User',
    LogonType: userInitiated ? null : logonType,
    LogonTypeName: userInitiated ? '' : `${logonType} - ${LOGON_TYPE_NAME[logonType]}`,
    TargetUserName: s.account,
    TargetDomainName: s.domain,
    TargetLogonId: s.logonId,
    TargetUserSid: s.sid,
  })
}

export function emitSpecialPrivileges(ctx: HourCtx, t: number, s: Session): void {
  ctx.emit('SecurityEvent', t, {
    ...base(s.host, 4672),
    Account: `${s.domain}\\${s.account}`,
    AccountType: 'User',
    SubjectUserName: s.account,
    SubjectDomainName: s.domain,
    SubjectLogonId: s.logonId,
    PrivilegeList: PRIVS,
  })
}

/** 4688 plus EDR and Sysmon mirrors. `user` is the account name in the subject. */
export function emitProcess(
  ctx: HourCtx,
  t: number,
  host: Host,
  subject: {
    account: string
    domain: string
    logonId: string
    sid: string
    upn?: string
    objectId?: string
  },
  name: string,
  override: Partial<{
    path: string
    parent: string
    cmd: string
    integrity: string
    signer: string
  }> = {},
): { pid: number; path: string; cmd: string } {
  const spec = processSpec(name)
  const path = (override.path ?? spec.path).replace('USER', subject.account)
  const parent = override.parent ?? spec.parent
  const cmd = (override.cmd ?? spec.cmd(ctx.rng, subject.account)).replace(/USER/g, subject.account)
  const pid = ctx.rng.int(1200, 32000) & ~3
  const ppid = ctx.rng.int(600, 12000) & ~3
  const integrity = override.integrity ?? spec.integrity
  const signer = override.signer ?? spec.signer
  if (host.securityLog) {
    ctx.emit('SecurityEvent', t, {
      ...base(host, 4688),
      Account: `${subject.domain}\\${subject.account}`,
      AccountType:
        subject.account.endsWith('$') || subject.account === 'SYSTEM' ? 'Machine' : 'User',
      SubjectUserName: subject.account,
      SubjectDomainName: subject.domain,
      SubjectLogonId: subject.logonId,
      Process: fileNameOf(path),
      NewProcessName: path,
      NewProcessId: hexId(pid),
      ProcessId: hexId(ppid),
      ParentProcessName: parent,
      CommandLine: cmd,
      TargetUserName: '-',
      TargetDomainName: '-',
      TargetLogonId: '0x0',
    })
  }
  if (host.edrAgent) {
    const sha1 = fakeHash(path, 40)
    ctx.emit('DeviceProcessEvents', t, {
      Timestamp: t,
      DeviceId: host.deviceId,
      DeviceName: host.fqdn,
      ActionType: 'ProcessCreated',
      FileName: fileNameOf(path),
      FolderPath: path,
      SHA1: sha1,
      SHA256: fakeHash(path, 64),
      MD5: fakeHash(path, 32),
      ProcessId: pid,
      ProcessCommandLine: cmd,
      ProcessIntegrityLevel: integrity,
      ProcessTokenElevation:
        integrity === 'High' || integrity === 'System'
          ? 'TokenElevationTypeFull'
          : subject.account.startsWith('adm-')
            ? 'TokenElevationTypeLimited'
            : 'TokenElevationTypeDefault',
      ProcessCreationTime: t,
      AccountDomain: subject.domain.toLowerCase(),
      AccountName: subject.account,
      AccountSid: subject.sid,
      AccountUpn: subject.upn ?? '',
      AccountObjectId: subject.objectId ?? '',
      LogonId: String(parseInt(subject.logonId, 16) || 999),
      InitiatingProcessAccountDomain: subject.domain.toLowerCase(),
      InitiatingProcessAccountName: subject.account,
      InitiatingProcessAccountSid: subject.sid,
      InitiatingProcessAccountUpn: subject.upn ?? '',
      InitiatingProcessAccountObjectId: subject.objectId ?? '',
      InitiatingProcessLogonId: String(parseInt(subject.logonId, 16) || 999),
      InitiatingProcessIntegrityLevel: integrity,
      InitiatingProcessTokenElevation: 'TokenElevationTypeDefault',
      InitiatingProcessSHA1: fakeHash(parent, 40),
      InitiatingProcessSHA256: fakeHash(parent, 64),
      InitiatingProcessMD5: fakeHash(parent, 32),
      InitiatingProcessFileName: fileNameOf(parent),
      InitiatingProcessFileSize:
        100000 + (parseInt(fakeHash(parent, 32).slice(0, 5), 16) % 4000000),
      InitiatingProcessId: ppid,
      InitiatingProcessCommandLine:
        fileNameOf(parent) === 'explorer.exe' ? 'C:\\Windows\\Explorer.EXE' : parent,
      InitiatingProcessCreationTime: t - ctx.rng.int(60_000, 6 * 3600_000),
      InitiatingProcessFolderPath: parent,
      InitiatingProcessParentId: ctx.rng.int(400, 900),
      InitiatingProcessParentFileName:
        fileNameOf(parent) === 'explorer.exe' ? 'userinit.exe' : 'services.exe',
      InitiatingProcessParentCreationTime: t - 2 * 86400_000,
      InitiatingProcessSignerType: signer,
      InitiatingProcessSignatureStatus: 'Valid',
      ReportId: ctx.rng.int(1000, 99999999),
      AppGuardContainerId: '',
      AdditionalFields: {},
    })
  }
  if (host.sysmon) {
    ctx.emit('Event', t, {
      Computer: host.fqdn,
      Source: 'Microsoft-Windows-Sysmon',
      EventLog: 'Microsoft-Windows-Sysmon/Operational',
      EventID: 1,
      EventLevel: 4,
      EventLevelName: 'Information',
      EventCategory: 1,
      UserName: 'NT AUTHORITY\\SYSTEM',
      RenderedDescription: `Process Create:\r\nRuleName: -\r\nUtcTime: ${new Date(t).toISOString().replace('T', ' ').slice(0, 23)}\r\nProcessGuid: {${ctx.rng.uuid()}}\r\nProcessId: ${pid}\r\nImage: ${path}\r\nCommandLine: ${cmd}\r\nCurrentDirectory: C:\\Windows\\system32\\\r\nUser: ${subject.domain}\\${subject.account}\r\nIntegrityLevel: ${integrity}\r\nHashes: SHA256=${fakeHash(path, 64).toUpperCase()}\r\nParentProcessId: ${ppid}\r\nParentImage: ${parent}\r\nParentCommandLine: ${parent}`,
      ParameterXml: '',
      EventData: eventDataXml({
        RuleName: '-',
        UtcTime: new Date(t).toISOString().replace('T', ' ').slice(0, 23),
        ProcessGuid: `{${ctx.rng.uuid()}}`,
        ProcessId: pid,
        Image: path,
        FileVersion: '-',
        Description: '-',
        Product: '-',
        Company: '-',
        OriginalFileName: fileNameOf(path),
        CommandLine: cmd,
        CurrentDirectory: 'C:\\Windows\\system32\\',
        User: `${subject.domain}\\${subject.account}`,
        LogonGuid: `{${ctx.rng.uuid()}}`,
        LogonId: subject.logonId,
        TerminalSessionId: 0,
        IntegrityLevel: integrity,
        Hashes: `SHA256=${fakeHash(path, 64).toUpperCase()}`,
        ParentProcessGuid: `{${ctx.rng.uuid()}}`,
        ParentProcessId: ppid,
        ParentImage: parent,
        ParentCommandLine: parent,
        ParentUser: `${subject.domain}\\${subject.account}`,
      }),
    })
  }
  return { pid, path, cmd }
}

/** System log entries. */
export function emitSystemEvent(
  ctx: HourCtx,
  t: number,
  host: Host,
  source: string,
  eventId: number,
  level: 'Information' | 'Warning' | 'Error',
  description: string,
  data: Record<string, string | number> = {},
  user = '',
): void {
  ctx.emit('Event', t, {
    Computer: host.fqdn,
    Source: source,
    EventLog: 'System',
    EventID: eventId,
    EventLevel: level === 'Information' ? 4 : level === 'Warning' ? 3 : 2,
    EventLevelName: level,
    EventCategory: 0,
    UserName: user,
    RenderedDescription: description,
    ParameterXml: Object.values(data).length
      ? `<Param>${Object.values(data).map(String).join('</Param><Param>')}</Param>`
      : '',
    EventData: eventDataXml(data),
  })
}

const SERVICES_7036: readonly [string, number][] = [
  ['Windows Modules Installer', 20],
  ['Software Protection', 12],
  ['Windows Update', 8],
  ['Microsoft Edge Update Service (edgeupdate)', 10],
  ['Windows Error Reporting Service', 5],
  ['Background Intelligent Transfer Service', 10],
  ['Update Orchestrator Service', 6],
  ['Microsoft Account Sign-in Assistant', 4],
  ['Windows Installer', 4],
  ['Device Setup Manager', 3],
  ['Print Spooler', 2],
  ['Windows Push Notifications System Service', 3],
  ['WMI Performance Adapter', 6],
  ['Microsoft Defender Antivirus Network Inspection Service', 2],
  ['Diagnostic Policy Service', 2],
  ['Microsoft Office Click-to-Run Service', 3],
]

function dcOf(ctx: HourCtx, site: string): Host {
  return ctx.world.hostByName.get(site === 'Groningen' ? 'DC-02' : 'DC-01')!
}

export function emitKerberos(
  ctx: HourCtx,
  t: number,
  dc: Host,
  user: Employee,
  account: string,
  sid: string,
  ip: string,
  services: string[],
): void {
  ctx.emit('SecurityEvent', t, {
    ...base(dc, 4768),
    Account: `${NETBIOS}\\${account}`,
    AccountType: account.endsWith('$') ? 'Machine' : 'User',
    TargetUserName: account,
    TargetDomainName: 'NK.EXAMPLE',
    TargetUserSid: sid,
    IpAddress: `::ffff:${ip}`,
    IpPort: String(ctx.rng.int(49152, 65535)),
    Status: '0x0',
    ServiceName: 'krbtgt',
    EventData: eventDataXml({
      TicketOptions: '0x40810010',
      TicketEncryptionType: '0x12',
      PreAuthType: 2,
    }),
  })
  for (const svc of services) {
    ctx.emit('SecurityEvent', t + ctx.rng.int(20, 900), {
      ...base(dc, 4769),
      Account: `${NETBIOS}\\${account}`,
      AccountType: account.endsWith('$') ? 'Machine' : 'User',
      TargetUserName: `${account}@NK.EXAMPLE`,
      TargetDomainName: 'NK.EXAMPLE',
      IpAddress: `::ffff:${ip}`,
      IpPort: String(ctx.rng.int(49152, 65535)),
      Status: '0x0',
      ServiceName: svc,
      EventData: eventDataXml({
        TicketOptions: '0x40810000',
        TicketEncryptionType: '0x12',
        TransmittedServices: '-',
      }),
    })
  }
  void user
}

function newSession(ctx: HourCtx, host: Host, user: Employee, admin = false): Session {
  const account = admin ? user.adminAccount! : user.samAccountName
  return {
    host,
    user,
    account,
    sid: admin ? adminSid(ctx.world, user) : userSid(ctx.world, user),
    logonId: hexId(ctx.rng.int(0x100000, 0x3fffffff)),
    domain: NETBIOS,
  }
}

function workstationSession(ctx: HourCtx, t: number, ws: Host): void {
  const user = ctx.world.employeeById.get(ws.owner!)!
  const s = newSession(ctx, ws, user)
  const dc = dcOf(ctx, ws.site)
  const unlock = ctx.rng.chance(0.55)
  emitLogon(
    ctx,
    t,
    s,
    unlock ? 7 : 2,
    { ip: '127.0.0.1', port: 0, workstation: ws.name },
    'Negotiate',
  )
  // The DC sees the TGT and a handful of service tickets.
  if (!unlock || ctx.rng.chance(0.3)) {
    const fs = ctx.rng.pick(['FS-01', 'FS-02', 'FS-03', 'FS-04', 'FS-05', 'FS-06'])
    emitKerberos(ctx, t + ctx.rng.int(200, 2000), dc, user, user.samAccountName, s.sid, ws.ip, [
      `${ws.name}$`,
      `cifs/${fs}.${ctx.world.hostByName.get(fs)!.fqdn.split('.').slice(1).join('.')}`,
      'ldap/DC-01.nk.example',
    ])
    // The file server sees a network logon.
    const fsHost = ctx.world.hostByName.get(fs)!
    const fsSession = { ...s, host: fsHost, logonId: hexId(ctx.rng.int(0x100000, 0x3fffffff)) }
    const t2 = t + ctx.rng.int(2000, 8000)
    emitLogon(ctx, t2, fsSession, 3, {
      ip: ws.ip,
      port: ctx.rng.int(49152, 65535),
      workstation: ws.name,
    })
    if (ctx.rng.chance(0.6)) {
      ctx.emit('SecurityEvent', t2 + ctx.rng.int(50, 400), {
        ...base(fsHost, 5140),
        Account: `${NETBIOS}\\${user.samAccountName}`,
        AccountType: 'User',
        SubjectUserName: user.samAccountName,
        SubjectDomainName: NETBIOS,
        SubjectLogonId: fsSession.logonId,
        IpAddress: ws.ip,
        IpPort: String(ctx.rng.int(49152, 65535)),
        EventData: eventDataXml({
          ShareName: `\\\\*\\${ctx.rng.pick(['Afdelingen', 'Projecten', 'Home', 'IPC$'])}`,
          ShareLocalPath: '\\??\\D:\\Shares',
          AccessMask: '0x1',
          AccessList: '%%4416',
        }),
      })
    }
    emitLogoff(ctx, t2 + ctx.rng.int(5_000, 20 * MINUTE), fsSession, 3)
  }
  // A few processes started in the session.
  const n = ctx.rng.int(1, 5)
  for (let i = 0; i < n; i++) {
    const name = ctx.rng.weighted(PROCESS_NAMES_WORKSTATION)
    emitProcess(
      ctx,
      t + ctx.rng.int(1000, 40 * MINUTE),
      ws,
      {
        account: user.samAccountName,
        domain: NETBIOS,
        logonId: s.logonId,
        sid: s.sid,
        upn: user.upn,
        objectId: user.objectId,
      },
      name,
    )
  }
  if (ctx.rng.chance(0.35))
    emitLogoff(
      ctx,
      t + ctx.rng.int(15 * MINUTE, 55 * MINUTE),
      s,
      unlock ? 7 : 2,
      !unlock && ctx.rng.chance(0.5),
    )
}

function adminSession(ctx: HourCtx, t: number, admin: Employee): void {
  const jump = ctx.world.hostByName.get(ctx.rng.pick(['JMP-01', 'JMP-02']))!
  const ws = ctx.world.hostByName.get(admin.deviceName)
  const fromIp =
    ws?.ip ??
    (admin.usesVpn
      ? ctx.rng.pick(ctx.world.ip.vpnPool)
      : ctx.world.ip.workstationIp(ctx.rng, admin.site))
  const s = newSession(ctx, jump, admin, true)
  // RDP to the jump host: a network logon for NLA first, then the interactive one.
  const nla = { ...s, logonId: hexId(ctx.rng.int(0x100000, 0x3fffffff)) }
  emitLogon(
    ctx,
    t,
    nla,
    3,
    { ip: fromIp, port: ctx.rng.int(49152, 65535), workstation: admin.deviceName },
    'Kerberos',
  )
  emitLogoff(ctx, t + 300, nla, 3)
  emitLogon(
    ctx,
    t + 1200,
    s,
    10,
    { ip: fromIp, port: 0, workstation: admin.deviceName },
    'Negotiate',
  )
  emitSpecialPrivileges(ctx, t + 1210, s)
  const target = ctx.rng.pick(
    ctx.world.servers.filter((h) => h.securityLog && h.role !== 'dc' && h.role !== 'jumphost'),
  )
  const ts = { ...s, host: target, logonId: hexId(ctx.rng.int(0x100000, 0x3fffffff)) }
  // At night or in the weekend the on-call admin only comes in for a ticket:
  // monitoring raised a fault, the servicedesk logged it, then the RDP follows.
  const { hour, weekday } = localParts(t)
  if (hour >= 22 || hour < 6 || weekday === 0 || weekday === 6) {
    const fault = ctx.rng.pick([
      'schijf bijna vol',
      'service reageert niet',
      'hoge CPU',
      'back-upjob blijft hangen',
    ])
    ctx.emit('ServiceDesk_CL', t - ctx.rng.int(8, 25) * MINUTE, {
      TicketId: `INC-26-${ctx.rng.int(4000, 4999)}`,
      Channel: 'internal',
      CallerMsisdn: '',
      Summary: `Storing: ${fault} op ${target.name}, wachtdienst ingeschakeld`,
      AgentId: admin.id,
      Outcome: 'Open',
      Transcript: `Melding van monitoring. Wachtdienst ${admin.displayName} kijkt via de jump host.`,
    })
  }
  const t2 = t + ctx.rng.int(30_000, 5 * MINUTE)
  const rdp = ctx.rng.chance(0.4)
  emitLogon(ctx, t2, ts, rdp ? 10 : 3, {
    ip: jump.ip,
    port: rdp ? 0 : ctx.rng.int(49152, 65535),
    workstation: jump.name,
  })
  emitSpecialPrivileges(ctx, t2 + 10, ts)
  const cmds = ctx.rng.int(1, 4)
  for (let i = 0; i < cmds; i++) {
    const name = ctx.rng.weighted([
      ['powershell.exe', 4],
      ['cmd.exe', 3],
      ['conhost.exe', 3],
      ['mmc.exe', 2],
      ['notepad.exe', 1],
      ['taskmgr.exe', 1],
    ] as const)
    emitProcess(
      ctx,
      t2 + ctx.rng.int(2000, 20 * MINUTE),
      rdp ? target : jump,
      {
        account: s.account,
        domain: NETBIOS,
        logonId: rdp ? ts.logonId : s.logonId,
        sid: s.sid,
        upn: admin.upn,
        objectId: admin.objectId,
      },
      name,
      name === 'mmc.exe'
        ? {
            path: `${SYS}\\mmc.exe`,
            cmd: `"C:\\Windows\\system32\\mmc.exe" "C:\\Windows\\system32\\services.msc"`,
            parent: 'C:\\Windows\\explorer.exe',
          }
        : name === 'taskmgr.exe'
          ? {
              path: `${SYS}\\Taskmgr.exe`,
              cmd: '"C:\\Windows\\system32\\taskmgr.exe" /4',
              parent: 'C:\\Windows\\explorer.exe',
            }
          : {},
    )
  }
  emitLogoff(ctx, t2 + ctx.rng.int(5 * MINUTE, 45 * MINUTE), ts, rdp ? 10 : 3)
  emitLogoff(ctx, t + ctx.rng.int(20 * MINUTE, 58 * MINUTE), s, 10, true)
}

function serverBackground(ctx: HourCtx, host: Host): void {
  const r = ctx.rng
  const hour = ctx.hourStart
  const svcAccounts = ctx.world.serviceAccounts
  // Service logons (type 5) and SYSTEM activity.
  const n = r.poisson(3 * ctx.density)
  for (let i = 0; i < n; i++) {
    const t = hour + r.int(0, 3599_000)
    const svc = r.pick(svcAccounts)
    const s: Session = {
      host,
      user: ctx.world.employees[0],
      account: svc,
      sid: `${userSid(ctx.world, ctx.world.employees[0]).split('-').slice(0, 7).join('-')}-${2000 + svcAccounts.indexOf(svc)}`,
      logonId: hexId(r.int(0x100000, 0x3fffffff)),
      domain: NETBIOS,
    }
    emitLogon(ctx, t, s, 5, { ip: '-', port: 0, workstation: '-' }, 'Negotiate')
    if (r.chance(0.5)) emitSpecialPrivileges(ctx, t + 5, s)
    emitLogoff(ctx, t + r.int(1000, 30 * MINUTE), s, 5)
  }
  // Scheduled and service processes under SYSTEM.
  const p = r.poisson((host.role === 'dc' ? 4 : 6) * opsActivity(hour) * ctx.density)
  for (let i = 0; i < p; i++) {
    const name = r.weighted(host.role === 'dc' ? PROCESS_NAMES_DC : serverProcesses(host.role))
    emitProcess(
      ctx,
      hour + r.int(0, 3599_000),
      host,
      { account: 'SYSTEM', domain: 'NT AUTHORITY', logonId: '0x3e7', sid: 'S-1-5-18' },
      name,
    )
  }
  // Machine account logons from workstations and other servers (type 3) on DCs and file servers.
  if (host.role === 'dc' || host.role === 'fileserver') {
    const m = r.poisson((host.role === 'dc' ? 15 : 4) * opsActivity(hour) * ctx.density)
    for (let i = 0; i < m; i++) {
      const src = r.pick(ctx.world.hosts)
      const s: Session = {
        host,
        user: ctx.world.employees[0],
        account: `${src.name}$`,
        sid: `${userSid(ctx.world, ctx.world.employees[0]).split('-').slice(0, 7).join('-')}-${3000 + ctx.world.hosts.indexOf(src)}`,
        logonId: hexId(r.int(0x100000, 0x3fffffff)),
        domain: NETBIOS,
      }
      const t = hour + r.int(0, 3599_000)
      emitLogon(ctx, t, s, 3, { ip: src.ip, port: r.int(49152, 65535), workstation: src.name })
      emitLogoff(ctx, t + r.int(200, 60_000), s, 3)
    }
  }
  // Service state changes in the System log.
  const sc = r.poisson(1.2 * ctx.density)
  for (let i = 0; i < sc; i++) {
    const svc = r.weighted(SERVICES_7036)
    const state = r.chance(0.5) ? 'running' : 'stopped'
    emitSystemEvent(
      ctx,
      hour + r.int(0, 3599_000),
      host,
      'Service Control Manager',
      7036,
      'Information',
      `The ${svc} service entered the ${state} state.`,
      { param1: svc, param2: state },
    )
  }
}

function dcBackground(ctx: HourCtx, dc: Host): void {
  const r = ctx.rng
  // NTLM validations (legacy apps, printers) and the occasional pre-auth failure.
  const n = r.poisson(8 * officeActivity(ctx.hourStart) * ctx.density + 1)
  for (let i = 0; i < n; i++) {
    const e = r.pick(ctx.world.employees)
    ctx.emit('SecurityEvent', ctx.hourStart + r.int(0, 3599_000), {
      ...base(dc, 4776),
      Account: `${NETBIOS}\\${e.samAccountName}`,
      AccountType: 'User',
      TargetUserName: e.samAccountName,
      WorkstationName: r.chance(0.7)
        ? e.deviceName
        : r.pick(['PRN-UTR-03', 'SRV-APP07', 'LNX-CRM01']),
      Status: '0x0',
      AuthenticationPackageName: 'MICROSOFT_AUTHENTICATION_PACKAGE_V1_0',
      EventData: eventDataXml({
        PackageName: 'MICROSOFT_AUTHENTICATION_PACKAGE_V1_0',
        TargetUserName: e.samAccountName,
        Workstation: e.deviceName,
        Status: '0x0',
      }),
    })
  }
  const pre = r.poisson(2 * officeActivity(ctx.hourStart) * ctx.density)
  for (let i = 0; i < pre; i++) {
    const e = r.pick(ctx.world.employees)
    ctx.emit('SecurityEvent', ctx.hourStart + r.int(0, 3599_000), {
      ...base(dc, 4771, false),
      Account: `${NETBIOS}\\${e.samAccountName}`,
      AccountType: 'User',
      TargetUserName: e.samAccountName,
      TargetUserSid: userSid(ctx.world, e),
      IpAddress: `::ffff:${ctx.world.ip.workstationIp(r, e.site)}`,
      IpPort: String(r.int(49152, 65535)),
      Status: '0x18',
      ServiceName: 'krbtgt/NK.EXAMPLE',
      EventData: eventDataXml({ Status: '0x18', TicketOptions: '0x40810010', PreAuthType: 2 }),
    })
  }
}

function failedLogons(ctx: HourCtx): void {
  const r = ctx.rng
  // Users mistype a password now and then; a stale credential on a mapped drive keeps failing.
  const n = r.poisson(12 * officeActivity(ctx.hourStart) * ctx.density)
  for (let i = 0; i < n; i++) {
    const e = r.pick(ctx.world.employees)
    const ws = ctx.world.hostByName.get(e.deviceName)
    const target =
      ws && r.chance(0.6) ? ws : ctx.world.hostByName.get(r.pick(['FS-01', 'FS-02', 'DC-01']))!
    const t = ctx.hourStart + r.int(0, 3599_000)
    const tries = r.weighted([
      [1, 60],
      [2, 25],
      [3, 12],
      [5, 3],
    ] as const)
    for (let k = 0; k < tries; k++) {
      emitLogonFailure(
        ctx,
        t + k * r.int(3000, 20_000),
        target,
        e.samAccountName,
        NETBIOS,
        target === ws
          ? { ip: '127.0.0.1', port: 0, workstation: ws!.name }
          : {
              ip: ws?.ip ?? ctx.world.ip.workstationIp(r, e.site),
              port: r.int(49152, 65535),
              workstation: e.deviceName,
            },
        r.chance(0.92) ? '0xc000006a' : '0xc0000071',
        target === ws ? 2 : 3,
      )
    }
  }
  // Expired password or disabled account from a forgotten scheduled task, once in a while.
  if (r.chance(0.2 * ctx.density)) {
    const host = ctx.world.hostByName.get(r.pick(['SRV-APP03', 'SRV-APP11', 'SQL-02']))!
    const t = ctx.hourStart + r.int(0, 3599_000)
    for (let k = 0; k < 3; k++)
      emitLogonFailure(
        ctx,
        t + k * 60_000,
        host,
        r.pick(['svc_legacy', 'svc_report']),
        NETBIOS,
        { ip: '-', port: 0, workstation: host.name },
        r.chance(0.5) ? '0xc0000072' : '0xc0000071',
        4,
      )
  }
}

function patchNight(ctx: HourCtx): void {
  // Wednesday 02:00-04:00 local: WSUS pushes updates, servers reboot, a service gets (re)installed.
  const { hour, weekday } = localParts(ctx.hourStart)
  if (weekday !== 3 || hour < 2 || hour > 3) return
  const r = ctx.rng
  const servers = r
    .shuffle(ctx.world.servers.filter((h) => h.os.startsWith('Windows')))
    .slice(0, r.int(6, 12))
  for (const h of servers) {
    const t = ctx.hourStart + r.int(0, 3000_000)
    emitSystemEvent(
      ctx,
      t,
      h,
      'Microsoft-Windows-WindowsUpdateClient',
      19,
      'Information',
      `Installation Successful: Windows successfully installed the following update: 2026-11 Cumulative Update for Microsoft server operating system version 21H2 for x64-based Systems (KB50${r.int(10000, 99999)})`,
      { updateTitle: 'Cumulative Update', updateGuid: `{${r.uuid()}}` },
    )
    emitSystemEvent(
      ctx,
      t + 120_000,
      h,
      'User32',
      1074,
      'Information',
      `The process C:\\Windows\\system32\\svchost.exe (${h.name}) has initiated the restart of computer ${h.name} on behalf of user NT AUTHORITY\\SYSTEM for the following reason: Operating System: Service pack (Planned)\r\n Reason Code: 0x80020010\r\n Shutdown Type: restart\r\n Comment: `,
      {
        param1: 'C:\\Windows\\system32\\svchost.exe',
        param2: h.name,
        param3: 'Operating System: Service pack (Planned)',
        param4: '0x80020010',
        param5: 'restart',
      },
      'NT AUTHORITY\\SYSTEM',
    )
    emitSystemEvent(
      ctx,
      t + 125_000,
      h,
      'EventLog',
      6006,
      'Information',
      'The Event log service was stopped.',
    )
    emitSystemEvent(
      ctx,
      t + 310_000,
      h,
      'EventLog',
      6005,
      'Information',
      'The Event log service was started.',
    )
    emitSystemEvent(
      ctx,
      t + 312_000,
      h,
      'Microsoft-Windows-Kernel-General',
      12,
      'Information',
      `The operating system started at system time ${new Date(t + 300_000).toISOString()}.`,
    )
    if (r.chance(0.15)) {
      // A legitimate new service after an update: this is the only place 7045 appears in noise.
      const svc = r.pick([
        [
          'Microsoft Edge Elevation Service (MicrosoftEdgeElevationService)',
          'MicrosoftEdgeElevationService',
          '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\131.0.2903.70\\elevation_service.exe"',
        ],
        [
          'Microsoft Edge Update Service (edgeupdatem)',
          'edgeupdatem',
          '"C:\\Program Files (x86)\\Microsoft\\EdgeUpdate\\MicrosoftEdgeUpdate.exe" /medsvc',
        ],
        [
          'Windows Defender Advanced Threat Protection Service',
          'Sense',
          '"C:\\Program Files\\Windows Defender Advanced Threat Protection\\MsSense.exe"',
        ],
      ])
      emitSystemEvent(
        ctx,
        t + 400_000,
        h,
        'Service Control Manager',
        7045,
        'Information',
        `A service was installed in the system.\r\n\r\nService Name:  ${svc[0]}\r\nService File Name:  ${svc[2]}\r\nService Type:  user mode service\r\nService Start Type:  demand start\r\nService Account:  LocalSystem`,
        {
          ServiceName: svc[0],
          ImagePath: svc[2],
          ServiceType: 'user mode service',
          StartType: 'demand start',
          AccountName: 'LocalSystem',
        },
        'NT AUTHORITY\\SYSTEM',
      )
    }
  }
}

export const windowsSource: Source = {
  name: 'windows',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    // Workstation sessions: unlocks, logons, processes. About 0.9 per workstation per busy hour.
    const sessions = r.poisson(ctx.world.workstations.length * 0.7 * act * ctx.density)
    for (let i = 0; i < sessions; i++) {
      const ws = r.pick(ctx.world.workstations)
      workstationSession(ctx, ctx.hourStart + r.int(0, 3599_000), ws)
    }
    // Admin sessions on the jump hosts, mostly office hours, a trickle at night from on-call.
    const admins = ctx.world.employees.filter((e) => e.isAdmin)
    const adminCount = r.poisson((2.5 * act + 0.15) * ctx.density)
    for (let i = 0; i < adminCount; i++)
      adminSession(ctx, ctx.hourStart + r.int(0, 3599_000), r.pick(admins))
    for (const h of ctx.world.servers) {
      if (!h.securityLog) continue
      serverBackground(ctx, h)
      if (h.role === 'dc') dcBackground(ctx, h)
    }
    failedLogons(ctx)
    patchNight(ctx)
  },
}

/** Role-bound server software: IIS and app runtimes on app servers, SQL Server on SQL hosts. */
const ROLE_BOUND: Record<string, readonly string[]> = {
  'w3wp.exe': ['server'],
  'java.exe': ['server'],
  'node.exe': ['server'],
  'sqlservr.exe': ['sql'],
}
const serverProcCache = new Map<string, readonly [string, number][]>()

function serverProcesses(role: string): readonly [string, number][] {
  let list = serverProcCache.get(role)
  if (!list) {
    list = PROCESS_NAMES_SERVER.filter(([n]) => !ROLE_BOUND[n] || ROLE_BOUND[n].includes(role))
    serverProcCache.set(role, list)
  }
  return list
}
