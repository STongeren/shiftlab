# Datamodel

Alle tabellen zijn in-memory, kolomnamen volgen Microsoft Sentinel letterlijk. Wat een analist hier typt, moet daar werken.

## Tijd

- Elke rij heeft `TimeGenerated` (datetime, UTC): het tijdstip van de gebeurtenis zoals de bron het rapporteert, inclusief de klokafwijking van die bron.
- Elke rij heeft daarnaast een verborgen `_IngestionTime` (UTC): wanneer de rij in de SIEM zichtbaar wordt. De functie `ingestion_time()` geeft die terug, zoals in Sentinel. Rijen met `_IngestionTime` later dan de simtijd zijn nog niet zichtbaar. Zo worden late logs en ingestievertraging gemodelleerd zonder de kolommen te vervalsen.
- Weergave in de UI: Europe/Amsterdam, met de UTC-waarde erbij bij hover. Zie docs/TIJD.md (MP1).

## Typen

datetime, string, int, long, real, bool, dynamic (JSON), timespan. `ResultType` in SigninLogs is een **string** ("0", "50126", "500121"), zoals in Sentinel. Dynamic-kolommen zijn bereikbaar met puntnotatie (`DeviceDetail.operatingSystem`) en `tostring()`.

## Standaardtabellen (v1)

### SecurityEvent

Windows Security-log via de agent. Kolommen: TimeGenerated, Computer, EventID (int), EventSourceName, Channel, Level, Activity, Account, AccountType, LogonType (int), LogonTypeName, IpAddress, IpPort, WorkstationName, SubjectUserName, SubjectDomainName, SubjectLogonId, TargetUserName, TargetDomainName, TargetLogonId, TargetUserSid, AuthenticationPackageName, LogonProcessName, Status, SubStatus, FailureReason, Process, ProcessName, ProcessId, NewProcessName, NewProcessId, CommandLine, ParentProcessName, ServiceName, ServiceFileName, ServiceType, ServiceStartType, ServiceAccount, TaskName, TaskContent, PrivilegeList, EventData, SourceComputerId.

Events in v1: 4624, 4625, 4634, 4648, 4672, 4688, 4697, 4698, 4720, 4728, 4732, 4768, 4769, 4776, 1102. LogonType: 2 interactief, 3 netwerk, 4 batch, 5 service, 7 unlock, 9 NewCredentials, 10 RemoteInteractive, 11 CachedInteractive. Status/SubStatus bij 4625: 0xC000006D met 0xC000006A (fout wachtwoord), 0xC0000064 (onbekend account), 0xC0000234 (account vergrendeld), 0xC0000072 (uitgeschakeld), 0xC000006F (buiten toegestane tijd).

### Event

Windows System- en Application-log en Sysmon. Kolommen: TimeGenerated, Computer, Source, EventLog, EventID (int), EventLevel, EventLevelName, RenderedDescription, ParameterXml, EventData, UserName, EventCategory.

7045 (nieuwe service) staat hier, met Source "Service Control Manager" en EventLog "System". Sysmon staat hier met Source "Microsoft-Windows-Sysmon" en EventLog "Microsoft-Windows-Sysmon/Operational": 1 process create, 3 network connect, 7 image loaded, 10 process access, 11 file create, 13 registry set, 22 DNS query. De velden in EventData volgen het Sysmon-schema: 11 ProcessGuid, ProcessId, Image, TargetFilename, CreationUtcTime, User; 13 EventType (SetValue), ProcessGuid, ProcessId, Image, TargetObject, Details, User; 22 ProcessGuid, ProcessId, QueryName, QueryStatus (0 of 9003), QueryResults (`::ffff:<ip>;`), Image, User. EventCategory is gelijk aan de EventID. PowerShell 4104 met EventLog "Microsoft-Windows-PowerShell/Operational".

Functie `SysmonEvent()` geeft Event met Source Sysmon terug met de EventData al uitgeparsed naar kolommen (Image, CommandLine, ParentImage, User, DestinationIp, DestinationPort, TargetFilename, QueryName, TargetImage, GrantedAccess). Dit vervangt in v1 de `parse`-operator.

### SigninLogs

