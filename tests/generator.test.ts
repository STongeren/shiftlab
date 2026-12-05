import { describe, expect, it } from 'vitest'
import {
  Dataset,
  DEFAULT_SOURCES,
  HOUR,
  Rng,
  util,
  SCHEMA_BY_NAME,
  evaluateMailAuth,
  type MailDomainPolicy,
} from '../src/engine/generator'
import { localParts } from '../src/engine/generator/time'
import { runQuery } from '../src/engine/kql'
import { KQL_CHEATSHEET } from '../src/workplace/kqlCheatsheet'
import { LOGON_TYPE_NAME } from '../src/engine/generator/sources/windows'
import { daySession } from '../src/engine/generator/sources/signin'
import { stalePairs } from '../src/engine/generator/sources/staleCredentials'

// Tuesday 2026-12-08 07:00 Amsterdam.
const SHIFT = Date.UTC(2026, 11, 8, 6, 0, 0)
const small = { thinHistoryDays: 1, fullHistoryHours: 6, density: 0.4 }

function build(seed = 'test', extra: Partial<ConstructorParameters<typeof Dataset>[0]> = {}) {
  return new Dataset({ seed, shiftStart: SHIFT, ...small, ...extra })
}

function dump(ds: Dataset): string {
  const out: string[] = []
  for (const [name, t] of ds.tables) out.push(name, JSON.stringify(t.rows))
  return out.join('\n')
}

describe('reproducibility', () => {
  it('same seed gives the same rows, different seed does not', () => {
    const a = build('alpha')
    const b = build('alpha')
    const c = build('beta')
    a.ensureAll()
    b.ensureAll()
    c.ensureAll()
    expect(dump(a)).toBe(dump(b))
    expect(dump(a)).not.toBe(dump(c))
  }, 60_000)

  it('does not depend on which window is asked for first', () => {
    const a = build('order')
    a.ensureAll()
    const b = build('order')
    b.rows('SigninLogs', b.shiftStart + 2 * HOUR, b.shiftStart + 3 * HOUR)
    b.rows('SecurityEvent', b.rangeStart, b.rangeStart + HOUR)
    b.ensureAll()
    expect(dump(a)).toBe(dump(b))
    expect(a.truth.map((t) => t.id)).toEqual(b.truth.map((t) => t.id))
  }, 60_000)
})

