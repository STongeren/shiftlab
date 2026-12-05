// Sysmon 7 (ImageLoaded), 10 (ProcessAccess) and 12 (registry key created or
// deleted), the events that look most like an attack and are mostly not.
//
// - 10 on lsass.exe: Defender (MsMpEng.exe) and the EDR sensor (MsSense.exe)
//   open lsass all day with a query mask. Credential dumping opens it too, with
//   a read mask. An analyst tells them apart by SourceImage and GrantedAccess.
// - 7: configs that log image loads only include a short list, such as
//   dbghelp.dll and dbgcore.dll (the DLLs a memory dump needs). WerFault.exe
//   loads them for every crash report.
// - 12: the servicing stack creates and deletes package keys during updates.
//
// Its own source, so its random stream leaves every other table as it was.
// Field names and order follow the Sysmon schema. Which masks Defender and the
// sensor use exactly is not confirmed from a primary source; 0x1000 and 0x1400
// are query masks (PROCESS_QUERY_LIMITED_INFORMATION, plus QUERY_INFORMATION).
import type { HourCtx, Source } from '../context'
import { opsActivity, officeActivity } from '../time'
import type { Host } from '../world'
import { emitSysmon } from './sysmon'

const LSASS = 'C:\\Windows\\system32\\lsass.exe'
const DEFENDER =
  'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe'
const SENSOR = 'C:\\Program Files\\Windows Defender Advanced Threat Protection\\MsSense.exe'
const WERFAULT = 'C:\\Windows\\System32\\WerFault.exe'
const TIWORKER =
  'C:\\Windows\\WinSxS\\amd64_microsoft-windows-servicingstack_31bf3856ad364e35_10.0.20348.2700_none_0e2c3e8b6ce2c4b5\\TiWorker.exe'

/** A stable fake pid per host and process, so one host's lsass keeps its pid all week. */
function pidOf(host: Host, image: string): number {
  let h = 2166136261
  for (const c of host.name + image) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return (600 + ((h >>> 0) % 9000)) & ~3
}

function callTrace(ctx: HourCtx): string {
  const r = ctx.rng
  const off = () => r.hex(5).replace(/^0+/, '')
  return [
    `C:\\Windows\\SYSTEM32\\ntdll.dll+${off()}`,
    `C:\\Windows\\System32\\KERNELBASE.dll+${off()}`,
    `C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\mpengine.dll+${off()}`,
    `UNKNOWN(00007FF${r.hex(9).toUpperCase()})`,
  ].join('|')
}

export function sysmonLsassAccess(
  ctx: HourCtx,
  t: number,
  host: Host,
  sourceImage: string,
  grantedAccess: string,
  sourceUser = 'NT AUTHORITY\\SYSTEM',
): void {
  const r = ctx.rng
  emitSysmon(ctx, t, host, 10, {
    SourceProcessGUID: `{${r.uuid()}}`,
    SourceProcessId: pidOf(host, sourceImage),
    SourceThreadId: r.int(1000, 20000) & ~3,
    SourceImage: sourceImage,
    TargetProcessGUID: `{${r.uuid()}}`,
    TargetProcessId: pidOf(host, LSASS),
    TargetImage: LSASS,
    GrantedAccess: grantedAccess,
    CallTrace: callTrace(ctx),
    SourceUser: sourceUser,
    TargetUser: 'NT AUTHORITY\\SYSTEM',
  })
}

export const sysmonAccessSource: Source = {
  name: 'sysmon-access',
  run(ctx) {
    const r = ctx.rng
    const at = () => ctx.hourStart + r.int(0, 3599_000)
    for (const h of ctx.world.hosts) {
      if (!h.sysmon || !h.os.startsWith('Windows')) continue
      const load =
        (h.role === 'workstation' ? officeActivity(ctx.hourStart) : opsActivity(ctx.hourStart)) *
        ctx.density
      // 10: Defender and the sensor query lsass, a few times an hour
      for (let i = r.poisson(1.2 * load + 0.3 * ctx.density); i > 0; i--)
        sysmonLsassAccess(ctx, at(), h, DEFENDER, r.pick(['0x1000', '0x1400']))
      if (h.edrAgent)
        for (let i = r.poisson(0.8 * load + 0.2 * ctx.density); i > 0; i--)
          sysmonLsassAccess(ctx, at(), h, SENSOR, '0x1000')
      // 7: a crash report now and then loads the dump DLLs
      if (r.chance(0.04 * load)) {
        const t = at()
        for (const dll of ['dbghelp.dll', 'dbgcore.dll'])
          emitSysmon(ctx, t + (dll === 'dbgcore.dll' ? 3 : 0), h, 7, {
            ProcessGuid: `{${r.uuid()}}`,
            ProcessId: r.int(600, 30000) & ~3,
            Image: WERFAULT,
            ImageLoaded: `C:\\Windows\\System32\\${dll}`,
            FileVersion: '10.0.20348.2700 (WinBuild.160101.0800)',
            Description: dll === 'dbghelp.dll' ? 'Windows Image Helper' : 'Windows DbgCore',
            Product: 'Microsoft® Windows® Operating System',
            Company: 'Microsoft Corporation',
            OriginalFileName: dll.toUpperCase(),
            Hashes: `SHA256=${r.hex(64).toUpperCase()}`,
            Signed: 'true',
            Signature: 'Microsoft Windows',
            SignatureStatus: 'Valid',
            User: 'NT AUTHORITY\\SYSTEM',
          })
      }
      // 12: servicing on servers, at night, creates and removes a package key
      if (h.role !== 'workstation' && r.chance(0.03 * ctx.density)) {
        // created in the first quarter, removed 5 to 40 minutes later: both inside the hour
        const t = ctx.hourStart + r.int(0, 899_000)
        const key = `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\Packages\\Package_for_KB50${r.int(30000, 49999)}~31bf3856ad364e35~amd64~~20348.${r.int(2500, 2800)}.1.${r.int(1, 9)}`
        const guid = `{${r.uuid()}}`
        const fields = {
          ProcessGuid: guid,
          ProcessId: pidOf(h, TIWORKER),
          Image: TIWORKER,
          TargetObject: key,
          User: 'NT AUTHORITY\\SYSTEM',
        }
        emitSysmon(ctx, t, h, 12, fields, 'CreateKey')
        emitSysmon(ctx, t + r.int(5, 40) * 60_000, h, 12, fields, 'DeleteKey')
      }
    }
  },
}
