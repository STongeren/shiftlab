// Sysmon beyond process creation (1) and network connections (3): file creation
// (11), registry value set (13) and DNS queries (22), on the hosts that run
// Sysmon (the servers and about one workstation in seven). Field names follow
// the Sysmon schema; in Sentinel they sit in Event.EventData as XML.
import type { HourCtx, Source } from '../context'
import { COMMON_DOMAINS } from '../names'
import { officeActivity, opsActivity } from '../time'
import { domainSid, eventDataXml } from '../util'
import type { Host } from '../world'
import { resolve } from './network'

const utc = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 23)

const TITLES: Record<number, string> = {
  7: 'Image loaded',
  10: 'Process accessed',
  11: 'File created',
  12: 'Registry object added or deleted',
  13: 'Registry value set',
  22: 'Dns query',
}

/** One Sysmon record. `fields` in schema order, after RuleName and UtcTime.
 * For 12 pass `eventType` (CreateKey or DeleteKey); 13 is always SetValue. */
export function emitSysmon(
  ctx: HourCtx,
  t: number,
  host: Host,
  eventId: 7 | 10 | 11 | 12 | 13 | 22,
  fields: Record<string, string | number>,
  eventType?: 'CreateKey' | 'DeleteKey',
): void {
  const all: Record<string, string | number> =
    eventId === 13
      ? { RuleName: '-', EventType: 'SetValue', UtcTime: utc(t), ...fields }
      : eventId === 12
        ? { RuleName: '-', EventType: eventType ?? 'CreateKey', UtcTime: utc(t), ...fields }
        : { RuleName: '-', UtcTime: utc(t), ...fields }
  const lines = Object.entries(all)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n')
  ctx.emit('Event', t, {
    Computer: host.fqdn,
    Source: 'Microsoft-Windows-Sysmon',
    EventLog: 'Microsoft-Windows-Sysmon/Operational',
    EventID: eventId,
    EventLevel: 4,
    EventLevelName: 'Information',
    EventCategory: eventId,
    UserName: 'NT AUTHORITY\\SYSTEM',
    RenderedDescription: `${TITLES[eventId]}:\r\n${lines}`,
    ParameterXml: '',
    EventData: eventDataXml(all),
  })
}

export function sysmonFile(
  ctx: HourCtx,
  t: number,
  host: Host,
  image: string,
  target: string,
  user = 'NT AUTHORITY\\SYSTEM',
): void {
  emitSysmon(ctx, t, host, 11, {
    ProcessGuid: `{${ctx.rng.uuid()}}`,
    ProcessId: ctx.rng.int(600, 30000) & ~3,
    Image: image,
    TargetFilename: target,
    CreationUtcTime: utc(t),
    User: user,
  })
}

export function sysmonRegistry(
  ctx: HourCtx,
  t: number,
  host: Host,
  image: string,
  target: string,
  details: string,
  user = 'NT AUTHORITY\\SYSTEM',
): void {
  emitSysmon(ctx, t, host, 13, {
    ProcessGuid: `{${ctx.rng.uuid()}}`,
    ProcessId: ctx.rng.int(600, 30000) & ~3,
    Image: image,
    TargetObject: target,
    Details: details,
    User: user,
  })
}

export function sysmonDns(
  ctx: HourCtx,
  t: number,
  host: Host,
  image: string,
  name: string,
  answer: string | null,
  user = 'NT AUTHORITY\\SYSTEM',
): void {
  emitSysmon(ctx, t, host, 22, {
    ProcessGuid: `{${ctx.rng.uuid()}}`,
    ProcessId: ctx.rng.int(600, 30000) & ~3,
    QueryName: name,
    // 0 is success; 9003 is DNS_ERROR_RCODE_NAME_ERROR
    QueryStatus: answer === null ? '9003' : '0',
    QueryResults: answer === null ? '-' : `::ffff:${answer};`,
    Image: image,
    User: user,
  })
}

const SVCHOST = 'C:\\Windows\\System32\\svchost.exe'