Entra ID interactieve aanmeldingen. Kolommen: TimeGenerated, Id, CorrelationId, SessionId, UserPrincipalName, UserDisplayName, UserId, AppDisplayName, AppId, ResourceDisplayName, IPAddress, Location, LocationDetails (dynamic: city, state, countryOrRegion, geoCoordinates), ResultType (string), ResultDescription, ResultSignature, Status (dynamic: errorCode, failureReason, additionalDetails), DeviceDetail (dynamic: deviceId, displayName, operatingSystem, browser, isCompliant, isManaged, trustType), MfaDetail (dynamic: authMethod, authDetail), AuthenticationDetails (dynamic array: authenticationStepDateTime, authenticationMethod, authenticationMethodDetail, succeeded, authenticationStepResultDetail, authenticationStepRequirement), AuthenticationRequirement, ConditionalAccessStatus, ConditionalAccessPolicies (dynamic), RiskLevelDuringSignIn, RiskLevelAggregated, RiskState, RiskDetail, RiskEventTypes_V2 (dynamic), ClientAppUsed, UserAgent, IsInteractive (bool), NetworkLocationDetails (dynamic).

ResultType in v1: "0" succes, "50126" fout wachtwoord, "50053" vergrendeld, "50057" uitgeschakeld, "50074" MFA vereist, "50076" MFA vereist door beleid, "500121" MFA mislukt of niet beantwoord, "53003" geblokkeerd door Conditional Access, "50158" extra verificatie nodig.

### EmailEvents

Mailgateway (Defender for Office 365). Kolommen: TimeGenerated, Timestamp, NetworkMessageId, InternetMessageId, SenderMailFromAddress, SenderFromAddress, SenderDisplayName, SenderMailFromDomain, SenderFromDomain, SenderIPv4, RecipientEmailAddress, RecipientObjectId, Subject, EmailDirection, DeliveryAction, DeliveryLocation, ThreatTypes, ThreatNames, DetectionMethods, ConfidenceLevel, EmailAction, EmailActionPolicy, Connectors, AuthenticationDetails (dynamic: SPF, DKIM, DMARC, CompAuth), AttachmentCount, UrlCount, OrgLevelAction, OrgLevelPolicy, UserLevelAction, UserLevelPolicy, ReportId, LatestDeliveryAction, LatestDeliveryLocation.

LatestDeliveryAction en LatestDeliveryLocation zijn leeg. Volgens Microsoft Learn zijn ze "not available in the Streaming API", en de Defender XDR-connector van Sentinel streamt.

Bij een ZAP of handmatige verwijdering streamt er een nieuwe rij voor dezelfde NetworkMessageId en ontvanger, met de nieuwe DeliveryLocation (Quarantine) en het nieuwe oordeel. Wie mails telt, neemt eerst `summarize arg_max(TimeGenerated, *) by NetworkMessageId, RecipientEmailAddress`, zoals Microsoft aanraadt. Dit gedrag volgt uit de documentatie, maar is niet gecontroleerd in een echte werkruimte.

SPF wordt beoordeeld op SenderMailFromDomain (envelope), DMARC op alignment van SenderFromDomain (header) met SPF of DKIM. DeliveryAction: Delivered, Junked, Blocked, Replaced.

### EmailPostDeliveryEvents

Wat er na bezorging met een mail gebeurde. Kolommen: TimeGenerated, Timestamp, NetworkMessageId, InternetMessageId, Action, ActionType (Phish ZAP, Malware ZAP, Manual remediation; de drie die Microsoft Learn noemt), ActionTrigger, ApproverUpn, ActionResult, RecipientEmailAddress, DeliveryLocation, ThreatTypes, DetectionMethods, ReportId, SenderFromAddress, EmailDirection, SourceLocation. Komt binnen ongeveer vijf minuten.

### EmailUrlInfo

URL's in een mail (geen klikken). Kolommen: TimeGenerated, Timestamp, NetworkMessageId, Url, UrlDomain, UrlLocation, ReportId.

### UrlClickEvents

Klikken op links (Safe Links). Kolommen: TimeGenerated, Timestamp, Url, ActionType (ClickAllowed, ClickBlocked, ClickBlockedByTenantPolicy, UrlScanInProgress, UrlErrorPage), AccountUpn, Workload (Email, Teams, Office), NetworkMessageId, ThreatTypes, DetectionMethods, IPAddress, IsClickedThrough (bool), UrlChain (dynamic), ReportId.

