// The queries an L1 or L2 types most often. Shown in the knowledge base
// with an Open in Logs button, and run by scripts/kql-selfcheck.ts.
export interface CheatQuery {
  title: string
  table: string
  query: string
}

export const KQL_CHEATSHEET: CheatQuery[] = [
  {
    title: 'Mislukte logins per account (Windows)',
    table: 'SecurityEvent',
    query: `SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4625
| summarize Failures = count(), Hosts = dcount(Computer), First = min(TimeGenerated), Last = max(TimeGenerated) by Account
| where Failures >= 3
| sort by Failures desc`,
  },
  {
    title: 'Mislukte aanmeldingen in Entra per gebruiker en reden',
    table: 'SigninLogs',
    query: `SigninLogs
| where TimeGenerated > ago(4h)
| where ResultType != "0"
| summarize Attempts = count(), Ips = make_set(IPAddress) by UserPrincipalName, ResultType, ResultDescription
| top 10 by Attempts`,
  },
  {
    title: 'MFA-pushes per gebruiker (geweigerd of time-out)',
    table: 'SigninLogs',
    query: `SigninLogs
| where TimeGenerated > ago(4h)
| where ResultType in ("500121", "50074", "50076", "50079")
| summarize Pushes = count(), Apps = make_set(AppDisplayName) by UserPrincipalName
| sort by Pushes desc`,
  },
  {
    title: 'Nieuwe processen per host',
    table: 'SecurityEvent',
    query: `SecurityEvent
| where TimeGenerated > ago(1h)
| where EventID == 4688
| summarize Processes = count(), Distinct = dcount(NewProcessName), Sample = make_set(NewProcessName, 5) by Computer
| top 10 by Processes`,
  },
  {
    title: 'Verdachte commandoregels',
    table: 'SecurityEvent',
    query: `SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4688
| where CommandLine has_any ("-enc", "-EncodedCommand", "IEX", "DownloadString", "bypass")
| project TimeGenerated, Computer, Account, CommandLine
| sort by TimeGenerated desc
| take 10`,
  },
  {
    title: 'DNS naar domeinen die in de historie niet voorkwamen (leftanti baseline)',
    table: 'DnsEvents',
    query: `let baseline = DnsEvents
| where TimeGenerated between (ago(7d) .. ago(1d))
| distinct Name;
DnsEvents
| where TimeGenerated > ago(1h)
| where SubType == "LookupQuery"
| join kind=leftanti baseline on Name
| summarize Clients = dcount(ClientIP), Lookups = count() by Name
| top 10 by Lookups`,
  },
  {
    title: 'Mails van een afzender',
    table: 'EmailEvents',
    query: `EmailEvents
| where TimeGenerated > ago(24h)
| where SenderFromAddress has "billing"
| project TimeGenerated, SenderFromAddress, RecipientEmailAddress, Subject, DeliveryAction, ThreatTypes
| sort by TimeGenerated desc
| take 10`,
  },
  {
    title: 'Logins buiten NL',
    table: 'SigninLogs',
    query: `SigninLogs
| where TimeGenerated > ago(24h)
| extend Country = tostring(LocationDetails.countryOrRegion)
| where Country != "NL" and isnotempty(Country)
| summarize Signins = count(), Successes = countif(ResultType == "0"), Ips = make_set(IPAddress) by UserPrincipalName, Country
| sort by Signins desc`,
  },
  {
    title:
      'Nieuw gedrag versus baseline: accounts die vandaag op een host inloggen waar ze de week ervoor niet kwamen',
    table: 'SecurityEvent',
    query: `let baseline = SecurityEvent
| where TimeGenerated between (ago(7d) .. ago(24h))
| where EventID == 4624
| distinct Account, Computer;
SecurityEvent
| where TimeGenerated > ago(4h)
| where EventID == 4624 and LogonType in (2, 10)
| join kind=leftanti baseline on Account, Computer
| summarize Logons = count(), First = min(TimeGenerated) by Account, Computer
| sort by First asc`,
  },
  {
    title: 'Beaconing-interval met prev en percentile',
    table: 'CommonSecurityLog',
    query: `CommonSecurityLog
| where TimeGenerated > ago(4h)
| where DeviceVendor == "Palo Alto Networks" and DeviceEventClassID == "end"
| where not(ipv4_is_private(DestinationIP))
| sort by SourceIP asc, DestinationIP asc, TimeGenerated asc
| extend Gap = iff(prev(SourceIP) == SourceIP and prev(DestinationIP) == DestinationIP, TimeGenerated - prev(TimeGenerated), timespan(null))
| where isnotnull(Gap)
| summarize Sessions = count(), P50 = percentile(Gap, 50), P90 = percentile(Gap, 90), Jitter = max(Gap) - min(Gap) by SourceIP, DestinationIP
| where Sessions >= 20 and Jitter < 2m
| sort by Sessions desc`,
  },
  {
    title: 'Open incidenten, huidige staat',
    table: 'SecurityIncident',
    query: `SecurityIncident
| summarize arg_max(TimeGenerated, *) by IncidentNumber
| where Status != "Closed"
| project IncidentNumber, Title, Severity, Status, Owner = tostring(Owner.assignedTo), Alerts = array_length(AlertIds), CreatedTime, LastActivityTime
| sort by Severity asc, CreatedTime desc`,
  },
  {
    title: 'Alerts met hun entiteiten',
    table: 'SecurityAlert',
    query: `SecurityAlert
| where TimeGenerated > ago(4h)
| extend E = todynamic(Entities)
| mv-expand E
| extend Type = tostring(E.Type), Value = coalesce(tostring(E.Name), tostring(E.Address), tostring(E.HostName))
| summarize Alerts = dcount(SystemAlertId), Values = make_set(Value, 5) by AlertName, Type
| sort by Alerts desc`,
  },
  {
    title: 'VPN-aanmeldingen per gebruiker en bron-IP',
    table: 'CommonSecurityLog',
    query: `CommonSecurityLog
| where TimeGenerated > ago(24h)
| where DeviceEventClassID == "globalprotect"
| summarize Logins = count(), Ips = make_set(SourceIP), Last = max(TimeGenerated) by SourceUserName
| sort by Logins desc
| take 10`,
  },
  {
    title: 'SIM-wissels en wie ze deed',
    table: 'SimChange_CL',
    query: `SimChange_CL
| where TimeGenerated > ago(24h)
| summarize Changes = count(), Lines = dcount(Msisdn) by AgentId, ChangeType, Channel
| sort by Changes desc`,
  },
  {
    title: 'Volume per tabel per uur',
    table: 'union',
    query: `union withsource=Tbl SecurityEvent, SigninLogs, CommonSecurityLog, DnsEvents, EmailEvents, Syslog
| where TimeGenerated > ago(4h)
| summarize Rows = count() by Tbl, bin(TimeGenerated, 1h)
| sort by Tbl asc, TimeGenerated asc`,
  },
  {
    title: 'Is dit account een beheerder (watchlist)',
    table: 'Watchlist',
    query: `_GetWatchlist('Admins')
| where SearchKey has "adm-"
| project SearchKey, Owner, Reason, LastUpdatedTimeUTC`,
  },
  {
    title: 'Klikken op URLs uit mail (UrlClickEvents)',
    table: 'UrlClickEvents',
    query: `UrlClickEvents
| where TimeGenerated > ago(24h)
| where ActionType != "ClickAllowed" or IsClickedThrough == true
| project TimeGenerated, AccountUpn, Url, ActionType, ThreatTypes, IPAddress
| sort by TimeGenerated desc`,
  },
  {
    title: 'Wat er na bezorging met een mail gebeurde (ZAP)',
    table: 'EmailPostDeliveryEvents',
    query: `EmailPostDeliveryEvents
| where TimeGenerated > ago(24h)
| join kind=inner (EmailEvents | project NetworkMessageId, RecipientEmailAddress, SenderFromAddress, Subject, DeliveryAction) on NetworkMessageId
| project TimeGenerated, RecipientEmailAddress, SenderFromAddress, Subject, DeliveryAction, ActionType, Action, DeliveryLocation
| sort by TimeGenerated desc`,
  },
  {
    title: 'Nieuwe postvakregels en wie ze maakte (OfficeActivity)',
    table: 'OfficeActivity',
    query: `OfficeActivity
| where TimeGenerated > ago(24h)
| where Operation in ("New-InboxRule", "Set-InboxRule", "UpdateInboxRules")
| extend IP = tostring(split(ClientIP, ":")[0])
| project TimeGenerated, UserId, Operation, IP, Parameters, OperationProperties, ClientInfoString
| sort by TimeGenerated desc`,
  },
  {
    title: 'Wat een sessie in een postvak deed (OfficeActivity)',
    table: 'OfficeActivity',
    query: `OfficeActivity
| where TimeGenerated > ago(24h)
| where OfficeWorkload == "Exchange" and UserId == "<upn>"
| extend IP = tostring(split(ClientIP, ":")[0])
| summarize Rows = count(), Operations = make_set(Operation), First = min(TimeGenerated), Last = max(TimeGenerated) by IP, SessionId, ClientInfoString
| sort by First asc`,
  },
  {
    title: 'Tokengebruik zonder aanmelding: niet-interactief per IP en sessie',
    table: 'AADNonInteractiveUserSignInLogs',
    query: `AADNonInteractiveUserSignInLogs
| where TimeGenerated > ago(24h)
| where UserPrincipalName == "<upn>"
| extend Device = tostring(parse_json(DeviceDetail).displayName), City = tostring(parse_json(LocationDetails).city)
| summarize Refreshes = count(), Apps = make_set(AppDisplayName), First = min(TimeGenerated), Last = max(TimeGenerated) by IPAddress, SessionId, Device, City
| sort by First asc`,
  },
  {
    title: 'Toestemming aan apps: wie, welke app, welke rechten (AuditLogs)',
    table: 'AuditLogs',
    query: `AuditLogs
| where TimeGenerated > ago(7d)
| where OperationName == "Consent to application"
| extend User = tostring(InitiatedBy.user.userPrincipalName), IP = tostring(InitiatedBy.user.ipAddress), App = tostring(TargetResources[0].displayName)
| mv-expand Prop = TargetResources[0].modifiedProperties
| where tostring(Prop.displayName) == "ConsentAction.Permissions"
| parse tostring(Prop.newValue) with * "ConsentType: " ConsentType ", Scope: " Scope "]" *
| project TimeGenerated, User, IP, App, ConsentType, Scope
| sort by TimeGenerated desc`,
  },
  {
    title: 'Wat apps via Microsoft Graph doen, per app, gebruiker en IP',
    table: 'MicrosoftGraphActivityLogs',
    query: `MicrosoftGraphActivityLogs
| where TimeGenerated > ago(3d)
| summarize Calls = count(), Users = dcount(UserId), Methods = make_set(RequestMethod), First = min(TimeGenerated), Last = max(TimeGenerated) by AppId, IPAddress, UserAgent
| sort by Calls asc
| take 20`,
  },
  {
    title: 'Risicodetecties per gebruiker (Identity Protection)',
    table: 'AADUserRiskEvents',
    query: `AADUserRiskEvents
| where TimeGenerated > ago(7d)
| project TimeGenerated, ActivityDateTime, UserPrincipalName, RiskEventType, RiskLevel, DetectionTimingType, IpAddress, City = tostring(Location.city)
| sort by TimeGenerated desc`,
  },
  {
    title: 'Wie opent lsass, met welk masker (Sysmon 10)',
    table: 'Event',
    query: `Event
| where Source == "Microsoft-Windows-Sysmon" and EventID == 10
| parse EventData with * 'Name="SourceImage">' SourceImage '<' * 'Name="TargetImage">' TargetImage '<' * 'Name="GrantedAccess">' GrantedAccess '<' *
| where TargetImage endswith "lsass.exe"
| summarize Count = count(), Hosts = dcount(Computer) by SourceImage, GrantedAccess
| sort by Count asc`,
  },
  {
    title: 'Run-sleutels en services in het register, zeldzaamste eerst (Sysmon 13)',
    table: 'Event',
    query: `Event
| where TimeGenerated > ago(24h)
| where Source == "Microsoft-Windows-Sysmon" and EventID == 13
| parse EventData with * 'Name="Image">' Image '<' * 'Name="TargetObject">' TargetObject '<' * 'Name="Details">' Details '<' *
| where TargetObject endswith "ImagePath" or (TargetObject has "CurrentVersion" and TargetObject has "Run")
| summarize Writes = count(), Hosts = dcount(Computer), Values = make_set(Details, 5) by Image, TargetObject
| sort by Writes asc
| take 20`,
  },
  {
    title: 'Sysmon netwerkverbindingen van een host (Event)',
    table: 'Event',
    query: `Event
| where TimeGenerated > ago(4h)
| where Source == "Microsoft-Windows-Sysmon" and EventID == 3
| parse EventData with * 'Name="Image">' Image '<' * 'Name="DestinationIp">' DestinationIp '<' * 'Name="DestinationPort">' DestinationPort '<' *
| summarize Connections = count(), Ports = make_set(DestinationPort, 10) by Computer, Image, DestinationIp
| top 20 by Connections`,
  },
]
