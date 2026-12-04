// Entity pages: what the portal shows for an account, a host or an IP, read
// through the same KQL engine the player uses, so the page never knows more
// than the logs do.
import type { Dataset, Employee, Host } from '../engine/generator'
import { runQuery, type QueryResult } from '../engine/kql'
import type { EntityRef } from './model'

export interface EntitySummary {
  ref: EntityRef
  first: number | null
  last: number | null
  events: number
  facts: [string, string][]
  watchlists: string[]
  employee: Employee | null
  host: Host | null
  tables: { title: string; result: QueryResult; query: string }[]
}

function q(ds: Dataset, now: number, text: string): QueryResult {
  try {
    return runQuery(text, { dataset: ds, now, maxRows: 2000 })
  } catch {
    return {
      columns: [],
      rows: [],
      truncated: false,
      totalRows: 0,
      render: null,
      stats: { elapsedMs: 0, rowsScanned: 0, tables: [] },
      warnings: [],
    } as unknown as QueryResult
  }
}

function esc(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function entitySummary(ds: Dataset, ref: EntityRef, now: number): EntitySummary {
  const w = ds.world
  const value = ref.value.trim()
  const facts: [string, string][] = []
  const watchlists: string[] = []
  for (const [alias, items] of Object.entries(w.watchlists))
    if (items.some((i) => i.toLowerCase() === value.toLowerCase())) watchlists.push(alias)
  let employee: Employee | null = null
  let host: Host | null = null
  const tables: EntitySummary['tables'] = []
  let first: number | null = null
  let last: number | null = null
  let events = 0
  const span = (r: QueryResult) => {
    const row = r.rows[0]
    if (!row) return
    const f = row.First as number | null
    const l = row.Last as number | null
    const n = Number(row.Events ?? 0)
    if (f) first = first === null ? f : Math.min(first, f)
    if (l) last = last === null ? l : Math.max(last, l)
    events += n
  }

  if (ref.kind === 'account') {
    const upn = value.includes('@') ? value : `${value}@noordkabel.example`
    const sam = value.split('@')[0]
    employee =
      w.employeeByUpn.get(upn.toLowerCase()) ??
      w.employees.find(
        (e) => e.samAccountName === sam || e.adminAccount === sam || e.upn === upn,
      ) ??
      null
    if (employee) {
      facts.push(
        ['Display name', employee.displayName],
        ['UPN', employee.upn],
        ['Object ID', employee.objectId],
        ['Afdeling', employee.department],
        ['Functie', employee.role],
        ['Locatie', employee.site],
        [
          'Werktijden',
          `${String(employee.workStart).padStart(2, '0')}:00 tot ${String(employee.workEnd).padStart(2, '0')}:00`,
        ],
        ['Apparaat', employee.deviceName],
        ['MFA', employee.mfaMethods.join(', ') || 'geen'],
        ['Admin-account', employee.adminAccount ?? 'geen'],
        [
          'Wachtwoord gewijzigd',
          `${new Date(employee.lastPasswordChange).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        ],
        ['VPN-gebruiker', employee.usesVpn ? 'ja' : 'nee'],
      )
    } else if (w.serviceAccounts.includes(sam)) {
      facts.push(['Type', 'Service account'], ['Eigenaar', 'Platform team'])
    } else {
      facts.push(['Entra ID', 'Geen object gevonden met deze naam'])
    }
    const signins = q(
      ds,
      now,
      `SigninLogs | where UserPrincipalName =~ "${esc(upn)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated), Failures = countif(ResultType != "0"), Ips = dcount(IPAddress)`,
    )
    span(signins)
    const sr = signins.rows[0]
    if (sr)
      facts.push([
        'Aanmeldingen in bereik',
        `${sr.Events}, waarvan ${sr.Failures} mislukt, ${sr.Ips} IP-adressen`,
      ])
    const sec = q(
      ds,
      now,
      `SecurityEvent | where Account =~ "${esc(sam)}" or TargetUserName =~ "${esc(sam)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated)`,
    )
    span(sec)
    tables.push({
      title: 'Laatste aanmeldingen (SigninLogs)',
      query: `SigninLogs\n| where UserPrincipalName =~ "${esc(upn)}"\n| project TimeGenerated, ResultType, ResultDescription, IPAddress, Location, AppDisplayName, UserAgent\n| sort by TimeGenerated desc\n| take 50`,
      result: q(
        ds,
        now,
        `SigninLogs | where UserPrincipalName =~ "${esc(upn)}" | project TimeGenerated, ResultType, IPAddress, Location, AppDisplayName | sort by TimeGenerated desc | take 8`,
      ),
    })
    tables.push({
      title: 'Windows-aanmeldingen per host (SecurityEvent 4624)',
      query: `SecurityEvent\n| where EventID == 4624 and (Account =~ "${esc(sam)}" or TargetUserName =~ "${esc(sam)}")\n| summarize Logons = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by Computer, LogonType\n| sort by Last desc`,
      result: q(
        ds,
        now,
        `SecurityEvent | where EventID == 4624 and (Account =~ "${esc(sam)}" or TargetUserName =~ "${esc(sam)}") | summarize Logons = count(), Last = max(TimeGenerated) by Computer, LogonType | sort by Last desc | take 8`,
      ),
    })
  } else if (ref.kind === 'host') {
    const name = value.split('.')[0].toUpperCase()
    host =
      w.hostByName.get(name) ??
      w.hosts.find(
        (h) => h.name.toUpperCase() === name || h.fqdn.toUpperCase() === value.toUpperCase(),
      ) ??
      null
    if (host) {
      facts.push(
        ['FQDN', host.fqdn],
        ['Rol', host.role],
        ['IP', host.ip],
        ['OS', host.os],
        ['Locatie', host.site],
        ['Eigenaar', host.owner],
        ['In CMDB', host.cmdbPresent ? 'ja' : 'nee, niet geregistreerd'],
        ['EDR-agent', host.edrAgent ? 'ja' : 'nee'],
        ['Sysmon', host.sysmon ? 'ja' : 'nee'],
        ['Security-log', host.securityLog ? 'ja' : 'nee'],
      )
    } else {
      facts.push(['CMDB', 'Geen host met deze naam'])
    }
    const sec = q(
      ds,
      now,
      `SecurityEvent | where Computer startswith "${esc(name)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated), Accounts = dcount(Account)`,
    )
    span(sec)
    const r = sec.rows[0]
    if (r)
      facts.push(['SecurityEvent in bereik', `${r.Events} gebeurtenissen, ${r.Accounts} accounts`])
    tables.push({
      title: 'Accounts op deze host (4624)',
      query: `SecurityEvent\n| where Computer startswith "${esc(name)}" and EventID == 4624\n| summarize Logons = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by TargetUserName, LogonType, IpAddress\n| sort by Last desc`,
      result: q(
        ds,
        now,
        `SecurityEvent | where Computer startswith "${esc(name)}" and EventID == 4624 | summarize Logons = count(), Last = max(TimeGenerated) by TargetUserName, LogonType, IpAddress | sort by Last desc | take 8`,
      ),
    })
    tables.push({
      title: 'Laatste processen (4688)',
      query: `SecurityEvent\n| where Computer startswith "${esc(name)}" and EventID == 4688\n| project TimeGenerated, Account, NewProcessName, CommandLine, ParentProcessName\n| sort by TimeGenerated desc\n| take 50`,
      result: q(
        ds,
        now,
        `SecurityEvent | where Computer startswith "${esc(name)}" and EventID == 4688 | project TimeGenerated, Account, NewProcessName, CommandLine | sort by TimeGenerated desc | take 8`,
      ),
    })
    if (host) {
      const dns = q(
        ds,
        now,
        `DnsEvents | where ClientIP == "${host.ip}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated), Names = dcount(Name), Nx = countif(Result == "Name Error")`,
      )
      span(dns)
      const d = dns.rows[0]
      if (d)
        facts.push(['DNS in bereik', `${d.Events} lookups, ${d.Names} namen, ${d.Nx} NXDOMAIN`])
    }
  } else {
    const ip = value
    const inPool = w.ip.vpnPool.includes(ip)
    const egress = Object.entries(w.ip.egress).find(([, a]) => a === ip)
    const h = w.hosts.find((x) => x.ip === ip)
    const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
    facts.push(['Type', priv ? 'Intern (RFC 1918)' : 'Extern'])
    if (inPool) facts.push(['VPN-pool', 'ja, 10.60.0.0/22 (GlobalProtect)'])
    if (egress) facts.push(['Eigen uitgaand adres', egress[0]])
    if (h) {
      host = h
      facts.push(['Host', `${h.fqdn} (${h.role})`])
    }
    if (w.ip.dnsServers.includes(ip)) facts.push(['Functie', 'Interne DNS-server'])
    if (watchlists.includes('Scanners')) facts.push(['Watchlist', 'Bekende kwetsbaarheidsscanner'])
    const si = q(
      ds,
      now,
      `SigninLogs | where IPAddress == "${esc(ip)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated), Users = dcount(UserPrincipalName), Failures = countif(ResultType != "0")`,
    )
    span(si)
    const s = si.rows[0]
    if (s && Number(s.Events) > 0)
      facts.push([
        'Entra-aanmeldingen',
        `${s.Events}, ${s.Users} gebruikers, ${s.Failures} mislukt`,
      ])
    const fw = q(
      ds,
      now,
      `CommonSecurityLog | where SourceIP == "${esc(ip)}" or DestinationIP == "${esc(ip)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated)`,
    )
    span(fw)
    const sec = q(
      ds,
      now,
      `SecurityEvent | where IpAddress == "${esc(ip)}" | summarize Events = count(), First = min(TimeGenerated), Last = max(TimeGenerated)`,
    )
    span(sec)
    tables.push({
      title: 'Gebruikers vanaf dit IP (SigninLogs)',
      query: `SigninLogs\n| where IPAddress == "${esc(ip)}"\n| summarize Signins = count(), Failures = countif(ResultType != "0"), First = min(TimeGenerated), Last = max(TimeGenerated) by UserPrincipalName, Location\n| sort by Last desc`,
      result: q(
        ds,
        now,
        `SigninLogs | where IPAddress == "${esc(ip)}" | summarize Signins = count(), Failures = countif(ResultType != "0"), Last = max(TimeGenerated) by UserPrincipalName, Location | sort by Last desc | take 8`,
      ),
    })
    tables.push({
      title: 'Firewall (CommonSecurityLog)',
      query: `CommonSecurityLog\n| where SourceIP == "${esc(ip)}" or DestinationIP == "${esc(ip)}"\n| summarize Sessions = count(), Bytes = sum(SentBytes + ReceivedBytes), First = min(TimeGenerated), Last = max(TimeGenerated) by SourceIP, DestinationIP, DestinationPort, DeviceAction\n| sort by Sessions desc`,
      result: q(
        ds,
        now,
        `CommonSecurityLog | where SourceIP == "${esc(ip)}" or DestinationIP == "${esc(ip)}" | summarize Sessions = count(), Last = max(TimeGenerated) by SourceIP, DestinationIP, DestinationPort, DeviceAction | sort by Sessions desc | take 8`,
      ),
    })
  }
  return { ref, first, last, events, facts, watchlists, employee, host, tables }
}

export function guessKind(value: string): EntityRef['kind'] {
  const v = value.trim()
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return 'ip'
  if (v.includes('@') || /^adm-|^svc_/i.test(v)) return 'account'
  if (/^(ws|srv|dc|jh|fs|sql|nps|mx|fw|px|vpn|lnx|wsus)-/i.test(v) || v.includes('.nk.example'))
    return 'host'
  return 'account'
}