describe('schema discipline', () => {
  it('every row only uses columns that exist in its table schema', () => {
    const ds = build('schema')
    ds.ensureAll()
    for (const [name, t] of ds.tables) {
      const cols = SCHEMA_BY_NAME[name].columns
      const unknown = new Set<string>()
      for (const r of t.rows) for (const k of Object.keys(r)) if (!(k in cols)) unknown.add(k)
      expect([name, [...unknown]]).toEqual([name, []])
    }
  }, 60_000)

  it('every row carries TimeGenerated and an ingestion time that is not before the event', () => {
    const ds = build('time')
    ds.ensureAll()
    let checked = 0
    for (const [name, t] of ds.tables) {
      const skew = ds.timing[name]?.skewMs ?? 0
      for (const r of t.rows) {
        expect(typeof r.TimeGenerated).toBe('number')
        // Event time is TimeGenerated minus the source skew; ingestion is after the event.
        expect((r._IngestionTime as number) + 1).toBeGreaterThan((r.TimeGenerated as number) - skew)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10_000)
  }, 60_000)

  it('a row is invisible until the simulation clock passes its ingestion time', () => {
    const ds = build('visible')
    // 10:00-11:00 Amsterdam: the CRM export runs ten minutes behind.
    const from = ds.shiftStart + 3 * HOUR
    const to = from + HOUR
    const all = ds.rows('CrmAudit_CL', from, to)
    const early = ds.rows('CrmAudit_CL', from, to, from + 5 * 60_000)
    expect(all.length).toBeGreaterThan(0)
    expect(early.length).toBeLessThan(all.length)
  }, 60_000)
})

describe('Entra sign-in details', () => {
  it('only the office egress addresses are the trusted named location, home lines in the same range are not', () => {
    const ds = build('named-location', { thinHistoryDays: 0 })
    ds.ensure(SHIFT + HOUR)
    const egress = new Set(Object.values(ds.world.ip.egress))
    let trusted = 0
    for (const table of ['SigninLogs', 'AADNonInteractiveUserSignInLogs'])
      for (const r of ds.table(table).rows) {
        const named = String(r.NetworkLocationDetails).includes('trustedNamedLocation')
        if (named) trusted++
        if (named) expect(egress.has(String(r.IPAddress)), String(r.IPAddress)).toBe(true)
      }
    expect(trusted).toBeGreaterThan(0)
  })

  it('a privacy VPN at home is an anonymizedIPAddress risk with MFA passed, from the same few people', () => {
    const ds = build('privacy-vpn', { fullHistoryHours: 96, thinHistoryDays: 0 })
    ds.ensure(SHIFT + HOUR)
    const flagged = ds
      .table('SigninLogs')
      .rows.filter((r) => String(r.RiskEventTypes_V2).includes('anonymizedIPAddress'))
    expect(flagged.length).toBeGreaterThan(1)
    const users = new Set(flagged.map((r) => String(r.UserPrincipalName)))
    expect(users.size).toBeLessThanOrEqual(3)
    for (const r of flagged) {
      expect(r.ResultType).toBe('0')
      expect(r.RiskLevelDuringSignIn).toBe('medium')
      // the exits stay below .20, where no attacker of a shift lives
      const last = Number(String(r.IPAddress).split('.')[3])
      expect(String(r.IPAddress).startsWith('203.0.113.') && last >= 2 && last <= 19).toBe(true)
    }
    const risk = ds
      .table('AADUserRiskEvents')
      .rows.filter((r) => r.RiskEventType === 'anonymizedIPAddress')
    expect(risk.length).toBe(flagged.length)
    for (const r of risk) expect(r.DetectionTimingType).toBe('realtime')
  })

  it("someone's own laptop has one device id, in both sign-in tables", () => {
    const ds = build('device-id', { thinHistoryDays: 0 })
    ds.ensure(SHIFT + 2 * HOUR)
    const ids = new Map<string, Set<string>>()
    for (const table of ['SigninLogs', 'AADNonInteractiveUserSignInLogs'])
      for (const r of ds.table(table).rows) {
        const d = typeof r.DeviceDetail === 'string' ? JSON.parse(r.DeviceDetail) : r.DeviceDetail
        const name = String(d?.displayName ?? '')
        if (!name || !d.deviceId) continue
        const set = ids.get(name) ?? new Set<string>()
        set.add(String(d.deviceId))
        ids.set(name, set)
      }
    expect(ids.size).toBeGreaterThan(5)
    for (const [name, set] of ids) expect(set.size, name).toBe(1)
    // and a managed laptop always has one
    const managed = ds
      .table('AADNonInteractiveUserSignInLogs')
      .rows.map((r) => JSON.parse(String(r.DeviceDetail)))
      .filter((d) => d.isManaged)
    expect(managed.length).toBeGreaterThan(0)
    expect(managed.every((d) => d.deviceId !== '')).toBe(true)
  })

  it('rows that do not happen after all are taken out, from a moment on, and the rest stays in order', () => {
    const ds = build('retract', { thinHistoryDays: 0 })
    ds.ensure(SHIFT + 2 * HOUR)
    const t = ds.table('SigninLogs')
    const before = t.rows.length
    const upn = String(t.rows[t.rows.length - 1].UserPrincipalName)
    const later = t.rows.filter(
      (r) => r.UserPrincipalName === upn && Number(r.TimeGenerated) > SHIFT,
    )
    const earlier = t.rows.filter(
      (r) => r.UserPrincipalName === upn && Number(r.TimeGenerated) <= SHIFT,
    )
    const gone = ds.retract('SigninLogs', SHIFT, (r) => r.UserPrincipalName === upn)
    expect(gone.length).toBe(later.length)
    expect(t.rows.length).toBe(before - later.length)
    expect(t.where('UserPrincipalName', upn).length).toBe(earlier.length)
    const times = ds.rows('SigninLogs', 0, Infinity).map((r) => Number(r.TimeGenerated))
    expect(times.every((x, i) => i === 0 || times[i - 1] <= x)).toBe(true)
  })

  it('a night of work keeps one Entra session across midnight UTC', () => {
    const e = build('session-day').world.employees[0]
    // Tuesday 23:30 and Wednesday 01:30 Amsterdam: one night shift
    expect(daySession(e, Date.UTC(2026, 11, 8, 22, 30))).toBe(
      daySession(e, Date.UTC(2026, 11, 9, 0, 30)),
    )
    // the next working day is another session
    expect(daySession(e, Date.UTC(2026, 11, 9, 8, 0))).not.toBe(
      daySession(e, Date.UTC(2026, 11, 9, 0, 30)),
    )
  })
})

describe('volumes follow the clock', () => {
  it('night is much quieter than mid-morning for Windows, sign-ins, mail and firewall', () => {
    const ds = build('clock', { fullHistoryHours: 24, thinHistoryDays: 0 })
    ds.ensureAll()
    // 02:00 and 10:00 Amsterdam on the day before the shift (CET, UTC+1).
    const night = Date.UTC(2026, 11, 7, 1)
    const day = Date.UTC(2026, 11, 7, 9)
    expect(localParts(night).hour).toBe(2)
    expect(localParts(day).hour).toBe(10)
    for (const table of [
      'SecurityEvent',
      'SigninLogs',
      'EmailEvents',
      'CommonSecurityLog',
      'DnsEvents',
    ]) {
      const n = ds.table(table).window(night, night + HOUR).length
      const d = ds.table(table).window(day, day + HOUR).length
      expect(d, table).toBeGreaterThan(n * 3)
    }
  }, 60_000)

  it('stores are silent at night and on Sunday, the portal is not', () => {
    const ds = build('stores', { fullHistoryHours: 24, thinHistoryDays: 2 })
    ds.ensureAll()
    const sundayNoon = Date.UTC(2026, 11, 6, 11)
    expect(localParts(sundayNoon).weekday).toBe(0)
    const storeRows = ds
      .table('CrmAudit_CL')
      .window(sundayNoon, sundayNoon + HOUR)
      .filter((r) => r.Channel === 'store')
    expect(storeRows.length).toBe(0)
    const night = Date.UTC(2026, 11, 7, 2)
    expect(
      ds
        .table('CrmAudit_CL')
        .window(night, night + HOUR)
        .filter((r) => r.Channel === 'store').length,
    ).toBe(0)
    expect(ds.table('PortalLogin_CL').window(sundayNoon, sundayNoon + HOUR).length).toBeGreaterThan(
      0,
    )
  }, 60_000)
})

describe('Windows event conventions', () => {
  it('uses only known event ids, maps audit failure to Level 16, and never writes 7045 to SecurityEvent', () => {
    const ds = build('win')
    ds.ensureAll()
    const known = new Set([
      4624, 4625, 4634, 4647, 4648, 4672, 4688, 4689, 4698, 4720, 4728, 4732, 4740, 4768, 4769,
      4771, 4776, 5140, 4663, 1102,
    ])
    const rows = ds.table('SecurityEvent').rows
    const ids = new Set<number>()
    for (const r of rows) {
      ids.add(r.EventID as number)
      expect(known.has(r.EventID as number), String(r.EventID)).toBe(true)
      expect(r.EventID).not.toBe(7045)
      expect(r.Channel).toBe('Security')
      if (r.EventID === 4625 || r.EventID === 4771) expect(r.Level).toBe('16')
      else expect(r.Level).toBe('8')
      if (r.EventID === 4624) {
        expect(r.LogonTypeName).toBe(`${r.LogonType} - ${LOGON_TYPE_NAME[r.LogonType as number]}`)
        expect(String(r.Account)).toMatch(/^[A-Z ]+\\.+/)
      }
      if (r.EventID === 4688) {
        expect(String(r.NewProcessName)).toMatch(/^[A-Z]:\\/)
        expect(String(r.CommandLine).length).toBeGreaterThan(0)
        expect(String(r.NewProcessId)).toMatch(/^0x/)
      }
      if (r.EventID === 4625)
        expect(['0xc000006a', '0xc0000064', '0xc0000234', '0xc0000071', '0xc0000072']).toContain(
          r.SubStatus,
        )
    }
    for (const id of [4624, 4625, 4634, 4672, 4688, 4768, 4769, 4776])
      expect(ids.has(id), String(id)).toBe(true)
  }, 60_000)

  it('writes 7045 only to the System log in Event, and Sysmon to its own channel', () => {
    const ds = build('event', { fullHistoryHours: 24, thinHistoryDays: 6, density: 0.2 })
    ds.ensureAll()
    const ev = ds.table('Event').rows
    for (const r of ev) {
      if (r.EventID === 7045) {
        expect(r.EventLog).toBe('System')
        expect(r.Source).toBe('Service Control Manager')
      }
      if (r.Source === 'Microsoft-Windows-Sysmon')
        expect(r.EventLog).toBe('Microsoft-Windows-Sysmon/Operational')
    }
    expect(ev.some((r) => r.Source === 'Microsoft-Windows-Sysmon' && r.EventID === 1)).toBe(true)
  }, 90_000)
})

describe('mail authentication', () => {
  const pol = (domain: string, p: Partial<MailDomainPolicy>): MailDomainPolicy => ({
    domain,
    spf: true,
    dkim: true,
    dmarc: 'reject',
    ips: ['198.51.100.25'],
    ...p,
  })
  const nk = pol('noordkabel.example', {})
  const partner = pol('partner.example', { dmarc: 'none', ips: ['192.0.2.10'] })
  const noDmarc = pol('nodmarc.example', { dmarc: null, ips: ['192.0.2.20'] })
  const cases: [
    string,
    Parameters<typeof evaluateMailAuth>[0],
    Partial<ReturnType<typeof evaluateMailAuth>>,
  ][] = [
    [
      'own domain from own IP, signed',
      {
        mailFromPolicy: nk,
        mailFromDomain: nk.domain,
        fromPolicy: nk,
        fromDomain: nk.domain,
        senderIp: '198.51.100.25',
        dkimDomain: nk.domain,
        dkimPolicy: nk,
      },
      { SPF: 'pass', DKIM: 'pass', DMARC: 'pass', CompAuth: 'pass' },
    ],
    [
      'spoof of own domain from the internet, unsigned',
      {
        mailFromPolicy: nk,
        mailFromDomain: nk.domain,
        fromPolicy: nk,
        fromDomain: nk.domain,
        senderIp: '203.0.113.9',
        dkimDomain: null,
      },
      { SPF: 'fail', DKIM: 'none', DMARC: 'fail', CompAuth: 'fail', Reason: '000' },
    ],
    [
      'spoof of own domain with a foreign MAIL FROM',
      {
        mailFromPolicy: undefined,
        mailFromDomain: 'bulk-sender.example',
        fromPolicy: nk,
        fromDomain: nk.domain,
        senderIp: '203.0.113.9',
        dkimDomain: null,
      },
      { SPF: 'none', DKIM: 'none', DMARC: 'fail', CompAuth: 'fail' },
    ],
    [
      'partner with p=none from its listed IP',
      {
        mailFromPolicy: partner,
        mailFromDomain: partner.domain,
        fromPolicy: partner,
        fromDomain: partner.domain,
        senderIp: '192.0.2.10',
        dkimDomain: partner.domain,
        dkimPolicy: partner,
      },
      { SPF: 'pass', DKIM: 'pass', DMARC: 'pass', CompAuth: 'pass' },
    ],
    [
      'partner with p=none from a wrong IP, unsigned',
      {
        mailFromPolicy: partner,
        mailFromDomain: partner.domain,
        fromPolicy: partner,
        fromDomain: partner.domain,
        senderIp: '203.0.113.50',
        dkimDomain: null,
      },
      { SPF: 'softfail', DKIM: 'none', DMARC: 'fail', CompAuth: 'fail', Reason: '001' },
    ],
    [
      'forwarded mail: SPF breaks, DKIM survives',
      {
        mailFromPolicy: partner,
        mailFromDomain: partner.domain,
        fromPolicy: partner,
        fromDomain: partner.domain,
        senderIp: '203.0.113.50',
        dkimDomain: partner.domain,
        dkimPolicy: partner,
      },
      { SPF: 'softfail', DKIM: 'pass', DMARC: 'pass', CompAuth: 'pass' },
    ],
    [
      'mailing list: body changed, DKIM breaks, SPF of the list passes but is not aligned',
      {
        mailFromPolicy: pol('list.example', { ips: ['192.0.2.99'], dmarc: 'none' }),
        mailFromDomain: 'list.example',
        fromPolicy: partner,
        fromDomain: partner.domain,
        senderIp: '192.0.2.99',
        dkimDomain: partner.domain,
        dkimPolicy: partner,
        dkimBroken: true,
      },
      { SPF: 'pass', DKIM: 'fail', DMARC: 'fail', CompAuth: 'fail' },
    ],
    [
      'no DMARC record, SPF aligned',
      {
        mailFromPolicy: noDmarc,
        mailFromDomain: noDmarc.domain,
        fromPolicy: noDmarc,
        fromDomain: noDmarc.domain,
        senderIp: '192.0.2.20',
        dkimDomain: null,
      },
      { SPF: 'pass', DKIM: 'none', DMARC: 'bestguesspass', CompAuth: 'pass', Reason: '109' },
    ],
    [
      'no DMARC record, authenticated but not aligned',
      {
        mailFromPolicy: pol('esp.example', { ips: ['192.0.2.77'] }),
        mailFromDomain: 'esp.example',
        fromPolicy: noDmarc,
        fromDomain: noDmarc.domain,
        senderIp: '192.0.2.77',
        dkimDomain: 'esp.example',
        dkimPolicy: pol('esp.example', {}),
      },
      { SPF: 'pass', DKIM: 'pass', DMARC: 'none', CompAuth: 'softpass', Reason: '601' },
    ],
    [
      'nothing published anywhere',
      {
        mailFromPolicy: undefined,
        mailFromDomain: 'random.example',
        fromPolicy: undefined,
        fromDomain: 'random.example',
        senderIp: '203.0.113.1',
        dkimDomain: null,
      },
      { SPF: 'none', DKIM: 'none', DMARC: 'none', CompAuth: 'none' },
    ],
    [
      'subdomain alignment is relaxed',
      {
        mailFromPolicy: pol('bounce.partner.example', { ips: ['192.0.2.10'], dmarc: null }),
        mailFromDomain: 'bounce.partner.example',
        fromPolicy: partner,
        fromDomain: partner.domain,
        senderIp: '192.0.2.10',
        dkimDomain: null,
      },
      { SPF: 'pass', DMARC: 'pass', CompAuth: 'pass' },
    ],
  ]
  for (const [name, input, expected] of cases) {
    it(name, () => {
      expect(evaluateMailAuth(input)).toMatchObject(expected)
    })
  }
})

describe('telco tables', () => {
  it('every CRM SIM swap gets a SimChange row for the same number within five minutes', () => {
    const ds = build('swap', { fullHistoryHours: 24, thinHistoryDays: 0, density: 1 })
    ds.ensureAll()
    const crm = ds.table('CrmAudit_CL').rows.filter((r) => r.Action === 'SimSwap')
    const sim = ds.table('SimChange_CL').rows.filter((r) => r.ChangeType === 'SimSwap')
    expect(crm.length).toBeGreaterThan(5)
    for (const c of crm) {
      const match = sim.find(
        (s) =>
          s.Msisdn === c.Msisdn &&
          Math.abs((s.TimeGenerated as number) - (c.TimeGenerated as number)) < 5 * 60_000 + 41_000,
      )
      expect(match, `${c.Msisdn} ${c.AgentId}`).toBeTruthy()
    }
    // Swaps per day within a plausible band for 50,000 customers.
    const perDay = sim.length / ((ds.rangeEnd - ds.rangeStart) / (24 * HOUR))
    expect(perDay).toBeGreaterThan(4)
    expect(perDay).toBeLessThan(40)
  }, 90_000)

  it('phone and store agents verify, the portal verifies by login', () => {
    const ds = build('verify')
    ds.ensureAll()
    const rows = ds.table('CrmAudit_CL').rows
    expect(
      rows
        .filter((r) => r.Channel === 'portal')
        .every((r) => r.VerificationMethod === 'PortalLogin'),
    ).toBe(true)
    expect(rows.some((r) => r.Channel === 'store' && r.VerificationMethod === 'IDDocument')).toBe(
      true,
    )
  }, 60_000)
})

describe('the fat-finger decoy fits the hour', () => {
  const decoy = (shiftStart: number) => {
    const ds = new Dataset({ seed: 'fat', shiftStart, ...small })
    ds.ensure(shiftStart + 3 * HOUR)
    const label = ds.truth.find((t) => t.id === 'decoy:fat-finger')!
    const upn = String(label.pointers[0].value)
    return { label, e: ds.world.employeeByUpn.get(upn)! }
  }

  it('at night it is someone on the night shift, with a password changed that night', () => {
    // Tuesday 23:00 Amsterdam
    const { label, e } = decoy(Date.UTC(2026, 11, 8, 22, 0, 0))
    expect(e.role).toBe('NOC-operator')
    expect(e.lastPasswordChange).toBeLessThan(label.at!)
    expect(label.at! - e.lastPasswordChange).toBeLessThanOrEqual(4 * HOUR)
    expect(label.explanation).toMatch(/nachtdienst/)
  })

  it('in the day it is an office worker who changed the password this morning', () => {
    const { label, e } = decoy(SHIFT)
    expect(e.lastPasswordChange).toBeLessThan(label.at!)
    expect(label.at! - e.lastPasswordChange).toBeLessThan(12 * HOUR)
    expect(label.explanation).toMatch(/vanochtend/)
  })
})

describe('rules, decoys and truth', () => {
  it('places six decoys, fires the scanner rule with a noise label, and closes old incidents', () => {
    const ds = build('truth', { fullHistoryHours: 24, thinHistoryDays: 1, density: 0.6 })
    ds.ensureAll()
    const decoys = ds.truth.filter((t) => t.kind === 'decoy')
    expect(decoys.map((d) => d.id).sort()).toEqual([
      'decoy:fat-finger',
      'decoy:marketing-mail',
      'decoy:mfa-registration',
      'decoy:night-admin',
      'decoy:scanner',
      'decoy:stale-monitoring',
    ])
    const alerts = ds.table('SecurityAlert').rows
    expect(alerts.some((a) => a.AlertType === 'NK-003')).toBe(true)
    expect(ds.truth.some((t) => t.kind === 'rule-noise' && t.id.includes('NK-003'))).toBe(true)
    const incidents = ds.table('SecurityIncident').rows
    const closed = incidents.filter((i) => i.Status === 'Closed')
    expect(closed.length).toBeGreaterThan(0)
    for (const c of closed) {
      expect((c.ClosedTime as number) < ds.shiftStart).toBe(true)
      expect(c.Classification).not.toBe('')
    }
    // Every incident number has a creation row with Status New.
    const numbers = new Set(incidents.map((i) => i.IncidentNumber))
    for (const n of numbers)
      expect(incidents.some((i) => i.IncidentNumber === n && i.Status === 'New')).toBe(true)
  }, 90_000)

  it('exposes the KQL text and MITRE fields of every rule', () => {
    const ds = build('rules')
    for (const r of ds.rules) {
      expect(r.query).toContain('TimeGenerated > ago(')
      expect(r.tactics.length).toBeGreaterThan(0)
      expect(r.techniques[0]).toMatch(/^T\d{4}/)
    }
  })

  it('runs every query of the KQL cheat sheet', () => {
    const ds = build('cheatsheet')
    const now = SHIFT + 2 * 3600_000
    ds.ensure(now)
    const upn = ds.world.employees[0].upn
    // watchlists come with a session, not with a bare dataset
    for (const q of KQL_CHEATSHEET.filter((x) => x.table !== 'Watchlist')) {
      const text = q.query
        .replace(/<upn>/g, upn)
        .replace(/<afzender>/g, 'info@kabelgroothandel.example')
      const result = runQuery(text, {
        dataset: ds,
        now,
        timeRange: { from: now - 24 * 3600_000, to: now },
      })
      expect(result.columns.length, q.title).toBeGreaterThan(0)
    }
    // a correctness check on a full dataset, not a timing check: room for a busy machine
  }, 30_000)

  it('runs the KQL of every rule in the engine, the way "Open query in Logs" does', () => {
    const ds = build('rules')
    const now = SHIFT + 2 * 3600_000
    ds.ensure(now)
    for (const r of ds.rules) {
      const result = runQuery(r.query, {
        dataset: ds,
        now,
        timeRange: { from: now - 4 * 3600_000, to: now },
      })
      expect(result.columns.length, r.id).toBeGreaterThan(0)
    }
  })
})

describe('watchlists and the time picker', () => {
  it('_GetWatchlist ignores the time range, like Sentinel', () => {
    const ds = build('watchlist-range')
    const now = SHIFT + 30 * 60_000
    ds.ensure(now)
    const r = runQuery(`_GetWatchlist('Admins') | take 3`, {
      dataset: ds,
      now,
      timeRange: { from: now - 3600_000, to: now },
    })
    expect(r.rows.length).toBeGreaterThan(0)
    // the raw table still follows the picker
    const raw = runQuery(`Watchlist | count`, {
      dataset: ds,
      now,
      timeRange: { from: now - 3600_000, to: now },
    })
    expect(Number(raw.rows[0].Count)).toBe(0)
  })

  it('DnsEvents carries ResultCode 3 for a Name Error and 0 for Success', () => {
    const ds = build('dns-code')
    const rows = ds.rows('DnsEvents', ds.shiftStart - 3600_000, ds.shiftStart)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(r.ResultCode).toBe(r.Result === 'Name Error' ? 3 : 0)
  })
})

describe('call-centre desks', () => {
  it('an agent works from one desk IP per day', () => {
    const ds = build('desks', { fullHistoryHours: 24, thinHistoryDays: 0, density: 1 })
    ds.ensureAll()
    const ips = new Map<string, Set<string>>()
    for (const r of ds.table('CrmAudit_CL').rows) {
      if (r.AgentRole !== 'callcenter') continue
      const key = `${r.AgentId}:${Math.floor(Number(r.TimeGenerated) / 86_400_000)}`
      if (!ips.has(key)) ips.set(key, new Set())
      ips.get(key)!.add(String(r.SourceIp))
    }
    expect(ips.size).toBeGreaterThan(3)
    for (const [key, set] of ips) expect(set.size, key).toBe(1)
  }, 60_000)
})

describe('alert grouping after the analyst acted', () => {
  it('opens a new incident after a close, and keeps owner and status of an assigned one', () => {
    const ds = build('grouping', { fullHistoryHours: 1, thinHistoryDays: 0 })
    const rule = ds.rules[0]
    const m = (min: number) => ds.shiftStart + min * 60_000
    const alert = (min: number) => ({
      table: 'SecurityEvent',
      compromisedEntity: 'grouping-test-host',
      entities: [{ Type: 'host', HostName: 'grouping-test-host' }],
      startTime: m(min - 5),
      endTime: m(min - 1),
    })
    const latest = (n: number) =>
      ds
        .table('SecurityIncident')
        .rows.filter((r) => r.IncidentNumber === n)
        .reduce((a, b) => (Number(b.LastModifiedTime) >= Number(a.LastModifiedTime) ? b : a))
    const numbers = () =>
      new Set(
        ds
          .table('SecurityIncident')
          .rows.filter((r) => String(r.AlertIds).length && r.Title === rule.name)
          .map((r) => r.IncidentNumber as number),
      )
    const before = numbers()
    ds.raiseAlert(rule, alert(10), m(10))
    const first = [...numbers()].find((n) => !before.has(n))!
    expect(first).toBeDefined()
    // the analyst closes it, the way the portal writes a row
    ds.injectRaw('SecurityIncident', {
      ...latest(first),
      TimeGenerated: m(20),
      _IngestionTime: m(20),
      LastModifiedTime: m(20),
      Status: 'Closed',
      ClosedTime: m(20),
      Classification: 'BenignPositive',
    })
    ds.raiseAlert(rule, alert(40), m(40))
    expect(latest(first).Status).toBe('Closed')
    const second = [...numbers()].find((n) => !before.has(n) && n !== first)!
    expect(second).toBeDefined()
    // the analyst picks up the new one
    const owner = { assignedTo: 'Robin Smit', userPrincipalName: 'robin.smit@noordkabel.example' }
    ds.injectRaw('SecurityIncident', {
      ...latest(second),
      TimeGenerated: m(50),
      _IngestionTime: m(50),
      LastModifiedTime: m(50),
      Status: 'Active',
      Owner: owner,
    })
    ds.raiseAlert(rule, alert(70), m(70))
    const now = latest(second)
    expect(now.Status).toBe('Active')
    expect(now.Owner).toEqual(owner)
    expect((now.AlertIds as string[]).length).toBe(2)
  })

  it('also fixes rows the generator wrote ahead of the clock', () => {
    const ds = build('grouping-ahead', { fullHistoryHours: 1, thinHistoryDays: 0 })
    const rule = ds.rules[0]
    const m = (min: number) => ds.shiftStart + min * 60_000
    const alert = (min: number, entity: string) => ({
      table: 'SecurityEvent',
      compromisedEntity: entity,
      entities: [{ Type: 'host', HostName: entity }],
      startTime: m(min - 5),
      endTime: m(min - 1),
    })
    const rowsOf = (entity: string) =>
      ds.table('SecurityIncident').rows.filter((r) => {
        const ids = new Set(r.AlertIds as string[])
        return ds
          .table('SecurityAlert')
          .rows.some((a) => a.CompromisedEntity === entity && ids.has(String(a.SystemAlertId)))
      })
    const latest = (rows: ReturnType<typeof rowsOf>, n: number) =>
      rows
        .filter((r) => r.IncidentNumber === n)
        .reduce((a, b) => (Number(b.LastModifiedTime) >= Number(a.LastModifiedTime) ? b : a))
    // both alerts exist before the analyst acts, as with the first hour of a shift
    ds.raiseAlert(rule, alert(10, 'ahead-closed'), m(10))
    ds.raiseAlert(rule, alert(70, 'ahead-closed'), m(70))
    ds.raiseAlert(rule, alert(11, 'ahead-owned'), m(11))
    ds.raiseAlert(rule, alert(71, 'ahead-owned'), m(71))
    const closed = rowsOf('ahead-closed')[0]
    const n1 = closed.IncidentNumber as number
    ds.injectRaw('SecurityIncident', {
      ...closed,
      TimeGenerated: m(20),
      _IngestionTime: m(20),
      LastModifiedTime: m(20),
      Status: 'Closed',
      ClosedTime: m(20),
    })
    const after = rowsOf('ahead-closed')
    expect(latest(after, n1).Status).toBe('Closed')
    const others = new Set(after.map((r) => r.IncidentNumber as number).filter((n) => n !== n1))
    expect(others.size).toBe(1)
    const n2 = [...others][0]
    expect(latest(after, n2).Status).toBe('New')
    expect((latest(after, n2).AlertIds as string[]).length).toBe(1)

    const owned = rowsOf('ahead-owned')[0]
    const owner = { assignedTo: 'Robin Smit', userPrincipalName: 'robin.smit@noordkabel.example' }
    ds.injectRaw('SecurityIncident', {
      ...owned,
      TimeGenerated: m(20),
      _IngestionTime: m(20),
      LastModifiedTime: m(20),
      Status: 'Active',
      Owner: owner,
    })
    const o = latest(rowsOf('ahead-owned'), owned.IncidentNumber as number)
    expect(o.Status).toBe('Active')
    expect(o.Owner).toEqual(owner)
    expect((o.AlertIds as string[]).length).toBe(2)
  })
})

describe('injection and timing', () => {
  it('stamps injected rows with the table skew and lets a shift override timing', () => {
    const ds = build('inject')
    const at = ds.shiftStart + 10 * 60_000
    const row = ds.inject('CommonSecurityLog', at, {
      DeviceVendor: 'Palo Alto Networks',
      Activity: 'TRAFFIC',
    })
    expect(row.TimeGenerated).toBe(at + ds.timing.CommonSecurityLog.skewMs)
    expect(row._IngestionTime as number).toBeGreaterThan(at)
    ds.setTiming('SimChange_CL', { skewMs: -3600_000, delayMeanMs: 40 * 60_000, delaySdMs: 1000 })
    const late = ds.inject('SimChange_CL', at, { Msisdn: '+31600000000' })
    expect(late.TimeGenerated).toBe(at - 3600_000)
    expect((late._IngestionTime as number) - at).toBeGreaterThan(35 * 60_000)
  })

  it('generates the full history and the first shift hour at density 1 within budget', () => {
    const ds = new Dataset({ seed: 'perf', shiftStart: SHIFT })
    const t0 = performance.now()
    ds.ensure(ds.shiftStart + HOUR)
    const ms = performance.now() - t0
    const stats = ds.stats()
    expect(stats.total).toBeGreaterThan(150_000)
    expect(ms).toBeLessThan(8000)
    // union over every table across the whole week: the target is 3 s in the browser
    // (scripts/union-timing.ts); the margin here is for a test runner under load
    const u0 = performance.now()
    const r = runQuery(
      'union withsource=Tbl * | where TimeGenerated > ago(7d) | summarize count() by Tbl',
      {
        dataset: ds,
        now: ds.shiftStart + HOUR,
      },
    )
    expect(r.rows.length).toBeGreaterThan(15)
    expect(performance.now() - u0).toBeLessThan(6000)
  }, 60_000)
})

describe('estate DNS, Sysmon beyond 1 and 3, agent notes', () => {
  const ds = build('infra')
  const now = SHIFT + 2 * HOUR
  ds.ensure(now)
  const q = (text: string) =>
    runQuery(text, { dataset: ds, now, timeRange: { from: now - 24 * HOUR, to: now } }).rows

  it('domain members find a DC by SRV, the collector reverse-resolves its senders, the gateway checks SPF and DMARC', () => {
    const types = q(`DnsEvents | summarize n = count() by QueryType`)
    const n = (t: string) => Number(types.find((r) => r.QueryType === t)?.n ?? 0)
    expect(n('SRV')).toBeGreaterThan(50)
    expect(n('PTR')).toBeGreaterThan(5)
    expect(n('TXT')).toBeGreaterThan(20)
    // the DC locator records exist; they never answer Name Error
    expect(q(`DnsEvents | where QueryType == "SRV" and Result != "Success" | count`)[0].Count).toBe(
      0,
    )
    expect(
      q(`DnsEvents | where QueryType == "PTR" | distinct ClientIP`).map((r) => r.ClientIP),
    ).toEqual([ds.world.hostByName.get('LNX-LOG01')!.ip])
    // a sender without DMARC: the _dmarc lookup fails, the SPF lookup does not
    const without = [...ds.world.mailDomains.values()]
      .filter((d) => d.dmarc === null)
      .map((d) => d.domain)
    const dmarc = q(
      `DnsEvents | where QueryType == "TXT" and Name startswith "_dmarc." | project Name, Result`,
    )
    for (const r of dmarc) {
      const domain = String(r.Name).slice('_dmarc.'.length)
      expect(r.Result, domain).toBe(without.includes(domain) ? 'Name Error' : 'Success')
    }
    // and the gateway stays far below the NXDOMAIN rule
    const mx = ds.world.hostByName.get('MX-01')!.ip
    expect(
      ds
        .table('SecurityAlert')
        .rows.some(
          (a) =>
            a.AlertName === 'Excessive NXDOMAIN from single host' && JSON.stringify(a).includes(mx),
        ),
    ).toBe(false)
  })

  it('writes Sysmon 11, 13 and 22 with the schema field names, readable with parse', () => {
    const ids = q(
      `Event | where Source == "Microsoft-Windows-Sysmon" | summarize n = count() by EventID`,
    )
    for (const id of [1, 3, 11, 13, 22])
      expect(
        ids.some((r) => r.EventID === id),
        String(id),
      ).toBe(true)
    const files = q(
      `Event | where Source == "Microsoft-Windows-Sysmon" and EventID == 11 | parse EventData with * 'Name="Image">' Image '<' * 'Name="TargetFilename">' TargetFilename '<' * | where isnotempty(TargetFilename) | take 5`,
    )
    expect(files.length).toBe(5)
    const reg = q(
      `Event | where EventID == 13 | parse EventData with * 'Name="EventType">' EventType '<' * 'Name="TargetObject">' TargetObject '<' * 'Name="Details">' Details '<' * | take 5`,
    )
    expect(
      reg.every((r) => r.EventType === 'SetValue' && String(r.TargetObject).startsWith('HK')),
    ).toBe(true)
    const dns = q(
      `Event | where EventID == 22 | parse EventData with * 'Name="QueryName">' QueryName '<' * 'Name="QueryStatus">' QueryStatus '<' * | take 5`,
    )
    expect(dns.every((r) => String(r.QueryName).includes('.') && r.QueryStatus === '0')).toBe(true)
  })

  it('writes Sysmon 7, 10 and 12: lsass is opened by Defender and the sensor with a query mask only', () => {
    const access = q(
      `Event | where EventID == 10 | parse EventData with * 'Name="SourceImage">' SourceImage '<' * 'Name="TargetImage">' TargetImage '<' * 'Name="GrantedAccess">' GrantedAccess '<' * | summarize n = count() by SourceImage, TargetImage, GrantedAccess`,
    )
    expect(access.length).toBeGreaterThan(0)
    for (const r of access) {
      expect(String(r.TargetImage)).toMatch(/lsass\.exe$/)
      expect(String(r.SourceImage)).toMatch(/(MsMpEng|MsSense)\.exe$/)
      expect(['0x1000', '0x1400']).toContain(r.GrantedAccess)
    }
    const loads = q(
      `Event | where EventID == 7 | parse EventData with * 'Name="Image">' Image '<' * 'Name="ImageLoaded">' ImageLoaded '<' * | summarize n = count() by Image, ImageLoaded`,
    )
    for (const r of loads) {
      expect(String(r.Image)).toMatch(/WerFault\.exe$/)
      expect(String(r.ImageLoaded)).toMatch(/(dbghelp|dbgcore)\.dll$/)
    }
    // every key the servicing stack creates, it deletes again
    const keys = q(
      `Event | where EventID == 12 | parse EventData with * 'Name="EventType">' EventType '<' * 'Name="TargetObject">' TargetObject '<' * | summarize kinds = make_set(EventType) by TargetObject`,
    )
    for (const r of keys)
      expect([...(r.kinds as string[])].sort()).toEqual(['CreateKey', 'DeleteKey'])
  })

  it('Linux hosts write no Windows events: no SecurityEvent, no Windows event log', () => {
    const linux = new Set(
      ds.world.hosts.filter((h) => !h.os.startsWith('Windows')).map((h) => h.fqdn),
    )
    expect(linux.size).toBeGreaterThan(5)
    for (const table of ['SecurityEvent', 'Event'])
      for (const r of ds.table(table).rows)
        expect(
          linux.has(String(r.Computer)),
          `${table} ${String(r.Source)} ${String(r.EventID)} ${String(r.Computer)}`,
        ).toBe(false)
  })

  it('stale credentials fail in a steady rhythm, from the same source to the same target', () => {
    const week = build('stale', { fullHistoryHours: 48, thinHistoryDays: 2 })
    const end = SHIFT + HOUR
    week.ensure(end)
    const pairs = stalePairs(week.world)
    expect(pairs.length).toBe(2)
    for (const p of pairs) {
      const times = week
        .table('SecurityEvent')
        .rows.filter(
          (r) =>
            r.EventID === 4625 &&
            r.TargetUserName === p.account &&
            r.Computer === p.target.fqdn &&
            r.IpAddress === p.source.ip,
        )
        .map((r) => Number(r.TimeGenerated))
        .sort((a, b) => a - b)
      // the service account tries all week, also in the thin history
      if (!p.officeHours) expect(times[0]).toBeLessThan(end - 3 * 24 * HOUR)
      expect(times.length).toBeGreaterThan(20)
      // inside one run of tries the gap is the rhythm, give or take the jitter
      const gaps = times.slice(1).map((t, i) => t - times[i])
      const inRun = gaps.filter((g) => g < 2 * p.every * 60_000)
      expect(inRun.length).toBeGreaterThan(10)
      for (const g of inRun) expect(Math.abs(g - p.every * 60_000)).toBeLessThan(30_000)
    }
    // below the brute-force rule: never 20 from one source in an hour
    const perHour = new Map<string, number>()
    for (const r of week.table('SecurityEvent').rows)
      if (r.EventID === 4625) {
        const k = `${String(r.IpAddress)}#${Math.floor(Number(r.TimeGenerated) / HOUR)}`
        perHour.set(k, (perHour.get(k) ?? 0) + 1)
      }
    for (const p of pairs)
      for (const [k, n] of perHour) if (k.startsWith(`${p.source.ip}#`)) expect(n).toBeLessThan(20)
  })

  it('adds no alert for the lsass access of Defender and the sensor, or for stale credentials', () => {
    const plain = build('infra', {
      sources: DEFAULT_SOURCES.filter(
        (s) => s.name !== 'sysmon-access' && s.name !== 'stale-credentials',
      ),
    })
    plain.ensure(now)
    // a fresh copy with every source: the shared one above has had queries run on it
    const full = build('infra')
    full.ensure(now)
    const names = (d: typeof ds) =>
      d
        .table('SecurityAlert')
        .rows.map((a) => `${String(a.AlertName)} @ ${String(a.CompromisedEntity)}`)
        .sort()
    const before = names(plain)
    const extra = names(full).filter((n) => {
      const i = before.indexOf(n)
      if (i < 0) return true
      before.splice(i, 1)
      return false
    })
    expect(extra).toEqual([])
    expect(before).toEqual([])
  })
})

describe('agent notes', () => {
  const text =
    'Beller noemt zich Sam de Vries, Finance, en is het wachtwoord vergeten. Verificatie met een sms-code naar het zakelijke nummer +31612345678: geslaagd. Tijdelijk wachtwoord ingesteld, wijzigen bij de eerste aanmelding.'
  it('are messy, the same per seed, different across seeds, and keep names and numbers', () => {
    const notes = ['a', 'b', 'c', 'd', 'e', 'f'].map((s) => util.scribble(new Rng(s), text))
    expect(util.scribble(new Rng('a'), text)).toBe(notes[0])
    expect(new Set(notes).size).toBeGreaterThan(3)
    expect(notes.filter((n) => n === text)).toEqual([])
    for (const n of notes) {
      expect(n).toContain('Sam de Vries')
      expect(n).toContain('+31612345678')
    }
  })
})
