# Realisme: wat nog niet klopt

Uitkomst van de zelfcontrole na MP1: honderd willekeurige rijen per tabel gelezen, verdelingen geteld, vergeleken met wat een echte Sentinel-werkruimte laat zien. Per punt staat wat er nu staat, waarom het afwijkt en wanneer het wordt opgelost. Niets hiervan blokkeert MP2; een reviewer van een echt SOC zou ze wel noemen.

## Bevestigd met bronnen

- PAN-OS CEF: subtype in DeviceEventClassID, type in Activity, cs1 Rule, cs2 URLCategory, cs3 VirtualLocation, cs4 FromZone, cs5 ToZone, cs6 LogSetting, cn1 SessionID, cn2 PacketsTotal, cn3 SessionDuration (voorbeeldregel in de PAN-documentatie van de traffic-CEF-velden).
- GlobalProtect-velden heten PanOSGateway, PanOSPrivateIPv4, PanOSEventIDValue en komen in Sentinel in AdditionalExtensions terecht (PAN-documentatie GlobalProtect CEF fields; Microsoft Tech Community over de header met zes velden).
- Sentinel SecurityIncident: een rij per wijziging, lezen met `arg_max(TimeGenerated, *) by IncidentNumber`. Zo opgebouwd.
- Windows: Level "8" bij audit success en "16" bij failure, LogonProcessName met de echte spaties ("User32 ", "NtLmSsp "), 7045 alleen in het System-log.

## Open punten, gesorteerd op wat een senior als eerste ziet

