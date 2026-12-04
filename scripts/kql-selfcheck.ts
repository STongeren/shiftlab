// The fifteen queries an L1 or L2 types most often in Sentinel, run against a
// generated shift. Prints the first rows of each, so a reviewer can judge the
// engine and the data at once. Usage: npm run kql
import { Dataset } from '../src/engine/generator'
import {
  KqlError,
  formatDatetime,
  formatTimespan,
  runQuery,
  type QueryResult,
} from '../src/engine/kql'

const shiftStart = Date.UTC(2026, 11, 8, 6, 0, 0) // Tuesday 07:00 Amsterdam
const now = shiftStart + 3 * 3_600_000 // three hours into the shift
const ds = new Dataset({ seed: process.argv[2] ?? 'selfcheck', shiftStart })
const t0 = performance.now()
ds.ensure(now)
console.log(
  `dataset: ${ds.stats().total.toLocaleString('en-US')} rows in ${Math.round(performance.now() - t0)} ms, now = ${formatDatetime(now)}\n`,
)

const QUERIES: [string, string][] = [
  [
    '1. Mislukte logins per account (Windows)',
    `SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4625
| summarize Failures = count(), Hosts = dcount(Computer), First = min(TimeGenerated), Last = max(TimeGenerated) by Account
| where Failures >= 3
| sort by Failures desc`,
  ],
  [
    '2. Mislukte aanmeldingen in Entra per gebruiker en reden',
    `SigninLogs
| where TimeGenerated > ago(4h)
| where ResultType != "0"
| summarize Attempts = count(), Ips = make_set(IPAddress) by UserPrincipalName, ResultType, ResultDescription
| top 10 by Attempts`,
  ],
  [
    '3. MFA-pushes per gebruiker (geweigerd of time-out)',
    `SigninLogs
| where TimeGenerated > ago(4h)
| where ResultType in ("500121", "50074", "50076", "50079")
| summarize Pushes = count(), Apps = make_set(AppDisplayName) by UserPrincipalName
| sort by Pushes desc`,
  ],
  [
    '4. Nieuwe processen per host',
    `SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4688
| summarize Processes = count(), Distinct = dcount(NewProcessName), Sample = make_set(NewProcessName, 5) by Computer
| top 10 by Processes`,
  ],
  [
    '5. Verdachte commandoregels',
    `SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4688
| where CommandLine has_any ("-enc", "-EncodedCommand", "IEX", "DownloadString", "bypass")
| project TimeGenerated, Computer, Account, CommandLine
| sort by TimeGenerated desc
| take 10`,
  ],
  [
    '6. DNS naar domeinen die in de historie niet voorkwamen (leftanti baseline)',
    `let baseline = DnsEvents
| where TimeGenerated between (ago(7d) .. ago(1d))
| distinct Name;
DnsEvents
| where TimeGenerated > ago(1h)
| where SubType == "LookupQuery"
| join kind=leftanti baseline on Name
| summarize Clients = dcount(ClientIP), Lookups = count() by Name
| top 10 by Lookups`,
  ],
  [
    '7. Mails van een afzender',
    `EmailEvents
| where TimeGenerated > ago(24h)
| where SenderFromAddress has "billing"
| project TimeGenerated, SenderFromAddress, RecipientEmailAddress, Subject, DeliveryAction, ThreatTypes
| sort by TimeGenerated desc
| take 10`,
  ],
  [
    '8. Logins buiten NL',
    `SigninLogs
| where TimeGenerated > ago(24h)
| extend Country = tostring(LocationDetails.countryOrRegion)
| where Country != "NL" and isnotempty(Country)
| summarize Signins = count(), Successes = countif(ResultType == "0"), Ips = make_set(IPAddress) by UserPrincipalName, Country
| sort by Signins desc`,
  ],
  [
    '9. Nieuw gedrag versus baseline: accounts die vandaag op een host inloggen waar ze de week ervoor niet kwamen',
    `let baseline = SecurityEvent
| where TimeGenerated between (ago(7d) .. ago(24h))
| where EventID == 4624
| distinct Account, Computer;
SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4624 and LogonType in (2, 10)
| join kind=leftanti baseline on Account, Computer
| summarize Logons = count(), First = min(TimeGenerated) by Account, Computer
| sort by First asc`,
  ],
  [
    '10. Beaconing-interval met prev en percentile',
    `CommonSecurityLog
| where TimeGenerated > ago(4h)
| where DeviceVendor == "Palo Alto Networks" and DeviceEventClassID == "end"
| where not(ipv4_is_private(DestinationIP))
| sort by SourceIP asc, DestinationIP asc, TimeGenerated asc
| extend Gap = iff(prev(SourceIP) == SourceIP and prev(DestinationIP) == DestinationIP, TimeGenerated - prev(TimeGenerated), timespan(null))
| where isnotnull(Gap)
| summarize Sessions = count(), P50 = percentile(Gap, 50), P90 = percentile(Gap, 90), Jitter = max(Gap) - min(Gap) by SourceIP, DestinationIP
| where Sessions >= 20 and Jitter < 2m
| sort by Sessions desc`,
  ],
  [
    '11. Open incidenten, huidige staat',
    `SecurityIncident
| summarize arg_max(TimeGenerated, *) by IncidentNumber
| where Status != "Closed"
| project IncidentNumber, Title, Severity, Status, Owner = tostring(Owner.assignedTo), Alerts = array_length(AlertIds), CreatedTime, LastActivityTime
| sort by Severity asc, CreatedTime desc`,
  ],
  [
    '12. Alerts met hun entiteiten',
    `SecurityAlert
| where TimeGenerated > ago(4h)
| extend E = todynamic(Entities)
| mv-expand E
| extend Type = tostring(E.Type), Value = coalesce(tostring(E.Name), tostring(E.Address), tostring(E.HostName))
| summarize Alerts = dcount(SystemAlertId), Values = make_set(Value, 5) by AlertName, Type
| sort by Alerts desc`,
  ],
  [
    '13. VPN-aanmeldingen per gebruiker en bron-IP',
    `CommonSecurityLog
| where TimeGenerated > ago(24h)
| where DeviceEventClassID == "globalprotect"
| summarize Logins = count(), Ips = make_set(SourceIP), Last = max(TimeGenerated) by SourceUserName
| sort by Logins desc
| take 10`,
  ],
  [
    '14. SIM-wissels en wie ze deed',
    `SimChange_CL
| where TimeGenerated > ago(24h)
| summarize Changes = count(), Lines = dcount(Msisdn) by AgentId, ChangeType, Channel
| sort by Changes desc`,
  ],
  [
    '15. Volume per tabel per uur',
    `union withsource=Tbl SecurityEvent, SigninLogs, CommonSecurityLog, DnsEvents, EmailEvents, Syslog
| where TimeGenerated > ago(4h)
| summarize Rows = count() by Tbl, bin(TimeGenerated, 1h)
| sort by Tbl asc, TimeGenerated asc`,
  ],
]