### DnsEvents

DNS-serverlog (klassieke DNS Analytics-vorm). Kolommen: TimeGenerated, Computer, ClientIP, Name, QueryType, IPAddresses, Result, ResultCode (int: 0 bij Success, 3 bij Name Error), SubType, EventId, MaliciousIP, IndicatorThreatType, Severity (int, leeg zonder threat-intel-treffer), ThreatDescription, Confidence. Typen volgens de tabelreferentie op Microsoft Learn.

In de ruis: A en AAAA bij het surfen, SRV voor de DC-locator (`_ldap._tcp.<site>._sites.dc._msdcs.nk.example`, `_kerberos._tcp...`), PTR (`<ip omgekeerd>.in-addr.arpa`) van LNX-LOG01, en TXT van MX-01 (het domein zelf, `_dmarc.<domein>`, `selector1._domainkey.<domein>`). IPAddresses is leeg bij SRV, PTR en TXT.

Opmerking: nieuwere omgevingen gebruiken ook DNSQueryLogs of de ASIM-functie `_Im_Dns`. Komt in v2 als functie.

### CommonSecurityLog

CEF van firewall, proxy en VPN-gateway. Kolommen: TimeGenerated, DeviceVendor, DeviceProduct, DeviceVersion, DeviceEventClassID, Activity, LogSeverity, DeviceAction, ApplicationProtocol, Protocol, SourceIP, SourcePort, SourceUserName, SourceHostName, DestinationIP, DestinationPort, DestinationHostName, DestinationUserName, RequestURL, RequestMethod, RequestClientApplication, RequestContext, SentBytes (long), ReceivedBytes (long), DeviceInboundInterface, DeviceOutboundInterface, DeviceCustomString1 tot 6 met DeviceCustomString1Label tot 6Label, DeviceCustomNumber1 tot 3 met labels, EventCount, FlexString1 met label, SimplifiedDeviceAction, AdditionalExtensions, Message, Computer, DeviceName, DeviceAddress, ReceiptTime, StartTime, EndTime.

Een vendor in v1: Palo Alto Networks PAN-OS, in het eigen CEF-formaat van de firewall. Daarin staat het logsubtype in DeviceEventClassID (end, deny, drop, url, globalprotect) en het logtype in Activity (TRAFFIC, THREAT, GLOBALPROTECT). Vaste labels: cs1 Rule, cs2 URLCategory, cs3 VirtualLocation, cs4 FromZone, cs5 ToZone, cs6 LogSetting, cn1 SessionID, cn2 PacketsTotal (RepeatCount bij url), cn3 SessionDuration, flexString1 Flags. Velden die CEF niet kent (PanOSEventIDValue, PanOSPrivateIPv4, PanOSSessionEndReason) staan als `sleutel=waarde;` in AdditionalExtensions, zoals Sentinel dat doet. URL-filtering levert aparte url-rijen met RequestURL; de VPN-gateway levert globalprotect-rijen met gateway-auth en gateway-connected in AdditionalExtensions.

### Syslog

Linux. Kolommen: TimeGenerated, Computer, HostIP, HostName, Facility, SeverityLevel, ProcessName, ProcessID, SyslogMessage, EventTime, SourceSystem.

### DeviceProcessEvents

EDR (Defender for Endpoint). Kolommen: TimeGenerated, Timestamp, DeviceId, DeviceName, ActionType, FileName, FolderPath, SHA1, SHA256, MD5, ProcessId, ProcessCommandLine, ProcessIntegrityLevel, ProcessTokenElevation, ProcessCreationTime, AccountDomain, AccountName, AccountSid, AccountUpn, AccountObjectId, LogonId, InitiatingProcessAccountDomain, InitiatingProcessAccountName, InitiatingProcessAccountSid, InitiatingProcessAccountUpn, InitiatingProcessLogonId, InitiatingProcessIntegrityLevel, InitiatingProcessTokenElevation, InitiatingProcessSHA1, InitiatingProcessSHA256, InitiatingProcessMD5, InitiatingProcessFileName, InitiatingProcessFileSize, InitiatingProcessId, InitiatingProcessCommandLine, InitiatingProcessCreationTime, InitiatingProcessFolderPath, InitiatingProcessParentId, InitiatingProcessParentFileName, InitiatingProcessParentCreationTime, InitiatingProcessSignerType, InitiatingProcessSignatureStatus, ReportId, AdditionalFields (dynamic).

