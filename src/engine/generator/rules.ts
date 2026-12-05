// Analytics rules. Readable, with the KQL a real workspace would run, and a
// JavaScript evaluation over the generated rows (the KQL engine arrives later
// and will be able to run the same text). Every rule is deliberately imperfect
// somewhere: that is what the trainee is there to notice.
import { localParts } from './time'
import type { Row, Value } from './types'
import type { World } from './world'

export interface RuleView {
  hourStart: number
  hourEnd: number
  world: World
  rows(table: string, from: number, to: number): Row[]
}

export interface RuleAlert {
  table: string
  compromisedEntity: string
  entities: Record<string, Value>[]
  startTime: number
  endTime: number
  count?: number
  description?: string
  extended?: Record<string, string>
  /** Set when the rule fired on something known to be benign noise. Becomes a truth label. */
  noise?: string
  /** Another product than the SIEM's scheduled rules. */
  provider?: { productName: string; providerName: string; vendorName: string }
}

export interface Rule {
  id: string
  ruleGuid: string
  name: string
  severity: 'Informational' | 'Low' | 'Medium' | 'High'
  tactics: string[]
  techniques: string[]
  description: string
  query: string
  /** How far back the query looks, as Sentinel shows it; default one hour. */
  queryPeriod?: string
  evaluate(view: RuleView): RuleAlert[]
}

const EU = new Set([
  'NL',
  'BE',
  'DE',
  'FR',
  'LU',
  'AT',
  'ES',
  'PT',
  'IT',
  'IE',
  'DK',
  'SE',
  'FI',
  'PL',
  'CZ',
  'SK',
  'HU',
  'SI',
  'HR',
  'RO',
  'BG',
  'GR',
  'EE',
  'LV',
  'LT',
  'MT',
  'CY',
])

function account(upn: string): Record<string, Value> {
  const [name, suffix] = upn.split('@')
  return { $id: '2', Type: 'account', Name: name, UPNSuffix: suffix ?? '' }
}
function ip(address: string): Record<string, Value> {
  return { $id: '3', Type: 'ip', Address: address }
}
function host(fqdn: string): Record<string, Value> {
  const [name, ...rest] = fqdn.split('.')
  return { $id: '4', Type: 'host', HostName: name, DnsDomain: rest.join('.') }
}
function mailbox(address: string): Record<string, Value> {
  return { $id: '5', Type: 'mailbox', MailboxPrimaryAddress: address }
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    let list = m.get(k)
    if (!list) m.set(k, (list = []))
    list.push(r)
  }
  return m
}

function span(rows: Row[]): { start: number; end: number } {
  let start = Infinity
  let end = -Infinity
  for (const r of rows) {
    const t = r.TimeGenerated as number
    if (t < start) start = t
    if (t > end) end = t
  }
  return { start, end }
}

const DC_ALLOWLIST = new Set<string>(
  [
    'svchost.exe',
    'conhost.exe',
    'wmiprvse.exe',
    'MonitoringHost.exe',
    'TiWorker.exe',
    'MsMpEng.exe',
    'taskhostw.exe',
    'dllhost.exe',
    'powershell.exe',
    'cmd.exe',
    'backup-agent.exe',
    'VeeamAgent.exe',
    'w3wp.exe',
    'sqlservr.exe',
    'java.exe',
    'node.exe',
    'python.exe',
    'mmc.exe',
    'Taskmgr.exe',
    'notepad.exe',
    'dfsrs.exe',
    'ismserv.exe',
    'ntfrs.exe',
    'lsass.exe',
    'csrss.exe',
    'wininit.exe',
    'services.exe',
    'rundll32.exe',
    'msiexec.exe',
  ].map((x) => x.toLowerCase()),
)