function cell(r: QueryResult, row: Record<string, unknown>, name: string, type: string): string {
  const v = row[name]
  if (v === null || v === undefined) return ''
  if (type === 'datetime' && typeof v === 'number') return formatDatetime(v).slice(0, 19)
  if (type === 'timespan' && typeof v === 'number') return formatTimespan(v)
  if (typeof v === 'object') return JSON.stringify(v)
  void r
  return String(v)
}

let failed = 0
for (const [title, q] of QUERIES) {
  console.log(`=== ${title}`)
  console.log(
    q
      .split('\n')
      .map((l) => `    ${l}`)
      .join('\n'),
  )
  try {
    const r = runQuery(q, { dataset: ds, now })
    console.log(
      `    -> ${r.totalRows} rows, ${r.stats.elapsedMs} ms, scanned ${r.stats.rowsScanned.toLocaleString('en-US')} rows in ${r.stats.tables.join(', ')}${r.truncated ? ' (truncated)' : ''}`,
    )
    const widths = r.columns.map((c) =>
      Math.min(
        28,
        Math.max(
          c.name.length,
          ...r.rows.slice(0, 5).map((row) => cell(r, row, c.name, c.type).length),
        ),
      ),
    )
    console.log('    ' + r.columns.map((c, i) => c.name.padEnd(widths[i])).join('  '))
    for (const row of r.rows.slice(0, 5))
      console.log(
        '    ' +
          r.columns
            .map((c, i) => cell(r, row, c.name, c.type).slice(0, widths[i]).padEnd(widths[i]))
            .join('  '),
      )
  } catch (e) {
    failed++
    if (e instanceof KqlError)
      console.log(`    -> ${e.kind} ${e.code} [${e.line},${e.column}]: ${e.message}`)
    else throw e
  }
  console.log()
}
console.log(failed ? `${failed} queries failed` : 'all queries ran')
process.exit(failed ? 1 : 0)