### DeviceNetworkEvents

EDR netwerk. Kolommen: TimeGenerated, Timestamp, DeviceId, DeviceName, ActionType (ConnectionSuccess, ConnectionFailed, ConnectionRequest, InboundConnectionAccepted, ListeningConnectionCreated, ConnectionFound), RemoteIP, RemotePort, RemoteUrl, LocalIP, LocalPort, Protocol, LocalIPType, RemoteIPType, InitiatingProcessSHA1, InitiatingProcessSHA256, InitiatingProcessMD5, InitiatingProcessFileName, InitiatingProcessFileSize, InitiatingProcessId, InitiatingProcessCommandLine, InitiatingProcessCreationTime, InitiatingProcessFolderPath, InitiatingProcessParentFileName, InitiatingProcessParentId, InitiatingProcessParentCreationTime, InitiatingProcessAccountDomain, InitiatingProcessAccountName, InitiatingProcessAccountSid, InitiatingProcessAccountUpn, InitiatingProcessAccountObjectId, InitiatingProcessIntegrityLevel, InitiatingProcessTokenElevation, ReportId, AdditionalFields.

### DeviceLogonEvents

EDR aanmeldingen. Kolommen: TimeGenerated, Timestamp, DeviceId, DeviceName, ActionType (LogonSuccess, LogonFailed, LogonAttempted), LogonType (Interactive, RemoteInteractive, Network, Batch, Service, Unlock, CachedInteractive, NewCredentials), AccountDomain, AccountName, AccountSid, Protocol, FailureReason, IsLocalAdmin (bool), LogonId, RemoteDeviceName, RemoteIP, RemoteIPType, RemotePort, InitiatingProcessAccountName, InitiatingProcessFileName, InitiatingProcessCommandLine, InitiatingProcessId, ReportId, AdditionalFields.

### SecurityAlert

Alerts uit analytics-regels en uit producten (Identity Protection, EDR, mail). Kolommen: TimeGenerated, AlertName, AlertSeverity, AlertType, CompromisedEntity, Description, DisplayName, Entities (string met JSON, zoals in Sentinel; openen met todynamic()), ExtendedProperties (string met JSON), ProductName, ProviderName, RemediationSteps, StartTime, EndTime, ProcessingEndTime, Status, SystemAlertId, Tactics, Techniques, VendorName, VendorOriginalId, IsIncident (bool), ConfidenceLevel, ConfidenceScore.

### SecurityIncident

De wachtrij. Kolommen: TimeGenerated, IncidentName, IncidentNumber (int), Title, Description, Severity, Status, Classification, ClassificationReason, ClassificationComment, Owner (dynamic), Labels (dynamic), FirstActivityTime, LastActivityTime, CreatedTime, LastModifiedTime, ClosedTime, AlertIds (dynamic), BookmarkIds (dynamic), Comments (dynamic), RelatedAnalyticRuleIds (dynamic), AdditionalData (dynamic: alertsCount, bookmarksCount, commentsCount, alertProductNames, tactics, techniques), ProviderName, ProviderIncidentId, ModifiedBy, Tasks (dynamic).

Classification: Undetermined, TruePositive, BenignPositive, FalsePositive. ClassificationReason: SuspiciousActivity, SuspiciousButExpected, IncorrectAlertLogic, InaccurateData.

### OfficeActivity

Microsoft 365 unified audit log via de Office 365-connector. Kolommen: TimeGenerated, RecordType, Operation, OfficeWorkload, ResultStatus, UserId, UserKey, UserType, ClientIP, OfficeObjectId, Parameters, OperationProperties, ClientInfoString, ExternalAccess, OrganizationId, OriginatingServer, Site_Url, SourceFileName, SourceRelativeUrl, ItemType, SessionId, OfficeId, AppId, ClientAppId.

- **SharePoint** (SharePointFileOperation): FileAccessed, FileModified, FileUploaded, FileDownloaded. ClientIP zonder poort.
- **Exchange via OWA:**
  - New-InboxRule en Set-InboxRule (ExchangeAdmin), met Parameters als JSON-lijst `[{Name, Value}]`. ClientIP met poort.
  - MailItemsAccessed (ExchangeItemAggregated), met MailAccessType Bind of Sync.