export const ALL_RULES: Rule[] = [
  {
    id: 'NK-001',
    ruleGuid: '7a1f0b7e-0001-4c1e-9d2a-000000000001',
    name: 'Sign-in from outside the EU',
    severity: 'Medium',
    tactics: ['InitialAccess'],
    techniques: ['T1078'],
    description:
      'A successful interactive sign-in came from a country outside the EU. Noordkabel has no staff abroad; travel is announced to the SOC.',
    query: `SigninLogs
| where TimeGenerated > ago(1h)
| where ResultType == "0"
| where Location !in ("NL","BE","DE","FR","LU","AT","ES","PT","IT","IE","DK","SE","FI","PL","CZ","SK","HU","SI","HR","RO","BG","GR","EE","LV","LT","MT","CY")
| project TimeGenerated, UserPrincipalName, IPAddress, Location, AppDisplayName, UserAgent`,
    evaluate(v) {
      const rows = v
        .rows('SigninLogs', v.hourStart, v.hourEnd)
        .filter((r) => r.ResultType === '0' && !EU.has(r.Location as string))
      return [...groupBy(rows, (r) => r.UserPrincipalName as string)].map(([upn, list]) => {
        const s = span(list)
        return {
          table: 'SigninLogs',
          compromisedEntity: upn,
          entities: [account(upn), ip(list[0].IPAddress as string)],
          startTime: s.start,
          endTime: s.end,
          count: list.length,
        }
      })
    },
  },
  {
    id: 'NK-002',
    ruleGuid: '7a1f0b7e-0002-4c1e-9d2a-000000000002',
    name: 'Multiple failed sign-ins followed by success',
    severity: 'Medium',
    tactics: ['CredentialAccess'],
    techniques: ['T1110'],
    description:
      'Five or more failed password attempts for one account within 30 minutes, followed by a successful sign-in from the same IP.',
    query: `let failures = SigninLogs
| where TimeGenerated > ago(90m)
| where ResultType == "50126"
| summarize Failures = count(), FirstFail = min(TimeGenerated), LastFail = max(TimeGenerated) by UserPrincipalName, IPAddress
| where Failures >= 5;
SigninLogs
| where TimeGenerated > ago(1h)
| where ResultType == "0"
| join kind=inner failures on UserPrincipalName, IPAddress
| where TimeGenerated > LastFail
| project TimeGenerated, UserPrincipalName, IPAddress, Failures, FirstFail, LastFail`,
    evaluate(v) {
      const window = v.rows('SigninLogs', v.hourStart - 30 * 60_000, v.hourEnd)
      const out: RuleAlert[] = []
      for (const [key, list] of groupBy(window, (r) => `${r.UserPrincipalName}|${r.IPAddress}`)) {
        const fails = list.filter((r) => r.ResultType === '50126')
        if (fails.length < 5) continue
        const lastFail = Math.max(...fails.map((r) => r.TimeGenerated as number))
        // The first success after the last failure; alert once, in the hour that success falls in.
        const success = list
          .filter((r) => r.ResultType === '0' && (r.TimeGenerated as number) > lastFail)
          .sort((a, b) => (a.TimeGenerated as number) - (b.TimeGenerated as number))[0]
        if (!success || (success.TimeGenerated as number) < v.hourStart) continue
        const [upn, address] = key.split('|')
        out.push({
          table: 'SigninLogs',
          compromisedEntity: upn,
          entities: [account(upn), ip(address)],
          startTime: Math.min(...fails.map((r) => r.TimeGenerated as number)),
          endTime: success.TimeGenerated as number,
          count: fails.length + 1,
        })
      }
      return out
    },
  },
  {
    id: 'NK-003',
    ruleGuid: '7a1f0b7e-0003-4c1e-9d2a-000000000003',
    name: 'Brute force attempt against Windows host',
    severity: 'Low',
    tactics: ['CredentialAccess'],
    techniques: ['T1110.001'],
    description:
      'Twenty or more failed logons (4625) from one source IP within an hour. The rule has no exclusion for the vulnerability scanner yet.',
    query: `SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4625
| where isnotempty(IpAddress) and IpAddress != "-" and IpAddress != "127.0.0.1"
| summarize Attempts = count(), Hosts = dcount(Computer), Accounts = make_set(TargetUserName, 20), StartTime = min(TimeGenerated), EndTime = max(TimeGenerated) by IpAddress
| where Attempts >= 20`,
    evaluate(v) {
      const rows = v
        .rows('SecurityEvent', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            r.EventID === 4625 && r.IpAddress && r.IpAddress !== '-' && r.IpAddress !== '127.0.0.1',
        )
      const out: RuleAlert[] = []
      for (const [address, list] of groupBy(rows, (r) => r.IpAddress as string)) {
        if (list.length < 20) continue
        const s = span(list)
        const scanner = v.world.watchlists.Scanners.includes(address)
        out.push({
          table: 'SecurityEvent',
          compromisedEntity: address,
          entities: [ip(address), host(list[0].Computer as string)],
          startTime: s.start,
          endTime: s.end,
          count: list.length,
          extended: { Hosts: String(new Set(list.map((r) => r.Computer)).size) },
          noise: scanner
            ? 'The source is the vulnerability scanner VS-01, listed in the Scanners watchlist. Rule NK-003 lacks the exclusion; this is tuning work, not an incident.'
            : undefined,
        })
      }
      return out
    },
  },
  {
    id: 'NK-004',
    ruleGuid: '7a1f0b7e-0004-4c1e-9d2a-000000000004',
    name: 'New service installed on server',
    severity: 'Medium',
    tactics: ['Persistence', 'PrivilegeEscalation'],
    techniques: ['T1543.003'],
    description:
      'System event 7045 on a server: a service was installed. Legitimate during patch windows, suspicious at any other time.',
    query: `Event
| where TimeGenerated > ago(1h)
| where EventLog == "System" and Source == "Service Control Manager" and EventID == 7045
| where Computer !startswith "WS-"
| parse EventData with * 'Name="ServiceName">' ServiceName '<' * 'Name="ImagePath">' ImagePath '<' *
| project TimeGenerated, Computer, ServiceName, ImagePath, UserName`,
    evaluate(v) {
      const rows = v
        .rows('Event', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            r.EventID === 7045 &&
            r.EventLog === 'System' &&
            !(r.Computer as string).startsWith('ws-'),
        )
      return rows.map((r) => {
        const { hour, weekday } = localParts(r.TimeGenerated as number)
        const patch = weekday === 3 && hour >= 2 && hour <= 4
        const name = /Name="ServiceName">([^<]*)</.exec(r.EventData as string)?.[1] ?? ''
        return {
          table: 'Event',
          compromisedEntity: r.Computer as string,
          entities: [host(r.Computer as string)],
          startTime: r.TimeGenerated as number,
          endTime: r.TimeGenerated as number,
          extended: { ServiceName: name },
          noise: patch
            ? `Installed during the Wednesday patch window by an update (${name}). Expected; the rule could suppress the window.`
            : undefined,
        }
      })
    },
  },
  {
    id: 'NK-005',
    ruleGuid: '7a1f0b7e-0005-4c1e-9d2a-000000000005',
    name: 'Uncommon process on domain controller',
    severity: 'High',
    tactics: ['Execution'],
    techniques: ['T1059'],
    description: 'A process outside the known set started on a domain controller.',
    query: `let known = dynamic(["svchost.exe","conhost.exe","wmiprvse.exe","MonitoringHost.exe","TiWorker.exe","MsMpEng.exe","taskhostw.exe","dllhost.exe","powershell.exe","cmd.exe","VeeamAgent.exe","mmc.exe","Taskmgr.exe","notepad.exe","rundll32.exe","msiexec.exe","lsass.exe","dfsrs.exe"]);
SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4688 and Computer startswith "dc-"
| where Process !in~ (known)
| project TimeGenerated, Computer, Account, Process, NewProcessName, CommandLine, ParentProcessName`,
    evaluate(v) {
      const rows = v
        .rows('SecurityEvent', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            r.EventID === 4688 &&
            (r.Computer as string).startsWith('dc-') &&
            !DC_ALLOWLIST.has(String(r.Process).toLowerCase()),
        )
      return rows.map((r) => ({
        table: 'SecurityEvent',
        compromisedEntity: r.Computer as string,
        entities: [
          host(r.Computer as string),
          account(`${r.SubjectUserName}@nk.example`),
          {
            $id: '6',
            Type: 'process',
            CommandLine: r.CommandLine,
            ImageFile: {
              Type: 'file',
              Name: r.Process,
              // the folder, as in Sentinel; NewProcessName is the full path
              Directory: String(r.NewProcessName ?? '').replace(/\\[^\\]*$/, ''),
            },
          },
        ],
        startTime: r.TimeGenerated as number,
        endTime: r.TimeGenerated as number,
      }))
    },
  },
  {
    id: 'NK-006',
    ruleGuid: '7a1f0b7e-0006-4c1e-9d2a-000000000006',
    name: 'SIM swap outside store opening hours',
    severity: 'Medium',
    tactics: ['InitialAccess'],
    techniques: ['T1660'],
    description:
      'A SIM swap through the store or dealer channel outside 09:00-18:00 local time or on a Sunday. Stores are closed then; the terminal should not be in use.',
    query: `SimChange_CL
| where TimeGenerated > ago(1h)
| where ChangeType == "SimSwap" and Channel in ("store","dealer")
| extend LocalTime = datetime_utc_to_local(TimeGenerated, "Europe/Amsterdam")
| extend LocalHour = hourofday(LocalTime), Weekday = dayofweek(LocalTime)
| where LocalHour < 9 or LocalHour >= 18 or Weekday == 0d
| project TimeGenerated, LocalTime, Msisdn, Channel, AgentId, NewIccid, ProvisioningStatus`,
    evaluate(v) {
      const rows = v
        .rows('SimChange_CL', v.hourStart, v.hourEnd)
        .filter(
          (r) => r.ChangeType === 'SimSwap' && (r.Channel === 'store' || r.Channel === 'dealer'),
        )
        .filter((r) => {
          const { hour, weekday } = localParts(r.TimeGenerated as number)
          return hour < 9 || hour >= 18 || weekday === 0
        })
      return rows.map((r) => ({
        table: 'SimChange_CL',
        compromisedEntity: r.Msisdn as string,
        entities: [{ $id: '7', Type: 'account', Name: r.AgentId }],
        startTime: r.TimeGenerated as number,
        endTime: r.TimeGenerated as number,
        extended: { Msisdn: r.Msisdn as string, AgentId: r.AgentId as string },
      }))
    },
  },
  {
    id: 'NK-007',
    ruleGuid: '7a1f0b7e-0007-4c1e-9d2a-000000000007',
    name: 'Multiple SIM swaps by one agent',
    severity: 'Medium',
    tactics: ['InitialAccess'],
    techniques: ['T1660'],
    description:
      'Four or more SIM swaps by one agent within an hour. Busy Saturday stores reach this; so does an agent working through a list.',
    query: `SimChange_CL
| where TimeGenerated > ago(1h)
| where ChangeType == "SimSwap" and AgentId != "SYSTEM-PORTAL"
| summarize Swaps = count(), Numbers = make_set(Msisdn, 10), StartTime = min(TimeGenerated), EndTime = max(TimeGenerated) by AgentId, Channel
| where Swaps >= 4`,
    evaluate(v) {
      const rows = v
        .rows('SimChange_CL', v.hourStart, v.hourEnd)
        .filter((r) => r.ChangeType === 'SimSwap' && r.AgentId !== 'SYSTEM-PORTAL')
      const out: RuleAlert[] = []
      for (const [agent, list] of groupBy(rows, (r) => r.AgentId as string)) {
        if (list.length < 4) continue
        const s = span(list)
        out.push({
          table: 'SimChange_CL',
          compromisedEntity: agent,
          entities: [{ $id: '7', Type: 'account', Name: agent }],
          startTime: s.start,
          endTime: s.end,
          count: list.length,
        })
      }
      return out
    },
  },
  {
    id: 'NK-008',
    ruleGuid: '7a1f0b7e-0008-4c1e-9d2a-000000000008',
    name: 'Phishing email delivered to inbox',
    severity: 'High',
    tactics: ['InitialAccess'],
    techniques: ['T1566.002'],
    description:
      'Defender for Office marked a message as phishing after delivery, or zero-hour purge did not remove it. The recipient may have seen it.',
    query: `EmailEvents
| where TimeGenerated > ago(1h)
| where ThreatTypes has "Phish" and DeliveryAction == "Delivered"
| where DeliveryLocation !in ("Quarantine", "Junk folder")
| project TimeGenerated, RecipientEmailAddress, SenderFromAddress, SenderIPv4, Subject, UrlCount, AttachmentCount, AuthenticationDetails, NetworkMessageId`,
    evaluate(v) {
      const rows = v
        .rows('EmailEvents', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            String(r.ThreatTypes).includes('Phish') &&
            r.DeliveryAction === 'Delivered' &&
            r.DeliveryLocation !== 'Quarantine' &&
            r.DeliveryLocation !== 'Junk folder',
        )
      // Defender for Office bundles a campaign: one alert per sender and
      // subject, with every recipient as a mailbox entity.
      return [...groupBy(rows, (r) => `${r.SenderFromAddress}|${r.Subject}`).values()].map(
        (list) => {
          const first = list[0]
          const recipients = [...new Set(list.map((r) => r.RecipientEmailAddress as string))]
          return {
            table: 'EmailEvents',
            compromisedEntity: first.SenderFromAddress as string,
            entities: [
              ...recipients.map((upn) => mailbox(upn)),
              ip(first.SenderIPv4 as string),
              {
                $id: '8',
                Type: 'mailmessage',
                NetworkMessageId: first.NetworkMessageId,
                Subject: first.Subject,
                Sender: first.SenderFromAddress,
                Recipients: recipients.length,
              },
            ],
            startTime: Math.min(...list.map((r) => r.TimeGenerated as number)),
            endTime: Math.max(...list.map((r) => r.TimeGenerated as number)),
            count: list.length,
          }
        },
      )
    },
  },
  {
    id: 'NK-009',
    ruleGuid: '7a1f0b7e-0009-4c1e-9d2a-000000000009',
    name: 'Excessive NXDOMAIN from single host',
    severity: 'Low',
    tactics: ['CommandAndControl'],
    techniques: ['T1568.002'],
    description:
      'Forty or more failed DNS lookups from one client in an hour. Domain generation algorithms look like this. So does a monitoring host with stale checks.',
    query: `DnsEvents
| where TimeGenerated > ago(1h)
| where SubType == "LookupQuery" and Result == "Name Error"
| summarize Failures = count(), Names = make_set(Name, 15), StartTime = min(TimeGenerated), EndTime = max(TimeGenerated) by ClientIP
| where Failures >= 40`,
    evaluate(v) {
      const rows = v
        .rows('DnsEvents', v.hourStart, v.hourEnd)
        .filter((r) => r.Result === 'Name Error')
      const out: RuleAlert[] = []
      for (const [client, list] of groupBy(rows, (r) => r.ClientIP as string)) {
        if (list.length < 40) continue
        const s = span(list)
        const h = v.world.hosts.find((x) => x.ip === client)
        out.push({
          table: 'DnsEvents',
          compromisedEntity: client,
          entities: [ip(client), ...(h ? [host(h.fqdn)] : [])],
          startTime: s.start,
          endTime: s.end,
          count: list.length,
          noise:
            h?.name === 'LNX-MON01'
              ? 'LNX-MON01 polls hostnames that were decommissioned months ago; every check fails. Fix the monitoring config or exclude the host. Not an incident.'
              : undefined,
        })
      }
      return out
    },
  },
  {
    id: 'NK-010',
    ruleGuid: '7a1f0b7e-0010-4c1e-9d2a-000000000010',
    name: 'Privileged account logon outside office hours',
    severity: 'Low',
    tactics: ['PrivilegeEscalation', 'LateralMovement'],
    techniques: ['T1078.002', 'T1021.001'],
    description:
      'An adm- account logged on interactively (RDP) between 22:00 and 06:00 local time or in the weekend. On-call work does this; so does an attacker with stolen admin credentials.',
    query: `SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4624 and LogonType == 10 and TargetUserName startswith "adm-"
| extend LocalTime = datetime_utc_to_local(TimeGenerated, "Europe/Amsterdam")
| extend LocalHour = hourofday(LocalTime), Weekday = dayofweek(LocalTime)
| where LocalHour >= 22 or LocalHour < 6 or Weekday in (0d, 6d)
| project TimeGenerated, LocalTime, Computer, TargetUserName, IpAddress, WorkstationName`,
    evaluate(v) {
      const rows = v
        .rows('SecurityEvent', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            r.EventID === 4624 && r.LogonType === 10 && String(r.TargetUserName).startsWith('adm-'),
        )
        .filter((r) => {
          const { hour, weekday } = localParts(r.TimeGenerated as number)
          return hour >= 22 || hour < 6 || weekday === 0 || weekday === 6
        })
      return [...groupBy(rows, (r) => `${r.TargetUserName}|${r.Computer}`)].map(([key, list]) => {
        const [acct, computer] = key.split('|')
        const s = span(list)
        return {
          table: 'SecurityEvent',
          compromisedEntity: acct,
          entities: [
            account(`${acct}@nk.example`),
            host(computer),
            ip(list[0].IpAddress as string),
          ],
          startTime: s.start,
          endTime: s.end,
          count: list.length,
        }
      })
    },
  },
  {
    id: 'NK-011',
    ruleGuid: '7a1f0b7e-0011-4c1e-9d2a-000000000011',
    name: 'Account locked out',
    severity: 'Informational',
    tactics: ['CredentialAccess'],
    techniques: ['T1110'],
    description:
      'Active Directory locked an account (4740). Usually a user, sometimes a stale credential, occasionally a password spray.',
    query: `SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4740
| project TimeGenerated, Computer, TargetUserName, TargetDomainName, SubjectUserName`,
    evaluate(v) {
      const rows = v.rows('SecurityEvent', v.hourStart, v.hourEnd).filter((r) => r.EventID === 4740)
      return rows.map((r) => ({
        table: 'SecurityEvent',
        compromisedEntity: r.TargetUserName as string,
        entities: [account(`${r.TargetUserName}@nk.example`)],
        startTime: r.TimeGenerated as number,
        endTime: r.TimeGenerated as number,
      }))
    },
  },
  {
    id: 'NK-012',
    ruleGuid: '7a1f0b7e-0012-4c1e-9d2a-000000000012',
    name: 'Inbound mail spoofing own domain',
    severity: 'Medium',
    tactics: ['InitialAccess'],
    techniques: ['T1566'],
    description:
      'An inbound message claims to come from noordkabel.example but fails composite authentication. With p=reject this should be impossible; check the connector.',
    query: `EmailEvents
| where TimeGenerated > ago(1h)
| where EmailDirection == "Inbound" and SenderFromDomain =~ "noordkabel.example"
| where tostring(AuthenticationDetails.CompAuth) == "fail"
| project TimeGenerated, SenderFromAddress, SenderMailFromAddress, SenderIPv4, RecipientEmailAddress, Subject, DeliveryAction, AuthenticationDetails`,
    evaluate(v) {
      const rows = v
        .rows('EmailEvents', v.hourStart, v.hourEnd)
        .filter(
          (r) =>
            r.EmailDirection === 'Inbound' &&
            r.SenderFromDomain === 'noordkabel.example' &&
            (r.AuthenticationDetails as Record<string, Value>)?.CompAuth === 'fail',
        )
      return rows.map((r) => ({
        table: 'EmailEvents',
        compromisedEntity: r.RecipientEmailAddress as string,
        entities: [mailbox(r.RecipientEmailAddress as string), ip(r.SenderIPv4 as string)],
        startTime: r.TimeGenerated as number,
        endTime: r.TimeGenerated as number,
      }))
    },
  },
  {
    id: 'NK-013',
    ruleGuid: '7a1f0b7e-0013-4c1e-9d2a-000000000013',
    name: 'Inbox rule hides or moves finance mail',
    queryPeriod: '02:00:00',
    severity: 'Medium',
    tactics: ['DefenseEvasion', 'Collection'],
    techniques: ['T1564.008', 'T1114.003'],
    description:
      'A new inbox rule moves mail to a folder nobody opens, deletes it, forwards it, or acts on payment words. Attackers in a mailbox do this to hide replies. People also make rules like this themselves; check who, from where and which folder.',
    // Imperfect on purpose: rules made in Outlook on the desktop log as UpdateInboxRules with
    // OperationProperties, not Parameters, and this rule does not see them.
    query: `OfficeActivity
| where TimeGenerated > ago(2h)
| where Operation in ("New-InboxRule", "Set-InboxRule")
| where Parameters has_any ("RSS Subscriptions", "RSS-abonnementen", "Conversation History", "ForwardTo", "RedirectTo")
    or Parameters contains '"MoveToFolder","Value":"Archive"'
    or Parameters contains 'DeleteMessage","Value":"True'
    or Parameters matches regex '(?i)"(SubjectOrBodyContainsWords|SubjectContainsWords)","Value":"[^"]*(factuur|betaling|iban|rekening|invoice|payment)'
| project TimeGenerated, UserId, ClientIP, Operation, Parameters`,
    evaluate(v) {
      // The audit log arrives late; the rule looks back two hours and fires once the row is in.
      const rows = v.rows('OfficeActivity', v.hourStart - 2 * 3600_000, v.hourEnd).filter((r) => {
        const ing = r._IngestionTime as number
        if (ing < v.hourStart || ing >= v.hourEnd) return false
        if (r.Operation !== 'New-InboxRule' && r.Operation !== 'Set-InboxRule') return false
        let params: { Name: string; Value: string }[] = []
        try {
          params = JSON.parse(String(r.Parameters || '[]'))
        } catch {
          return false
        }
        const p = Object.fromEntries(params.map((x) => [x.Name, String(x.Value)]))
        const words = `${p.SubjectOrBodyContainsWords ?? ''} ${p.SubjectContainsWords ?? ''}`
        return (
          /^(rss subscriptions|rss-abonnementen|conversation history|archive)$/i.test(
            p.MoveToFolder ?? '',
          ) ||
          p.DeleteMessage === 'True' ||
          !!p.ForwardTo ||
          !!p.RedirectTo ||
          /factuur|betaling|iban|rekening|invoice|payment/i.test(words)
        )
      })
      return rows.map((r) => {
        const upn = r.UserId as string
        const clientIp = String(r.ClientIP).replace(/:\d+$/, '')
        return {
          table: 'OfficeActivity',
          compromisedEntity: upn,
          entities: [account(upn), ip(clientIp), mailbox(upn)],
          startTime: r.TimeGenerated as number,
          endTime: r.TimeGenerated as number,
        }
      })
    },
  },
  {
    id: 'NK-014',
    ruleGuid: '7a1f0b7e-0014-4c1e-9d2a-000000000014',
    name: 'User consent to app with mail or offline access scopes',
    queryPeriod: '01:00:00',
    severity: 'Medium',
    tactics: ['CredentialAccess', 'Persistence'],
    techniques: ['T1528'],
    description:
      'A user gave an application delegated access to mail, or a token that keeps working offline. Attackers use consent phishing to read a mailbox without a password; a password reset does not remove the grant. Legitimate apps ask for the same scopes; check the publisher, who consented and from where.',
    // Imperfect on purpose: it fires on every app with offline_access, verified publisher or not,
    // and it does not see admin consent for the whole tenant (ConsentType AllPrincipals).
    query: `AuditLogs
| where TimeGenerated > ago(1h)
| where OperationName == "Consent to application"
| mv-expand Target = TargetResources
| mv-expand Prop = Target.modifiedProperties
| where tostring(Prop.displayName) == "ConsentAction.Permissions"
| parse tostring(Prop.newValue) with * "ConsentType: " ConsentType ", Scope: " Scope "]" *
| where ConsentType == "Principal"
| where Scope has_any ("Mail.Read", "Mail.ReadWrite", "Mail.Send", "offline_access")
| extend User = tostring(InitiatedBy.user.userPrincipalName), IP = tostring(InitiatedBy.user.ipAddress), App = tostring(Target.displayName)
| project TimeGenerated, User, IP, App, Scope, CorrelationId`,
    evaluate(v) {
      const rows = v.rows('AuditLogs', v.hourStart - 3600_000, v.hourEnd).filter((r) => {
        const ing = r._IngestionTime as number
        return ing >= v.hourStart && ing < v.hourEnd && r.OperationName === 'Consent to application'
      })
      const out: RuleAlert[] = []
      for (const r of rows) {
        const targets = (r.TargetResources ?? []) as {
          id: string
          displayName: string
          modifiedProperties?: { displayName: string; newValue: string | null }[]
        }[]
        const sp = targets[0]
        const perm = sp?.modifiedProperties?.find(
          (p) => p.displayName === 'ConsentAction.Permissions',
        )?.newValue
        const m = /ConsentType: (\w+), Scope: ([^\]]*)\]/.exec(perm ?? '')
        if (!m || m[1] !== 'Principal') continue
        if (!/\b(Mail\.Read|Mail\.ReadWrite|Mail\.Send|offline_access)\b/.test(m[2])) continue
        const by = (r.InitiatedBy as { user?: { userPrincipalName: string; ipAddress: string } })
          ?.user
        if (!by) continue
        const appId =
          (r.AdditionalDetails as { key: string; value: string }[] | undefined)?.find(
            (d) => d.key === 'AppId',
          )?.value ?? ''
        out.push({
          table: 'AuditLogs',
          compromisedEntity: by.userPrincipalName,
          entities: [
            account(by.userPrincipalName),
            ip(by.ipAddress),
            { $id: '6', Type: 'cloud-application', AppId: appId, Name: sp.displayName },
          ],
          startTime: r.TimeGenerated as number,
          endTime: r.TimeGenerated as number,
          extended: { App: sp.displayName, Scope: m[2].trim() },
        })
      }
      return out
    },
  },
  {
    id: 'NK-015',
    ruleGuid: '7a1f0b7e-0015-4c1e-9d2a-000000000015',
    name: 'Mail sent through Microsoft Graph by an app outside the allowlist',
    queryPeriod: '04:00:00',
    severity: 'High',
    tactics: ['Collection', 'DefenseEvasion'],
    techniques: ['T1114.002', 'T1656'],
    description:
      "An application that is not one of the Microsoft mail clients sent five or more messages in an hour through Microsoft Graph, on behalf of a user. An app with Mail.Send can mail anyone in the user's name without the user knowing.",
    // Looks back four hours, because the Graph export can run late; each row counts once, in the
    // hour it arrives. Imperfect on purpose: four messages an hour stay under the threshold, and an app
    // that sends through Exchange Web Services is not in this table at all.
    query: `let allowlist = dynamic(["d3590ed6-52b3-4102-aeff-aad2292ab01c", "1fec8e78-bce4-4aaf-ab1b-5451cc387264", "27922004-5251-4030-b22d-91ecd9a37ea4"]);
MicrosoftGraphActivityLogs
| where TimeGenerated > ago(4h)
| where RequestMethod == "POST" and RequestUri has "/sendMail"
| where AppId !in (allowlist)
| summarize Sends = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by AppId, UserId, IPAddress
| where Sends >= 5`,
    evaluate(v) {
      const allow = new Set([
        'd3590ed6-52b3-4102-aeff-aad2292ab01c',
        '1fec8e78-bce4-4aaf-ab1b-5451cc387264',
        '27922004-5251-4030-b22d-91ecd9a37ea4',
      ])
      const rows = v
        .rows('MicrosoftGraphActivityLogs', v.hourStart - 4 * 3600_000, v.hourEnd)
        .filter((r) => {
          const ing = r._IngestionTime as number
          return (
            ing >= v.hourStart &&
            ing < v.hourEnd &&
            r.RequestMethod === 'POST' &&
            String(r.RequestUri).includes('/sendMail') &&
            !allow.has(String(r.AppId))
          )
        })
      const out: RuleAlert[] = []
      for (const list of groupBy(rows, (r) => `${r.AppId}|${r.UserId}|${r.IPAddress}`).values()) {
        if (list.length < 5) continue
        const first = list[0]
        const e = v.world.employees.find((x) => x.objectId === first.UserId)
        if (!e) continue
        const { start, end } = span(list)
        out.push({
          table: 'MicrosoftGraphActivityLogs',
          compromisedEntity: e.upn,
          entities: [
            account(e.upn),
            ip(String(first.IPAddress)),
            mailbox(e.email),
            { $id: '6', Type: 'cloud-application', AppId: String(first.AppId) },
          ],
          startTime: start,
          endTime: end,
          count: list.length,
          extended: { AppId: String(first.AppId), Sends: String(list.length) },
        })
      }
      return out
    },
  },
]
