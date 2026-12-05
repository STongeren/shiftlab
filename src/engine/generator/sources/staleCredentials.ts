// Stale credentials: the 4625s every domain has. Somebody changed a password and
// an old copy keeps trying:
// - a mapped drive on a laptop retries to the file server while the laptop is on;
// - a reporting job on a server still runs with the old service-account password.
// Always the same account, the same source and the same target, in a steady
// rhythm, all week. Status 0xC000006D with SubStatus 0xC000006A (bad password).
//
// The rhythm ignores the thin-history density on purpose: "this has failed every
// half hour for a week" is exactly what an analyst checks, so it must be there.
// It stays far below the brute-force rule (20 per source IP per hour) and writes
// no 4740: lockouts have their own rule, and these accounts are not locked out
// (fine-grained policies often exempt service accounts; for the laptop the
// failures are spaced out further than the observation window).
import type { HourCtx, Source } from '../context'
import { HOUR, localParts } from '../time'
import { NETBIOS } from '../util'
import type { Employee, Host } from '../world'
import { emitLogonFailure } from './windows'

export interface StalePair {
  account: string
  source: Host
  target: Host
  /** Minutes between tries. */
  every: number
  /** Only while the source is switched on: weekdays 08-18 local. */
  officeHours: boolean
}

/** The pairs of a world: fixed, so the same rows come back every day. */
export function stalePairs(world: HourCtx['world']): StalePair[] {
  const out: StalePair[] = []
  const fs = world.hostByName.get('FS-02') ?? world.hostByName.get('FS-01')
  const laptopOwner = world.employees.find(
    (e: Employee, i: number) => i >= 400 && world.hostByName.has(e.deviceName),
  )
  if (fs && laptopOwner)
    out.push({
      account: laptopOwner.samAccountName,
      source: world.hostByName.get(laptopOwner.deviceName)!,
      target: fs,
      every: 30,
      officeHours: true,
    })
  const sql = world.hostByName.get('SQL-02')
  const fs1 = world.hostByName.get('FS-01')
  if (sql && fs1)
    out.push({ account: 'svc_report', source: sql, target: fs1, every: 30, officeHours: false })
  return out
}

export const staleCredentialsSource: Source = {
  name: 'stale-credentials',
  run(ctx) {
    const r = ctx.rng
    const { hour, weekday } = localParts(ctx.hourStart)
    const on = weekday >= 1 && weekday <= 5 && hour >= 8 && hour < 18
    for (const p of stalePairs(ctx.world)) {
      if (p.officeHours && !on) continue
      // a fixed phase per pair, so the rhythm runs straight across hours
      const phase = (p.account.length * 7 + p.target.name.length * 3) % p.every
      for (let m = phase; m < 60; m += p.every) {
        const t = ctx.hourStart + m * 60_000 + r.int(0, 20_000)
        if (t >= ctx.hourStart + HOUR) break
        emitLogonFailure(
          ctx,
          t,
          p.target,
          p.account,
          NETBIOS,
          { ip: p.source.ip, port: r.int(49152, 65535), workstation: p.source.name },
          '0xc000006a',
          3,
        )
      }
    }
  },
}