| # | Tabel | Wat er nu staat | Wat een echte omgeving laat zien | Wanneer |
| --- | --- | --- | --- | --- |
| 1 | SecurityEvent | 4688 vooral op servers; werkstations loggen alleen de sessies die de generator start (1 tot 5 processen per sessie). | Een werkstation met commandline-auditing logt honderden 4688's per uur. Het volume is hier bewust laag gehouden voor de snelheid (zie TIJD.md, historie). | MP2: als de KQL-laag per uur kan pagineren, dichtheid omhoog voor 4688 op werkstations. |
| 2 | SecurityEvent | 4625 ongeveer 80 per dag op 300 werkstations en 50 servers. | Meer, en vooral van stale credentials op services, geplande taken en gemapte schijven. Er is nu een kleine bron daarvan (svc_legacy, svc_report). | MP3 bij het schrijven van dienst A: per scenario kijken of de ruis genoeg is. |
| 3 | SigninLogs | Alleen interactieve aanmeldingen. | AADNonInteractiveUserSignInLogs is in werkelijkheid tien keer zo groot en is de tabel waarin token replay zichtbaar wordt. | Buiten scope van project 1; genoteerd voor level 3. |
| 4 | SigninLogs | Risicovelden bijna altijd "none"; `RiskEventTypes_V2` alleen unfamiliarFeatures. | Identity Protection geeft ook anonymizedIPAddress, impossibleTravel, passwordSpray; en een risico-aanmelding krijgt een apart AADUserRiskEvents-record. | MP3 voor de scenario's die het nodig hebben. |
| 5 | EmailEvents | DetectionMethods en ConfidenceLevel als JSON-string, zoals in Defender. LatestDeliveryAction en LatestDeliveryLocation ontbreken. | ZAP (zero-hour purge) is precies het verschil tussen DeliveryAction en LatestDeliveryAction. Zonder die kolommen kan een scenario "afgeleverd, daarna verwijderd" niet spelen. | MP3: kolommen toevoegen zodra dienst A het nodig heeft (schema plus generator). |
| 6 | CommonSecurityLog | Geen aparte proxy; URL-filtering komt van de firewall. ReceiptTime is een getal als string. | Veel telco's hebben nog een losse proxy (Zscaler, Squid). ReceiptTime in Sentinel is een tekstveld met een datum. | Blijft zo tot KPN zegt welke producten zij hebben. |
| 7 | CommonSecurityLog | GlobalProtect-rijen: `DeviceEventClassID` globalprotect, `Activity` GLOBALPROTECT, gebeurtenis in AdditionalExtensions. | De exacte headerindeling van GlobalProtect-CEF uit de firewall zelf (niet Strata Logging Service) is niet uit een primaire bron bevestigd. | Controleren op een echte export zodra beschikbaar. |
| 8 | DnsEvents | Alleen A, AAAA en een handvol NXDOMAIN; geen TXT, SRV, PTR in de ruis. | Echte DNS-logs zitten vol SRV (_ldap, _kerberos), PTR van de SIEM zelf, en TXT van mailauthenticatie. | MP2 (goedkoop, één middag). |
| 9 | Syslog | Zeven processen, korte berichten. Geen auditd, geen kernel. | Een Linux-estate heeft auditd (type=USER_AUTH), systemd-logind, kernel iptables. | Alleen als een scenario Linux nodig heeft. |
| 10 | DeviceNetworkEvents | 60 procent van de websessies krijgt een EDR-rij. | MDE dedupliceert per proces en bestemming binnen een venster; de verhouding klopt grofweg, de deduplicatie zelf niet. | Laag; niemand telt deze rijen met de hand. |
| 11 | DeviceProcessEvents | SHA1, SHA256, MD5 zijn afgeleid van het pad, niet van een bestand. Twee machines met hetzelfde pad geven dezelfde hash (dat klopt), een andere versie van hetzelfde bestand niet (dat klopt niet). | Echte hashes verschillen per build; VirusTotal-lookups werken hier dus niet. | Genoteerd: in de debrief staat expliciet dat hashes fictief zijn. |
| 12 | Event | Sysmon alleen EventID 1 en 3. Geen 11 (bestand), 13 (register), 22 (DNS). | Een Sysmon-config als SwiftOnSecurity geeft vooral 11, 13 en 22. | MP3 wanneer een scenario persistence via register speelt. |
| 13 | CrmAudit_CL, SimChange_CL, PortalLogin_CL, ServiceDesk_CL | Placeholder-veldnamen; swaps ongeveer 15 per dag op 50.000 klanten (0,9 procent per maand). | Echte veldnamen komen van KPN na screening en NDA en blijven intern. Het swapvolume is een aanname, niet gemeten. | Blijft placeholder in de publieke repo. |
| 14 | ServiceDesk_CL | Transcripties zijn sjablonen van twee zinnen. | Echte notities zijn rommelig: afkortingen, typefouten, half Engels. | MP3: dienst A krijgt handgeschreven transcripties voor de rijen die ertoe doen. |
| 15 | SecurityAlert | Opgelost in MP2: Entities en ExtendedProperties zijn JSON-tekst (schema: string), met een `$id` per entiteit. `mv-expand Entities` zonder `todynamic()` geeft dezelfde fout als in Sentinel. | Klopt nu. De `$id`-nummering (vanaf 3) is een aanname. | Gedaan. |
| 16 | SecurityIncident | Opgelost in MP2: dezelfde regel op dezelfde entiteit binnen vijf uur na aanmaak komt in het open incident; elke toevoeging is een nieuwe rij met de bijgewerkte AlertIds, LastActivityTime en alertsCount, en latere rijen (opgepakt, gesloten) krijgen de alert ook. Een gesloten incident wordt niet heropend. | `ModifiedBy` bij zo'n toevoeging is hier "Incident creation"; de echte waarde is niet bevestigd. | Gedaan. |
| 17 | Alle tabellen | Dichtheid 1 geeft 6 tot 10 SIEM-incidenten per dienst van acht uur. De ontwerpwachtrij van 20 tot 40 komt voor het grootste deel uit NOC, klantenservice, fraudedesk en mail, niet uit de SIEM. | Klopt met een klein SOC. Voor level 2b kan de dichtheid omhoog. | Geen actie. |
| 18 | Tijd | Historie van zes dagen op 10 procent dichtheid: "is dit normaal voor deze gebruiker" werkt voor volume, niet voor zeldzame gebeurtenissen. | Een echte werkruimte heeft 90 dagen. | Bewust; staat in TIJD.md. |
| 19 | Snelheid | Volledige historie plus eerste dienstuur op dichtheid 1: 2,7 tot 4,6 seconden in Node afhankelijk van de machine, 330.000 tot 420.000 rijen. Doel was 2 seconden. Queries zelf zijn snel (zie KQL.md), behalve een `union withsource` over alle tabellen (ruim een seconde). | Niet van toepassing. | MP3 deels: de generator loopt in stappen met een voortgangsbalk (10 tot 25 seconden in de dev-server, 3 seconden in Node). Tijdens de dienst wordt elk simuur het volgende uur gegenereerd op de hoofdthread; dat geeft een korte hapering. Worker: later. |

## Wat ik niet heb kunnen controleren

- Of de verhouding Intra-org, Inbound en Outbound mail (60/25/15) klopt voor een telco van 2.500 man. Gevoelsmatig juist; geen bron.
- Of 0,7 interactieve aanmeldingen per medewerker per drukke uur klopt. Entra-tenants met Windows Hello zien minder, met veel browsersessies meer.
- Exacte tekst van Defender-velden `DetectionMethods` per detectiemethode; de gebruikte namen (Spoof external domain, URL malicious reputation, Mixed analysis detection, Impersonation brand, Fingerprint matching, General filter, Bulk) komen uit de documentatie, de JSON-vorm `{"Phish":["..."]}` ook.