- **Exchange via Outlook op het bureaublad:** UpdateInboxRules (ExchangeItem), met RuleName, RuleCondition, RuleActions en RuleOperation in OperationProperties.
- **Altijd Exchange:** Send en SoftDelete.
- **Via een app (REST):** MailItemsAccessed en Send met AppId en ClientAppId van de app en ClientInfoString `Client=REST;Client=RESTSystem;;`. Zo zie je in het postvak welke app las en verstuurde. AppId en ClientAppId staan in de tabelreferentie van Azure Monitor.

De log is traag: gemiddeld 35 minuten tussen de handeling en TimeGenerated in de werkruimte.

## Custom tabellen (placeholder)

Deze vier tabellen zijn bedacht. Ze worden pas definitief als een telco de eigen veldnamen aanlevert; die veldnamen komen nooit in deze repository. Kolomnamen volgen de moderne DCR-vorm (geen `_s`-achtervoegsels).

### CrmAudit_CL

Handelingen van agents in het klantsysteem. Kolommen: TimeGenerated, AgentId, AgentRole, Channel (store, phone, portal, dealer), StoreId, CustomerId, Msisdn, Action (sim_swap, esim_profile, port_out, address_change, email_change, password_reset, view), VerificationMethod (id_document, security_questions, otp_sms, voice, none), Override (bool), OverrideReason, CaseId, SourceIp.

Een SIM-swap is hier een rij met Action sim_swap of esim_profile. Legitieme basisfrequentie: 2 tot 10 per agent per dag, met legitieme overrides (klant is toestel kwijt, geen OTP mogelijk).

### SimChange_CL

Bevestiging uit provisioning (HSS/UDM). Zit in het echt bijna nooit in de SIEM; in de simulatie komt deze tabel alleen op aanvraag bij de fraudedesk beschikbaar, met vertraging. Kolommen: TimeGenerated, Msisdn, Imsi, OldIccid, NewIccid, ChangeType (physical, esim, port_out), Channel, AgentId, ProvisioningStatus, ProvisioningTime.

### PortalLogin_CL

Klantportaal. Kolommen: TimeGenerated, CustomerId, Msisdn, Result, Ip, DeviceFingerprint, NewDevice (bool), MfaMethod.

### ServiceDesk_CL

Servicedesk-tickets en gespreksnotities. Kolommen: TimeGenerated, TicketId, Channel, CallerMsisdn, Summary, AgentId, Outcome, Transcript.

Geen CDR-tabel: toegang tot verkeersgegevens is gereguleerd en loopt buiten de SOC-werkplek om.

### AADNonInteractiveUserSignInLogs

Aanmeldingen zonder iemand achter het toetsenbord: Outlook, Teams en OneDrive die hun token verversen. Dezelfde kolommen als SigninLogs, plus IncomingTokenType (refreshToken, primaryRefreshToken), UniqueTokenIdentifier, SignInEventTypes (`["nonInteractiveUser"]`), ProcessingTimeInMs en TenantId. Anders dan in SigninLogs zijn alle detailkolommen hier tekst, zoals in Sentinel: DeviceDetail, LocationDetails, Status, MfaDetail, AuthenticationDetails, ConditionalAccessPolicies, NetworkLocationDetails en RiskEventTypes_V2. Wie `LocationDetails.city` typt, krijgt de fout van Kusto; `parse_json(LocationDetails).city` werkt. IsInteractive is false.

SessionId is per persoon per dag gelijk aan die van de interactieve aanmelding: zo leg je een verversing naast de aanmelding die de sessie begon. Volume: ongeveer anderhalf keer SigninLogs. In een echte tenant is het tien keer of meer; hier minder, zodat een dienst in seconden laadt.

ResultType: "0", "70044" (sessie verlopen door aanmeldfrequentie), "50133" (sessie ongeldig na wachtwoordwijziging), "50173" (token ingetrokken).

### AADUserRiskEvents