/** Everyday writes: the registry keys and folders a quiet Windows host touches every hour. */
export const sysmonSource: Source = {
  name: 'sysmon',
  run(ctx) {
    const r = ctx.rng
    const hosts = ctx.world.hosts.filter((h) => h.sysmon && h.os.startsWith('Windows'))
    const sid = domainSid(ctx.world)
    if (!hosts.length) return
    const at = () => ctx.hourStart + r.int(0, 3599_000)
    const busy = (h: Host) =>
      h.role === 'workstation' ? officeActivity(ctx.hourStart) : opsActivity(ctx.hourStart)
    for (const h of hosts) {
      const load = busy(h) * ctx.density
      const owner = h.role === 'workstation' ? ctx.world.employeeById.get(h.owner) : undefined
      const userName = owner ? `NK\\${owner.samAccountName}` : 'NT AUTHORITY\\SYSTEM'
      // 11: temp files, prefetch, Defender scans
      for (let i = r.poisson(3 * load); i > 0; i--) {
        const kind = r.int(0, 2)
        if (kind === 0)
          sysmonFile(
            ctx,
            at(),
            h,
            SVCHOST,
            `C:\\Windows\\Prefetch\\${r.pick(['SVCHOST.EXE', 'CONHOST.EXE', 'TASKHOSTW.EXE', 'WMIPRVSE.EXE'])}-${r.hex(8).toUpperCase()}.pf`,
          )
        else if (kind === 1)
          sysmonFile(
            ctx,
            at(),
            h,
            'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe',
            `C:\\ProgramData\\Microsoft\\Windows Defender\\Scans\\History\\CacheManager\\${r.hex(8).toUpperCase()}-0.bin`,
          )
        else if (owner)
          sysmonFile(
            ctx,
            at(),
            h,
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            `C:\\Users\\${owner.samAccountName}\\Downloads\\${r.pick(['Factuur', 'Offerte', 'Rooster', 'Notulen'])}_${r.int(100, 999)}.pdf`,
            userName,
          )
        else
          sysmonFile(
            ctx,
            at(),
            h,
            'C:\\Windows\\System32\\wbem\\WmiPrvSE.exe',
            `C:\\Windows\\Temp\\${r.hex(8)}.tmp`,
          )
      }
      // 13: Background Activity Moderator, Defender, and a legitimate Run key now and then
      for (let i = r.poisson(4 * load); i > 0; i--) {
        const kind = r.weighted([
          [0, 60],
          [1, 30],
          [2, 10],
        ] as const)
        if (kind === 0)
          sysmonRegistry(
            ctx,
            at(),
            h,
            SVCHOST,
            `HKLM\\System\\CurrentControlSet\\Services\\bam\\State\\UserSettings\\${sid}-${r.int(1100, 9999)}\\\\Device\\HarddiskVolume3\\Windows\\System32\\${r.pick(['cmd.exe', 'mmc.exe', 'notepad.exe', 'conhost.exe'])}`,
            `Binary Data`,
          )
        else if (kind === 1)
          sysmonRegistry(
            ctx,
            at(),
            h,
            'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe',
            'HKLM\\SOFTWARE\\Microsoft\\Windows Defender\\Signature Updates\\SignaturesLastUpdated',
            'Binary Data',
          )
        else if (owner)
          sysmonRegistry(
            ctx,
            at(),
            h,
            `C:\\Users\\${owner.samAccountName}\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe`,
            `HKU\\${sid}-${r.int(1100, 9999)}\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\OneDrive`,
            `"C:\\Users\\${owner.samAccountName}\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe" /background`,
            userName,
          )
        else
          sysmonRegistry(
            ctx,
            at(),
            h,
            'C:\\Windows\\System32\\services.exe',
            `HKLM\\System\\CurrentControlSet\\Services\\${r.pick(['wuauserv', 'BITS', 'UsoSvc', 'TrustedInstaller'])}\\Start`,
            `DWORD (0x0000000${r.pick([2, 3])})`,
          )
      }
      // 22: lookups by the processes that make them
      for (let i = r.poisson(5 * load); i > 0; i--) {
        const name = r.weighted(COMMON_DOMAINS)
        const image = owner
          ? r.pick([
              'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
              'C:\\Program Files\\Microsoft Office\\root\\Office16\\OUTLOOK.EXE',
              `C:\\Users\\${owner.samAccountName}\\AppData\\Local\\Microsoft\\Teams\\current\\ms-teams.exe`,
            ])
          : r.pick([
              SVCHOST,
              'C:\\Windows\\System32\\wuauclt.exe',
              'C:\\Windows\\System32\\svchost.exe',
            ])
        sysmonDns(
          ctx,
          at(),
          h,
          image,
          name,
          resolve(name),
          owner ? userName : 'NT AUTHORITY\\NETWORK SERVICE',
        )
      }
    }
  },
}