Detecties van Identity Protection per gebruiker: Id, RequestId, CorrelationId, UserId, UserPrincipalName, UserDisplayName, RiskEventType, RiskLevel, RiskState, RiskDetail, DetectionTimingType (realtime of offline), Source, Activity, ActivityDateTime, DetectedDateTime, LastUpdatedDateTime, IpAddress, Location (dynamic), AdditionalInfo (dynamic), TokenIssuerType, OperationName, TenantId. TimeGenerated is wanneer de detectie geschreven is; bij offline detecties is dat uren na ActivityDateTime. In de ruis: unfamiliarFeatures (laag, realtime) bij aanmeldingen in het buitenland. In Vrijdagmiddag: anomalousToken (medium, offline) voor het hergebruikte token.

### AuditLogs

Het auditlog van Entra ID: wijzigingen in de directory. Kolommen volgens de tabelreferentie van Azure Monitor: Id, OperationName, OperationVersion, Category, Result, ResultType, ResultSignature, ResultDescription, ResultReason, DurationMs, ActivityDateTime, ActivityDisplayName, AADOperationType, AADTenantId, CorrelationId, Identity, Level, Location, LoggedByService, InitiatedBy, TargetResources en AdditionalDetails (alle drie dynamic), Resource, ResourceGroup, ResourceId, ResourceProvider, SourceSystem.

- **Ruis:** Update user, Add member to group, Remove member from group, Reset user password (door een beheerder), Change user password (door de gebruiker zelf), en af en toe toestemming voor een onschuldige app (alleen User.Read of openid profile).
- **Toestemming aan een app** zoals de Sentinel-detecties hem lezen: drie rijen onder één CorrelationId. Add service principal (alleen de eerste keer in de tenant), Add delegated permission grant, Consent to application. Category ApplicationManagement, LoggedByService "Core Directory", de gebruiker in InitiatedBy.user (userPrincipalName, ipAddress), de app als ServicePrincipal in TargetResources. In modifiedProperties staat ConsentAction.Permissions met `ConsentType: Principal, Scope: ...`; de detecties parsen precies die twee stukken.
- **Niet bevestigd:** de volledige tekst van ConsentAction.Permissions (hier alleen ConsentType en Scope), het formaat van Id, en of Add service principal bij gebruikerstoestemming de gebruiker of de app als initiator heeft (hier de gebruiker).

Vertraging: gemiddeld zes minuten.

### MicrosoftGraphActivityLogs

Elke aanroep van Microsoft Graph, door een app namens een gebruiker of namens zichzelf. Kolommen en typen volgens de tabelreferentie: AadTenantId, ApiVersion, AppId, ClientAuthMethod (int: 0 public client, 1 secret, 2 certificaat), ClientRequestId, ConditionalAccessStatus, DeviceId, DurationMs (int), IdentityProvider, IPAddress, Location (de regio die het verzoek afhandelde), OperationId, RequestId, RequestMethod, RequestUri, ResponseSizeBytes (int), ResponseStatusCode (int), Roles, Scopes, ServicePrincipalId, SessionId, SignInActivityId, TenantId, TokenIssuedAt, UniqueTokenId, UserAgent, UserId (de object-id, geen UPN), Wids.

Ruis: Teams en Outlook die profiel, agenda, chats en aanwezigheid ophalen, een fractie van een echte tenant. Vertraging: gemiddeld negen minuten. In het echt moet deze log per tenant worden aangezet en kost hij opslag; veel werkplekken hebben hem niet.

## Niet in v1

ThreatIntelligenceIndicator, ASIM-functies. Zie ONTWERP.md "Open keuzes".

## Watchlist

Sentinel bewaart watchlists in de tabel `Watchlist`: een rij per item met WatchlistAlias, WatchlistName, SearchKey, WatchlistItem (dynamic, het item zelf), _DTItemId, LastUpdatedTimeUTC, CreatedBy, UpdatedBy. De functie `_GetWatchlist('Admins')` geeft de items plat terug: _DTItemId, LastUpdatedTimeUTC, SearchKey en daarna elk veld van het item als string, zoals in het portaal. Vier lijsten: Admins (Account, Owner, Reason), ServiceAccounts (Account, Owner, AllowedHosts, Reason), Scanners (IpAddress, Owner, Tool, Reason), VIP (Upn, Role, Reason). De rijen staan aan het begin van het bereik van de dataset, zodat elke tijdkiezer ze ziet.
