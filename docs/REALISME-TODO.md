# Realisme: wat nog niet klopt

Uitkomst van de zelfcontrole na MP1: honderd willekeurige rijen per tabel gelezen, verdelingen geteld, vergeleken met wat een echte Sentinel-werkruimte laat zien. Per punt staat wat er nu staat, waarom het afwijkt en wanneer het wordt opgelost. Niets hiervan blokkeert MP2; een reviewer van een echt SOC zou ze wel noemen.

## Bevestigd met bronnen

- PAN-OS CEF: subtype in DeviceEventClassID, type in Activity, cs1 Rule, cs2 URLCategory, cs3 VirtualLocation, cs4 FromZone, cs5 ToZone, cs6 LogSetting, cn1 SessionID, cn2 PacketsTotal, cn3 SessionDuration (voorbeeldregel in de PAN-documentatie van de traffic-CEF-velden).
- GlobalProtect-velden heten PanOSGateway, PanOSPrivateIPv4, PanOSEventIDValue en komen in Sentinel in AdditionalExtensions terecht (PAN-documentatie GlobalProtect CEF fields; Microsoft Tech Community over de header met zes velden).
- Sentinel SecurityIncident: een rij per wijziging, lezen met `arg_max(TimeGenerated, *) by IncidentNumber`. Zo opgebouwd.
- Windows: Level "8" bij audit success en "16" bij failure, LogonProcessName met de echte spaties ("User32 ", "NtLmSsp "), 7045 alleen in het System-log.

## Open punten, gesorteerd op wat een senior als eerste ziet

| #   | Tabel                                                     | Wat er nu staat                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Wat een echte omgeving laat zien                                                                                                                                               | Wanneer                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | SecurityEvent                                             | 4688 vooral op servers; werkstations loggen alleen de sessies die de generator start (1 tot 5 processen per sessie).                                                                                                                                                                                                                                                                                                                                                                                                                                             | Een werkstation met commandline-auditing logt honderden 4688's per uur. Het volume is hier bewust laag gehouden voor de snelheid (zie TIJD.md, historie).                      | MP2: als de KQL-laag per uur kan pagineren, dichtheid omhoog voor 4688 op werkstations.                                                                                                                                          |
| 2   | SecurityEvent                                             | 4625 ongeveer 80 per dag op 300 werkstations en 50 servers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Meer, en vooral van stale credentials op services, geplande taken en gemapte schijven. Er is nu een kleine bron daarvan (svc_legacy, svc_report).                              | Sinds v0.1.16 een vast ritme van verouderde wachtwoorden; verder bij dienst A per scenario kijken.                                                                                                                               |
| 3   | SigninLogs                                                | Interactieve aanmeldingen; de niet-interactieve staan sinds v0.1.9 in AADNonInteractiveUserSignInLogs, op ongeveer anderhalf keer het volume.                                                                                                                                                                                                                                                                                                                                                                                                                    | AADNonInteractiveUserSignInLogs is in werkelijkheid tien keer zo groot en is de tabel waarin token replay zichtbaar wordt.                                                     | Opgelost in v0.1.9 voor de tabel en de token replay van Vrijdagmiddag. Het volume blijft lager dan echt, om de laadtijd.                                                                                                         |
| 4   | SigninLogs                                                | AADUserRiskEvents bestaat sinds v0.1.9: unfamiliarFeatures (realtime) in de ruis, anomalousToken (offline) in Vrijdagmiddag. RiskEventTypes_V2 gebruikt alleen echte namen (unfamiliarFeatures, unlikelyTravel).                                                                                                                                                                                                                                                                                                                                                 | Identity Protection geeft ook anonymizedIPAddress, impossibleTravel, passwordSpray; en een risico-aanmelding krijgt een apart AADUserRiskEvents-record.                        | Deels opgelost in v0.1.9; anonymizedIPAddress staat sinds v0.1.14 in de ruis. passwordSpray hoort niet in ruis: Identity Protection geeft die pas als een spray gelukt is.                                                       |
| 5   | EmailEvents                                               | Opgelost in v0.1.6, bijgesteld in v0.1.8. EmailPostDeliveryEvents heeft de ZAP-rijen, met de ActionTypes van Microsoft Learn. Een ZAP streamt ook een nieuwe EmailEvents-rij met DeliveryLocation Quarantine. LatestDelivery* blijft leeg (niet in de Streaming API).                                                                                                                                                                                                                                                                                            | ZAP (zero-hour purge) is precies het verschil tussen DeliveryAction en LatestDeliveryAction. Zonder die kolommen kan een scenario "afgeleverd, daarna verwijderd" niet spelen. | Gedaan.                                                                                                                                                                                                                          |
| 6   | CommonSecurityLog                                         | Geen aparte proxy; URL-filtering komt van de firewall. ReceiptTime is een getal als string.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Veel telco's hebben nog een losse proxy (Zscaler, Squid). ReceiptTime in Sentinel is een tekstveld met een datum.                                                              | Blijft zo tot KPN zegt welke producten zij hebben.                                                                                                                                                                               |
| 7   | CommonSecurityLog                                         | GlobalProtect-rijen: `DeviceEventClassID` globalprotect, `Activity` GLOBALPROTECT, gebeurtenis in AdditionalExtensions.                                                                                                                                                                                                                                                                                                                                                                                                                                          | De exacte headerindeling van GlobalProtect-CEF uit de firewall zelf (niet Strata Logging Service) is niet uit een primaire bron bevestigd.                                     | Controleren op een echte export zodra beschikbaar.                                                                                                                                                                               |
| 8   | DnsEvents                                                 | Sinds v0.1.10 ook SRV (_ldap._tcp en _kerberos._tcp per AD-site, van alle domeinleden), PTR van de logcollector LNX-LOG01 voor de apparaten die naar hem sturen, en TXT van de mailgateway MX-01 (SPF, _dmarc en de DKIM-sleutel van de afzender). Een afzender zonder DMARC geeft Name Error op _dmarc.                                                                                                                                                                                                                                                         | Echte DNS-logs zitten vol SRV (_ldap, _kerberos), PTR van de SIEM zelf, en TXT van mailauthenticatie.                                                                          | Gedaan in v0.1.10. Dat MX-01 de DC als resolver gebruikt is een aanname.                                                                                                                                                         |
| 9   | Syslog                                                    | Zeven processen, korte berichten. Geen auditd, geen kernel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Een Linux-estate heeft auditd (type=USER_AUTH), systemd-logind, kernel iptables.                                                                                               | Alleen als een scenario Linux nodig heeft.                                                                                                                                                                                       |
| 10  | DeviceNetworkEvents                                       | 60 procent van de websessies krijgt een EDR-rij.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | MDE dedupliceert per proces en bestemming binnen een venster; de verhouding klopt grofweg, de deduplicatie zelf niet.                                                          | Laag; niemand telt deze rijen met de hand.                                                                                                                                                                                       |
| 11  | DeviceProcessEvents                                       | SHA1, SHA256, MD5 zijn afgeleid van het pad, niet van een bestand. Twee machines met hetzelfde pad geven dezelfde hash (dat klopt), een andere versie van hetzelfde bestand niet (dat klopt niet).                                                                                                                                                                                                                                                                                                                                                               | Echte hashes verschillen per build; VirusTotal-lookups werken hier dus niet.                                                                                                   | Genoteerd: in de debrief staat expliciet dat hashes fictief zijn.                                                                                                                                                                |
| 12  | Event                                                     | Sinds v0.1.10 ook 11 (FileCreate), 13 (RegistryEvent SetValue) en 22 (DnsQuery) op elke host met Sysmon, met de veldnamen van het Sysmon-schema in EventData. Dienst B: het bestand wns.exe (11), de servicesleutel WinNetSvc (13) en de eerste C2-lookup (22) op JMP-01.                                                                                                                                                                                                                                                                                        | Een Sysmon-config als SwiftOnSecurity geeft vooral 11, 13 en 22.                                                                                                               | 7, 10 en 12 sinds v0.1.15.                                                                                                                                                                                                       |
| 13  | CrmAudit_CL, SimChange_CL, PortalLogin_CL, ServiceDesk_CL | Placeholder-veldnamen; swaps ongeveer 15 per dag op 50.000 klanten (0,9 procent per maand).                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Echte veldnamen komen van KPN na screening en NDA en blijven intern. Het swapvolume is een aanname, niet gemeten.                                                              | Blijft placeholder in de publieke repo.                                                                                                                                                                                          |
| 14  | ServiceDesk_CL                                            | Sinds v0.1.10 zijn de notities die ertoe doen rommelig: afkortingen (mdw, ww, nr), half Engels (caller, verified), een typefout, een ontbrekende punt; per seed anders. Namen, nummers en ticketnummers blijven heel, zodat zoeken werkt. De ruis houdt sjablonen.                                                                                                                                                                                                                                                                                               | Echte notities zijn rommelig: afkortingen, typefouten, half Engels.                                                                                                            | Gedaan in v0.1.10 voor de nachtdienst (simwissel en reset) en de wijziging van de nachtbeheerder.                                                                                                                                |
| 15  | SecurityAlert                                             | Opgelost in MP2: Entities en ExtendedProperties zijn JSON-tekst (schema: string), met een `$id` per entiteit. `mv-expand Entities` zonder `todynamic()` geeft dezelfde fout als in Sentinel.                                                                                                                                                                                                                                                                                                                                                                     | Klopt nu. De `$id`-nummering (vanaf 3) is een aanname.                                                                                                                         | Gedaan.                                                                                                                                                                                                                          |
| 16  | SecurityIncident                                          | Opgelost in MP2: dezelfde regel op dezelfde entiteit binnen vijf uur na aanmaak komt in het open incident; elke toevoeging is een nieuwe rij met de bijgewerkte AlertIds, LastActivityTime en alertsCount, en latere rijen (opgepakt, gesloten) krijgen de alert ook. Een gesloten incident wordt niet heropend, ook niet als de analist het sloot (v0.1.17).                                                                                                                                                                                                    | `ModifiedBy` bij zo'n toevoeging is hier "Incident creation"; de echte waarde is niet bevestigd.                                                                               | Gedaan.                                                                                                                                                                                                                          |
| 17  | Alle tabellen                                             | Dichtheid 1 geeft 6 tot 10 SIEM-incidenten per dienst van acht uur. De ontwerpwachtrij van 20 tot 40 komt voor het grootste deel uit NOC, klantenservice, fraudedesk en mail, niet uit de SIEM.                                                                                                                                                                                                                                                                                                                                                                  | Klopt met een klein SOC. Voor level 2b kan de dichtheid omhoog.                                                                                                                | Geen actie.                                                                                                                                                                                                                      |
| 18  | Tijd                                                      | Zeven dagen historie, de laatste twaalf uur vol en daarvoor 10 procent dichtheid (sinds v0.1.12; was 24 uur vol): "is dit normaal voor deze gebruiker" werkt voor volume, niet voor zeldzame gebeurtenissen.                                                                                                                                                                                                                                                                                                                                                     | Een echte werkruimte heeft 90 dagen.                                                                                                                                           | Bewust; staat in TIJD.md.                                                                                                                                                                                                        |
| 19  | Snelheid                                                  | Opgelost op 4 dec 2026: historie plus eerste dienstuur 1,3 s in Node en 1,4 s in de browser (was 2,5 tot 4,6 s in Node en 8 tot 25 s in de browser). Twee oorzaken: elke tabel werd elk uur helemaal opnieuw gesorteerd (nu alleen het nieuwe uur, in de rest gevoegd), en per websessie werd de eigenaar van een werkstation lineair gezocht tussen 2.500 medewerkers (nu een opzoektabel). Het laadscherm liep op requestAnimationFrame en stond stil in een tab op de achtergrond; nu een MessageChannel. `npx tsx scripts/profile-load.ts` meet het opnieuw. | Niet van toepassing.                                                                                                                                                           | Gedaan. Met de nieuwe tabellen van v0.1.9 en v0.1.10 liep het weer op tot 2,1 tot 2,5 s; in v0.1.12 terug naar 1,3 tot 1,5 s (zie het blok hieronder en TIJD.md). Een `union withsource=Tbl *` over de hele week: 0,6 tot 1,4 s. |

## Wat ik niet heb kunnen controleren

- Of de verhouding Intra-org, Inbound en Outbound mail (60/25/15) klopt voor een telco van 2.500 man. Gevoelsmatig juist; geen bron.
- Of 0,7 interactieve aanmeldingen per medewerker per drukke uur klopt. Entra-tenants met Windows Hello zien minder, met veel browsersessies meer.
- Exacte tekst van Defender-velden `DetectionMethods` per detectiemethode; de gebruikte namen (Spoof external domain, URL malicious reputation, Mixed analysis detection, Impersonation brand, Fingerprint matching, General filter, Bulk) komen uit de documentatie, de JSON-vorm `{"Phish":["..."]}` ook.

## Dienst B (MP6)

- Het lookalike-domein noordkabel-servicedesk.example krijgt een eigen SPF/DKIM met DMARC-beleid quarantine, zodat de authenticatie pass staat voor dat domein maar niet aligned met noordkabel.example. Dat is de les van de dienst. Of een aanvaller in de praktijk DMARC quarantine kiest in plaats van none: beide komen voor; none zou ook pass (bestguess) geven.
- MFA-moeheid als vector: drie ResultType 500121 gevolgd door een succes met MfaDetail authMethod "Mobile app notification". Realistisch; AiTM (token theft) is de modernere variant en staat in de ontwerp-backlog (v2), niet hierin.
- De exfil is een enkele proxy-sessie van 180 MB in een keer. In het echt gaat dat vaak in brokken; een enkele grote POST is didactisch duidelijker en nog steeds plausibel.
- Frictie 2b: de EDR-agent op JMP-01 "uit" is een bronuitval op DeviceProcessEvents voor die host, al vanaf een week voor de dienst, en de CMDB en de entiteitspagina zeggen op 2b ook "EDR-agent: nee". De speler ziet de recon dus alleen in SecurityEvent 4688. De firewall-vertraging van 20 minuten geldt voor de hele CommonSecurityLog-tabel (firewall en proxy samen), niet alleen de proxy; het NOC meldt de wachtrij op de forwarder in #noc, en `ingestion_time()` laat het verschil zien.
- De Kerberos-tickets (4768/4769) op de DC bij de RDP zijn toegevoegd; of elke service-ticketaanvraag die een echte RDP-sessie genereert een-op-een klopt, is niet tegen een echte capture gecontroleerd.

## Toegankelijkheid en unslop (MP7)

- Toetsenbordfocus: een duidelijke accentring op `:focus-visible`, zodat muisklikken de rustige stijl houden maar tabben altijd zichtbaar is. De hele werkplek is zonder muis te bedienen; tabbladen sluiten kan nu ook met Enter of spatie.
- Beweging: `prefers-reduced-motion` zet animaties en overgangen uit voor wie dat in het systeem heeft gekozen, zonder de toestandswijziging zelf te verliezen.
- Contrast gemeten tegen WCAG AA: koptekst 14,7:1, labels en lopende tekst 6,2:1, knoppen 13,2:1. Allemaal boven de eis van 4,5:1 voor normale tekst.
- Geluid: elke handeling is een losse tik van onder een kwart seconde; niets loopt door. Geen pop-ups, geen modale vensters; meldingen staan in de kamer en op papier, niet in een dialoog.
- De zeven CERT-vragen, de L2-hints, de klokfactoren en de ruisverhouding staan op hun ontwerpwaarde. Afstellen gebeurt op de nulmeting met echte spelers; het protocol en de meetsjabloon staan in docs/PLAYTEST-1.md.

## Eigen speelronde (4 dec 2026)

Dienst B zelf gespeeld op niveau 1, seed phish-01, als analist die de dienst niet kent. Wat nep of fout was, en wat ermee gedaan is:

- **De briefing verklapte de aanval** (lookalike-domein, wie klikte, MFA) en de dienstnaam ook. Nu heet de dienst "Donderdagochtend" met een neutrale briefing; het onderwerp staat in een nieuw veld `meta.topic` dat alleen de trainer en de debrief tonen. Een test bewaakt dat naam en briefing geen antwoord bevatten.
- **De phishingmail kwam nooit in het SOC-postvak**, terwijl de dienst "headers lezen" verwacht. Elke geopende mail (ook de overdracht) telde daarvoor. Nu komt om 09:09 de door de medewerker gemelde mail binnen, met het origineel en de echte headers eronder (nieuw: `forwarded` op een mail-inject), en telt alleen het openen van die mail.
- **Het transcript zei "haar wachtwoord"** terwijl het slachtoffer per seed wisselt. Nu neutraal.
- **De achtergrondchat hoorde bij geen enkele dienst**: de nachtploeg meldde zich om 13:30 voor een dienst van 23:00, en een nachtdienst kreeg "Goedemorgen" en "Drukke ochtend". Nu volgt de chat het dagdeel (dag, avond, nacht), meldt de vertrekkende analist zich een half uur voor de start, en heet de overdrachtsmail naar de vorige dienst (nacht-, dag- of avonddienst). De vertrekkende analist is een eigen persoon in het rooster, niet de shift lead.
- **Eén phishingcampagne gaf zes High-incidenten**, een per ontvanger. Defender bundelt een campagne; NK-008 maakt nu een alert per afzender en onderwerp met alle ontvangers als mailbox-entiteit.
- **Entity-`$id`'s waren dubbel** zodra een alert twee entiteiten van hetzelfde type had. Nu oplopend vanaf 2.
- "1 handelingen" in de trainerstrook, en het versienummer stond nog op 0.0.1.

Wat ik gezien heb maar zo laat: vier dagen oude NXDOMAIN-incidenten staan nog open en ongetoewezen met een SLA van min vijf dagen. Dat is de bekende kapotte regel uit de overdracht (TUN-118), maar een senior vraagt zich af waarom de vorige ploegen ze niet sloten. Kandidaat voor de nulmeting: vinden spelers het storend of juist echt.

### Niveau 2a en 2b, zelfde dag

2a en 2b uitgespeeld, eerst als zorgvuldige analist en dan als haastige. Beide rondes staan nu als test in `tests/playthrough-b.test.ts`: de zorgvuldige haalt 100, de haastige (sluit de aanmelding als vals alarm, escaleert de net-group-alert) blijft onder de 50.

- **Isoleren en blokkeren via het NOC telden nooit mee.** Het subtype van een chatverzoek zit in `detail.action`, de nakijker keek alleen een laag hoger. De matcher kijkt nu ook in de actie.
- **Een hele query als bewijs vastleggen telde niet als bookmark.** `logs.bookmark` dekt nu ook `logs.bookmark.query`; een geweigerde sluiting telt nog steeds niet als sluiting.
- **Twee handelingen in dezelfde gesimuleerde milliseconde** (klok op pauze: ticket opslaan en dan overdragen) gaven een volgordefout. Bij gelijke tijd beslist nu de volgorde in het journaal.
- **Een incident uit de nacht met een SLA die een minuut na de start afliep** was onhaalbaar. Geërfde incidenten krijgen minstens het eerste kwartier. Een incident meteen sluiten telt ook als oppakken.
- **Het NOC sprak zichzelf tegen**: eerst "op DC-01 loopt CHG-26-1201", daarna "geen change gevonden voor DC-01", en isolatie en blokkade werden dubbel bevestigd. Heeft de dienst een eigen antwoord, dan valt het algemene weg. Het NOC vraagt ook niet meer om een incidentnummer dat al in het verzoek staat.
- **CERT zweeg na een vroege escalatie.** CERT vroeg terecht door, maar het ticket opslaan met de antwoorden deed niets. Nu leest de piket het ticket en neemt over zodra de zeven vragen beantwoord zijn.
- **In de debrief stond letterlijk `{victim}`** in de tijdlijn en de senior-voorbeelden. De cast wordt nu in alle teksten van de dienst ingevuld, behalve in patronen en queries.
- **Het senior-voorbeeld voor "Open incidenten" haalde de eigen eis niet** (geen incidentnummer). Nummers verschillen per seed; `{nr:deel van de titel}` wordt nu het nummer van deze run. Een test eist dat elk senior-voorbeeld zijn eigen rubriek haalt, in elke dienst.
- **"Wat in het echt langer duurt" en "Wat pas dagen later komt" zeiden hetzelfde**, met "niet vannacht" in een ochtenddienst. "Later" gaat nu over wat er echt dagen later binnenkomt: het forensisch rapport en de vraag van de privacy officer.
- **De frictie bleef onzichtbaar**, ook achteraf. De debrief heeft op 2b een blok "Wat er deze dienst haperde" met de uitleg van de storing en de vertraging.
- **Op niveau 2a en 2b stond rechtsboven "SOC-analist L1"**, terwijl die niveaus als L2-onderzoeker gespeeld worden. De rol volgt nu het niveau.
- **De jump host draaide IIS** (`w3wp.exe` met app pool KlantPortaal) en SQL Server. Die processen horen nu alleen op app-servers en SQL-servers.

### Rustige nacht en niveau 0, zelfde dag

De nachtdienst opnieuw gespeeld, en daarna dienst B op niveau 0 en alle vensters op 1440x900. Ook deze rondes staan als test in `tests/playthrough-nacht.test.ts` en `tests/playthrough-b.test.ts`.

- **De VPN-beller stond niet in de data.** Je kon de melding niet natrekken. Nu heeft de beller een eigen spoor: een wachtwoordwijziging een paar uur voor de dienst, mislukte VPN-aanmeldingen (50126) in de nacht en later een gelukte. De naam en rol komen uit de cast.
- **Het admin-account en het changenummer klopten niet met de rest** van de dienst. Het account volgt nu de vorm `adm-voornaam.achternaam`. De change is overal CHG-26-1188.
- **Nachtelijke admin-aanmeldingen in de achtergrond hadden geen verklaring.** Een senior zoekt dan een storingsticket. Elke aanmelding buiten kantoortijd heeft nu een INC-ticket in ServiceDesk_CL, 8 tot 25 minuten ervoor, op naam van die admin.
- **Een incident dat na de overdracht binnenkwam telde mee voor de SLA**, terwijl je dan al weg bent. Het telt nu niet meer mee.
- **De rondleiding van dienst B was op niveau 0 onspeelbaar.** Stappen wezen naar mails die op niveau 0 nooit kwamen. De mails komen nu op elk niveau en de rondleiding loopt in acht stappen langs de vensters.
- **Een proces-entiteit stond als ruwe JSON in de chip.** Nu toont de chip de opdrachtregel, bij een bestand de naam en bij een registersleutel hive en pad.
- **Het NOC-antwoord toonde `{netadminName}`**. Antwoorden worden nu ook ingevuld.
- **Senior-voorbeelden noemen het account en het tijdstip van deze run**: `{account:deel van de titel}` en `{first:deel van de titel}`.
- **Het escalatieformulier, de NOC-verzoeken en het ticket begonnen op "Zonder incident"**, ook met een incident open op het scherm. Nu starten ze op het incident dat je bekijkt, zolang dat open is.
- **Tijden in de incidentlijst en het detail hadden geen tijdzone.** De kolommen en velden heten nu "First activity (UTC)" enzovoort.
- **De beschrijving van niveau 0 klopte niet voor dienst B.** Daar zit wel een incident in. Nu staat er wat het niveau is: een rondleiding op een langzamere klok.
- **Het startscherm vroeg elke keer opnieuw je naam.** De naam blijft nu bewaard in deze browser.

### De nacht op niveau 2a en 2b

De nachtdienst had alleen niveau 0 en 1, met de belofte in de debrief: "De nacht dat het niet zo is, is dit de ingang." Die nacht is er nu, op 2a en 2b.

- **De VPN-beller is de ingang.** Die middag kreeg iemand bij het callcenter met beveiligingsvragen een nieuwe simkaart voor de zakelijke lijn van de beller. Daarna liet die persoon de IT-servicedesk het wachtwoord resetten, met een sms-code naar die lijn. 's Nachts zit de aanvaller op de VPN, zoekt ruim twintig klanten op in de CRM en zet twee klantnummers om, met override en zonder verificatie. De echte medewerker merkt alleen dat de VPN het wachtwoord niet meer neemt, en dat de zakelijke telefoon "geen service" geeft.
- **Het spoor staat in de tabellen waar het in het echt staat**: SimChange_CL en CrmAudit_CL voor de wissels, ServiceDesk_CL voor de reset, SigninLogs en CommonSecurityLog voor de aanmeldingen. De fraudedesk en het NOC antwoorden op verzoeken met de feiten van deze seed.
- **Het tweede incident is de beheerdersaanmelding** van de wachtdienst: legitiem, met een change of storingsticket. Sluiten als Benign Positive.
- **Frictie op 2b:** SimChange_CL is leeg omdat de koppeling met het provisioningsysteem stil ligt, en SigninLogs komt een kwartier te laat binnen. De fraudedesk kijkt direct in het provisioningsysteem en de VPN-gateway loopt op tijd.
- **Een wachtwoordreset is hier het verkeerde antwoord**: de sms-code gaat naar de aanvaller, en een reset verbreekt de lopende VPN-sessie niet. Goed is: het adres laten blokkeren via het NOC, de nummers laten bevriezen via de fraudedesk, en escaleren naar CERT.
- **De AVG-melding** is de twijfel in de debrief, geen eis: die beslist de privacy officer binnen 72 uur na kennisneming. Het meldingencijfer gebruikt nu de eigen uitleg van de dienst, in plaats van een vaste zin die bij een dienst met een incident niet klopte.
- **De overdracht noemde incidenten van een vorige nacht als gewoon "New"**, zonder een woord over hoe lang ze er al liggen. Nu zegt de vertrekkende analist het erbij: "ligt er al sinds 05:00; niemand is eraan toegekomen", of het aantal dagen.
- **Het transcript van de beller zei "haar" en "zij"**, terwijl de beller per seed wisselt. Nu neutraal.
- **De query van een eigen alertregel hield `{victim}` letterlijk.** Die wordt nu ingevuld, ook in dienst B.
- **De desk herkende een nummer alleen in precies de vorm uit de data** (+316...). Nu werkt 06, +316 en 00316, met of zonder spaties.
- Een onbekend kanaal liet de hele werkplek leeg achter. Nu toont het chatvenster dan een kanaal zonder mensen.

### Nacht 2a door de interface gespeeld

- **De wachtrij was een week diep.** Een nieuwe analist begon met tientallen open incidenten van dagen terug. Nu heeft de vorige dienst bijna alles van ouder dan drie uur opgepakt, en ligt er niets open dat ouder is dan twaalf uur.
- **De Identity Protection-alert droeg de velden van een geplande Sentinel-regel** (Query Period, Trigger Operator, Analytic Rule Ids) en had een knop "Analytics rule". Een alert van een provider heeft die niet. Nu staan er de velden van de provider (State, Detection Source, Detection Timing Type, Risk Level) en verschijnt de knop alleen bij Sentinel-alerts. Geldt ook voor dienst B.
- **Het adres van de aanvaller zat in dezelfde /24 als het thuisadres en het kantoor.** Nu komt de aanvaller uit 203.0.113.0/24.
- **De rijen van de aanvaller hadden ronde tijden** (.000 ms), de ruis niet. Nu hebben ze milliseconden zoals elke andere rij.
- **Het resetticket had een eigen nummervorm** (SD-26-4xxx), naast de SD-nummers van klanten en de INC-nummers van IT. Nu is het een INC-26-ticket met kanaal internal, zoals de andere IT-tickets.
- **De aanvaller kwam door MFA per sms, terwijl het account alleen Authenticator had.** Nu staat sms bij de methodes van het account, en tonen de aanmeldingen van de aanvaller "Text message" naar de laatste cijfers van de zakelijke lijn.
- **De mail toonde de tijd twee keer.** Nu een keer, als lokale tijd, met de UTC-tijd bij aanwijzen.
- Een kleine wereld zonder afdeling Security liet de geschiedenis vastlopen. Nu pakt die een IT-collega.

### Vrijdagmiddag (v0.1.6)

Een derde dienst, vrijdag 13:00 tot 17:00, op niveau 1, 2a en 2b. Een postvak van Finance is overgenomen en om 16:00 draait de betaalrun.

- **Phishing met een proxy (adversary in the middle).** Een lookalike-domein zonder DMARC-record mailt negen mensen van Finance. SPF en DKIM slagen voor dat domein, DMARC geeft bestguesspass, en de filter laat de mail door. Drie mensen klikken. Een van hen vult wachtwoord en MFA in op de proxy. De aanmelding staat in SigninLogs vanaf 203.0.113.x in Frankfurt, zonder toestel. Daarna haalt Defender de mail terug (Phish ZAP in EmailPostDeliveryEvents). Op dat moment zijn de klikken al gebeurd.
- **OfficeActivity is nieuw**, met de vormen van de echte audit log:
  - Via OWA logt Exchange `New-InboxRule` als ExchangeAdmin, met Parameters als JSON-lijst van Name/Value en ClientIP met poort.
  - Via Outlook op het bureaublad wordt het `UpdateInboxRules` (ExchangeItem), met OperationProperties.
  - Bij SharePoint staat ClientIP zonder poort.
  - De log is traag: 35 minuten gemiddeld, op 2b 75.
- **De aanvaller in het postvak** leest mee (MailItemsAccessed met een vaste SessionId) en zet regel "." neer: factuur, betaling, IBAN, rekeningnummer en de leverancier gaan naar RSS Subscriptions, als gelezen. Later stuurt de aanvaller een interne mail naar crediteuren over een nieuw rekeningnummer, en verwijdert die uit Verzonden items (SoftDelete).
- **NK-013 "Inbox rule hides or moves finance mail"** kijkt twee uur terug (Query Period 02:00:00). De regel ziet New-InboxRule en Set-InboxRule, en mist bewust UpdateInboxRules: een regel die in Outlook op het bureaublad is gemaakt, valt erbuiten. Op 2a en 2b komt er ook een eigen regel van een collega in de wachtrij. Die is legitiem: gemaakt vanaf kantoor, naar een zichtbare map. Sluiten als Benign Positive.
- **De eigenaar van het postvak werkt gewoon door.** Outlook synchroniseert de hele middag vanaf kantoor, met bestanden in Finance. Wie OfficeActivity per gebruiker leest, ziet twee IP's en twee SessionIds naast elkaar, niet alleen de rijen van de aanvaller.
- **Verzoek IT-beheer** is een nieuwe handeling in #servicedesk: sessies intrekken en wachtwoord resetten, postvakregel verwijderen, mail uit alle postvakken halen, afzender of domein blokkeren. IT antwoordt met de feiten van deze seed.
- **Crediteuren waarschuwen telt het zwaarst.** Een geblokkeerd account haalt geen opdracht terug die al in de betaalrun staat. Crediteuren@noordkabel.example staat nu in het adresboek. Wie crediteuren mailt, krijgt antwoord van de medewerker die de valse mail kreeg. Op niveau 1 komt crediteuren zelf vragen, maar alleen als het SOC nog niets gestuurd heeft (nieuw veld `unlessDone` op een inject).
- **Frictie op 2b:** UrlClickEvents is een uur leeg, omdat de Safe Links-koppeling hapert, en OfficeActivity komt ruim een uur te laat binnen. De regel-alert komt dan pas na een uur. Wie wil weten wie er klikte, moet het via de aanmeldingen doen.
- **KQL:** `matches regex "(?i)..."` werkt nu, zoals in RE2. De inline-vlaggen (?i), (?m), (?s) vooraan in een patroon worden vertaald.
- **Kleine dingen die het spelen opleverde:**
  - Om 13:00 zei L2 "Goedemorgen" en sprak de overdracht van de nachtdienst. Nu is er een middagdeel.
  - Het IP van de afzender in de doorgestuurde headers stond er letterlijk als `{phishIp}`.
  - De knop "Verzoek IT-beheer" werd afgekapt.
  - Het startscherm begon altijd bij de eerste dienst. Nu onthoudt het de laatste dienst en het niveau, en biedt het de volgende seed aan.

### Vrijdagmiddag door de interface (v0.1.7)

- **UrlClickEvents was te dun.** Het was ongeveer een klik per twintig minuten, dus het gat van de connectorstoring op 2b viel niet op. Nu klikken mensen op de links in afgeleverde mail: 30 procent van de mail met een link, 6 procent van de nieuwsbrieven. Dat geeft op een werkdag 15 tot 25 klikken per uur, en een telling per twintig minuten toont het gat. Thuiswerkers klikken vanaf hun thuisadres, niet vanaf het kantoor.
- **Op 2b stuurt IT om 13:31 de melding uit de service health door**: de auditlog loopt achter. Dat verklaart de late regel, niet het gat in de klikken; dat moet je zelf zien.
- **Het doelveld van een verzoek was te smal.** Een afzenderadres viel half weg. Het staat nu op de tweede regel, naast de toelichting.
- **IT deed alles wat gevraagd werd**, ook sessies intrekken voor een externe afzender. Nu weigert IT wat niet kan, en zegt wat wel kan:
  - een extern adres intrekken of er een regel weghalen;
  - een account dat niet bestaat;
  - een eigen adres blokkeren.
- **De speelronde-test controleert nu ook mail, headers en de hele debrief op ongevulde `{sleutel}`s.** Nieuw is ook een test voor wie het postvak opruimt maar crediteuren niet waarschuwt: het geld is dan toch weg.

### Seed-sweep en rondleiding Vrijdagmiddag (v0.1.8)

- **Seed-sweep.** Met `SWEEP=8 npx vitest run tests/playthrough-` loopt elke dienst op elk niveau over acht seeds, met een zorgvuldige en een haastige speler: 106 rondes. Zonder SWEEP blijven het de vaste seeds, plus een regressietest per gevonden fout.
  - **Wat de sweep vond in de motor:** de nachtbeheerder kon zo laat inloggen dat het incident pas na het einde van de dienst in de wachtrij kwam (nacht-05). Niemand kon het dan sluiten. Nu valt de logon vroeg genoeg voor een uurregel met minstens een half uur dienst over.
  - **Wat de sweep vond in de bots:**
    - De zorgvuldige bot van dienst B keek tussen de rondes niet naar de wachtrij. Nu kijkt hij elke tien minuten, en dienst B heeft een zorgvuldige ronde op 2b erbij.
    - De nachtbot keek op 2b te vroeg in SigninLogs, terwijl die logs een kwartier te laat binnenkomen.
- **ZAP volgens Microsoft Learn.** EmailPostDeliveryEvents kent alleen Phish ZAP, Malware ZAP en Manual remediation; Spam ZAP is eruit, en de vier ontbrekende kolommen zijn erbij. LatestDeliveryLocation en LatestDeliveryAction zitten niet in de Streaming API, dus ze zijn hier leeg. Een ZAP streamt een nieuwe EmailEvents-rij. NK-008 vuurt niet meer op mail die al in quarantaine staat; dat stond al zo in de beschrijving van de regel.
- **Niveau 0 voor Vrijdagmiddag:** een rondleiding van negen stappen, van de gemelde mail tot het ticket, op 2x.
- **De voorbeeldqueries van een rondleiding stonden nergens in beeld,** ook bij dienst B niet. Nu staan ze als knoppen boven de editor in Logs.
- **De voettekst van de rondleiding:**
  - In een venster zonder stap toonde hij niets. Nu toont hij de volgende open stap, met het venster ervoor.
  - Bij vijf stappen in Logs bleef hij op de eerste, al afgevinkte stap staan.
  - Naast een melding liep hij over twee regels. Nu blijft hij op één regel.

### Niet-interactieve aanmeldingen en risicodetecties (v0.1.9)

- **AADNonInteractiveUserSignInLogs.** Outlook, Teams, OneDrive en de Authentication Broker verversen hun tokens, de hele dag, met een bodem in de nacht. De kolommen komen van Microsoft Learn; alle detailkolommen zijn tekst, dus `parse_json()` eerst. Dat staat ook op de KQL-spiekbrief.
- **De token replay van Vrijdagmiddag staat waar hij hoort.** Vanaf het tweede adres zie je geen interactieve aanmelding, maar wel verversingen in de nieuwe tabel. Ze hebben dezelfde SessionId als de aanmelding via de proxy, geen toestel en de app One Outlook Web. Het slachtoffer ververst zelf vanaf kantoor, met een eigen sessie. De rondleiding op niveau 0 heeft er een stap bij (tien in totaal).
- **AADUserRiskEvents.** Een lage unfamiliarFeatures-detectie (realtime) naast de helft van de aanmeldingen in het buitenland. In Vrijdagmiddag meldt Identity Protection om 13:52 een anomalousToken (medium, offline) voor het gebruik om 12:14. Dat is na de valse mail: een offline detectie redt de middag niet.
- **SessionId in SigninLogs**, per persoon per dag, zonder de willekeur van de andere kolommen te verschuiven.
- **Niet bevestigd:**
  - dat een hergebruikte sessiecookie als IncomingTokenType "refreshToken" binnenkomt;
  - dat OfficeActivity.SessionId gelijk is aan de Entra-SessionId. In Microsoft 365 staat die id in AppAccessContext.AADSessionId; hier staat hij in SessionId, zodat een join zonder parse werkt.
- **Gevonden tijdens het bouwen:** een stap "query op SigninLogs" telde ook als je AADNonInteractiveUserSignInLogs draaide, omdat de ene naam in de andere zit. De tekst van een verwachte actie moet nu aan het begin van een woord staan.

### DNS, Sysmon en notities (v0.1.10)

- **DnsEvents** heeft nu de DNS die een domein draaiende houdt. Domeinleden zoeken een domeincontroller via SRV-records, per AD-site. De logcollector zoekt de namen op van wie er naar hem logt (PTR). De mailgateway controleert SPF, DMARC en de DKIM-sleutel van elke afzender (TXT). Het is een eigen bron, dus de rest van de DNS-ruis bleef gelijk.
- **Een fout in de ruis eruit:** `_ldap._tcp.dc._msdcs` stond tussen de NXDOMAIN-namen. In een werkend domein bestaat dat record altijd.
- **Vrijdagmiddag:** om 11:32 zoekt MX-01 per mail SPF, DKIM en _dmarc op van het nagemaakte domein. _dmarc geeft Name Error: hetzelfde verhaal als de header, nu ook in DNS.
- **Sysmon 11, 13 en 22** op elke Windows-host met Sysmon. De ruis bestaat uit:
  - prefetch, Defender-scans en downloads (11);
  - de BAM-sleutel, Defender-handtekeningen, OneDrive in een Run-sleutel en servicestarts (13);
  - lookups van Edge, Outlook, Teams en svchost (22).

  Een Run-sleutel is dus niet vanzelf verdacht.

- **Dienst B** heeft de persistence nu ook in Sysmon op JMP-01. Het zijn drie events: wns.exe geschreven door PowerShell, ImagePath en Start van WinNetSvc gezet door services.exe, en de eerste lookup van het C2-domein door wns.exe zelf.
- **ServiceDesk_CL**: de notities van de simwissel, de reset en de geplande wijziging zijn nu rommelig, zoals een medewerker ze tijdens een gesprek typt.

### Wat de beelden lieten zien (v0.1.11)

- **Eén sessie per toegang.** Elke Outlook-synchronisatie van het slachtoffer had een eigen SessionId, dus OfficeActivity per sessie gaf tientallen rijen in plaats van drie. Nu houdt Outlook op de laptop de sessie van de dag vast (dezelfde id als de Entra-sessie) en de telefoon een eigen sessie. De aanvaller staat er als derde sessie naast.
- **De mailservers in de headers bestonden niet.** De Postfix-gateway heette mailgw-ext1 en had een publiek adres; in de CMDB en in DNS heet hij MX-01 (10.30.1.25). De Exchange-servers zaten in het subnet van de scanner, en MBX3-UTR had twee adressen. Nu is de gateway MX-01 en staan MX1-UTR en MBX1 tot en met MBX3 in 10.20.8.0/24.
- **De teller van de rondleiding** telde afgevinkte stappen ("2/10"), terwijl de tekst stap 3 was. Nu staat er "Stap 3 van 10".
- Gezien voor blok I: geen favicon (een 404 bij elke start), twee keuzelijsten in het chatpaneel zonder label voor een schermlezer, en kopjes in hoofdletters in de debrief.

### Dienst D: Zondagavond, toestemmingsphishing (v0.2.0, branch dienst-d)

- **Waarom deze dienst.** De aanvaller laat geen wachtwoord intikken maar toestemming geven aan een eigen app. Elke stap is terug te voeren op een bron van Microsoft of MITRE; zie ONTWERP.md, "Dienst D".
- **Twee nieuwe tabellen.** AuditLogs (Entra-audit, met de toestemming in drie rijen) en MicrosoftGraphActivityLogs (wat de app via Graph deed). OfficeActivity kreeg AppId en ClientAppId, zodat het postvak laat zien welke app las en verstuurde. Kolommen en typen uit de tabelreferenties van Azure Monitor.
- **Twee nieuwe regels.** NK-014 gaat af op gebruikerstoestemming met Mail.Read, Mail.Send of offline_access. Hij is expres onvolmaakt: hij ziet een geverifieerde agenda-app met offline_access net zo goed. NK-015 gaat af op vijf of meer mails per uur via Graph van een app buiten de lijst van Microsoft-clients. Hij kijkt vier uur terug, omdat de Graph-export kan achterlopen.
- **De weekendploeg.** NK-014 ging vrijdag al af op de twee toestemmingen. In de geschiedenis zijn die incidenten opgepakt en gesloten zonder dat iemand de grant zag. Wie bij de gesloten incidenten kijkt, ziet het.
- **Frictie op 2b.** MicrosoftGraphActivityLogs loopt anderhalf uur achter: de regel komt pas na achten, de verzending van 17:40 staat er laat in. AuditLogs en OfficeActivity lopen gewoon. Eerder ontworpen als uitval; vertraging is eerlijker, omdat de lezingen van vrijdag er wel staan.
- **De les die de debrief geeft.** Een reset helpt niet tegen een grant; sessies intrekken haalt alleen de tokens van nu weg (Microsoft Learn, "Detect and remediate illicit consent grants"). IT zegt dat ook als je alleen om een reset vraagt.
- **Gevonden tijdens het bouwen:**
  - de tijdkiezer van Logs ging altijd voor, ook als de query zelf op TimeGenerated filterde. Wie `ago(3d)` typte, zag één dag. Nu werkt het als in het portaal: een eigen filter zet de kiezer op "Set in query";
  - een incident kon een paar seconden zichtbaar zijn voordat zijn alert binnen was. Wie het in die seconden toewees, kreeg geen entiteiten in het journaal en miste de gescoorde stap. In Sentinel komt het alert altijd eerst; nu ook hier;
  - de nieuwe regels en de nieuwe kennisbankquery's draaien in de motor; `scripts/rules-selfcheck.ts` controleert dat voor elke regel.
- **Niet bevestigd** (ook in DATAMODEL): de volledige tekst van ConsentAction.Permissions, het formaat van AuditLogs.Id, en wie de initiator is van Add service principal bij gebruikerstoestemming.

### Laadtijd, union en lekken (v0.1.12)

- **Laden onder 2 s.** Met de tabellen van v0.1.9 en v0.1.10 laadde een dienst weer in 2,1 tot 2,5 s. Nu 1,3 tot 1,5 s op de productiebouw: twaalf uur volle historie in plaats van 24 (de keuze en de afweging staan in TIJD.md), plus versnellingen die geen enkele rij veranderen (dezelfde hash over alle rijen voor en na).
- **De klik op Dienst starten** blokkeerde 458 ms voordat het laadscherm verscheen, vooral door de klantenlijst van de wereld. Nu ongeveer 80 ms.
- **`union *` en `where * has`.** Allebei gewone KQL voor een IP-jacht over alle tabellen, en allebei gaven ze hier een parsefout. Nu leest `union *` elke tabel en zoekt `where * has "x"` in elke tekstkolom, net als `search`.
- **Dienst afsluiten gaf een leeg scherm.** De knop in de debrief beëindigde de sessie, maar de pagina bleef op de werkplek staan en die viel om zonder sessie ("No session"). Nu komt het startscherm terug.
- **Een nieuwe dienst zonder afsluiten** liet de klok van de vorige dienst doorlopen, die bleef de werkplek bijwerken met de oude tijd, en de trainerkoppeling bleef open. Nu ruimt elke start de vorige op.
- **De wachtrij-cache** hing aan de lengte van de incidenttabel en de tijd, niet aan de dienst. Een volgende dienst met toevallig evenveel incidentrijen op hetzelfde moment kon de wachtrij van de vorige tonen. Nu per dataset.
- **Lekken.** `npm run leaks` start vier diensten na elkaar, half via afsluiten en half direct, speelt elk een uur, en controleert met een geforceerde GC dat alle oude sessies vrij zijn: 0 van 4 nog bereikbaar. In de browser: na elke wissel 0 intervallen en 0 kanalen open, en in een dienst precies twee (klok en trainer) en één kanaal. Een hele nacht op 6x in stappen van twee minuten: de heap blijft tussen 280 en 294 MB.

### Review, toegankelijkheid en 1280x720 (v0.1.13)

Een code review over alles sinds v0.1.5 vond zeven echte fouten. Alle zeven zijn opgelost, elk met een test.

- **Vertrouwde locatie.** Een niet-interactieve aanmelding vanaf elk adres dat met 198.51.100.1 begon (ook .100 tot .199) telde als kantoor. Nu alleen de echte uitgangsadressen van de kantoren, voor interactief en niet-interactief.
- **Een werkdag brak om middernacht UTC.** Om 01:00 Amsterdam kreeg de laptop een nieuwe sessie, midden in de nachtdienst. Nu wisselt de dagsessie om 04:00 UTC, buiten elke dienst.
- **IT-beheer kende de beheer- en serviceaccounts niet.** Een verzoek voor adm-... of svc-... kreeg "geen account van ons". Nu wel.
- **`where * has "x" and ...`** gaf een parsefout, en `has` zocht als `contains`. Nu is `*` een gewone kolomverwijzing, dus `and`, `or` en `!has` werken, en `has` zoekt op hele termen zoals in Sentinel.
- **NK-013:** de query in de regel en de evaluatie in de engine zagen niet dezelfde regels. Nu vindt de query het postvak van elke NK-013-alert, ook bij verplaatsen naar Archief en bij woorden in onderwerp of tekst.
- **Correctie op v0.1.12:** `where * has` werkt dus niet meer "net als search", maar als `has` op elke tekstkolom.

Toegankelijkheid, gemeten in de browser in beide kleurthema's:

- Contrast: `--faint` haalde op een paneel 4,2:1 en haalt nu minstens 5,1:1. Rode tekst heeft een eigen lichtere tint, ook minstens 5,1:1. Geen tekst meer onder WCAG AA in de werkplek, de mail, het chatpaneel, de debrief en het startscherm.
- Focusring: de query-editor kreeg er een. De nieuwe knoppen en keuzelijsten tonen de ring bij Tab (zelf doorgelopen).
- Namen voor schermlezers: elk invoerveld zonder zichtbaar label kreeg een `aria-label` (chat, mail, logs, klantdossier, kennisbank, watchlists, incidenten).
- De 19 tussenkopjes zijn echte koppen (`h3`) en staan nu in gewone hoofdletters.
- `lang="nl"` op de pagina en een eigen favicon: geen 404 meer bij de start.

Op 1280x720, elk venster open en gemeten:

- **De watchlist sneed de laatste rij af,** ook op 1440x900. Elk raster rekende met een vaste schatting van de ruimte. Nu meet het raster zijn eigen hoogte en toont het alleen rijen die helemaal passen; de schatting is een bovengrens.
- **Het ticket liep zijwaarts uit het venster** door de lange incidentnaam in de keuzelijst. Nu krimpt die kolom. Op schermen lager dan 760 px zijn twee tekstvakken een regel korter, zodat het formulier zonder scrollen past.
- **De tabbladen liepen uit beeld** met alle vensters open. Nu krimpen ze met een afgekorte naam (de hele naam bij hover); het actieve tabblad blijft heel.
- Wat op 720 scrolt en dat mag: de lijst artikelen in de kennisbank en de tijdlijn in de debrief.

Unslop, vier schermen nagelopen tegen de twintig punten:

- De blauwe gloed achter het startscherm is weg.
- In de debrief is het totaal nu het grootste getal, met een rand in de accentkleur.
- "Decoys" heet nu "Ruis die verdacht oogt".
- Het chatpaneel en de nieuwe mail hadden geen bevinding.
- De beelden 27 (start) en 32 (debrief, Gevolgen) zijn opnieuw gemaakt; de andere beelden van blok F kloppen nog.

### Privacy-VPN als ruis (v0.1.14)

- **anonymizedIPAddress.** Drie collega's per wereld gebruiken thuis een privacy-VPN, ook voor hun mail. Elke aanmelding daarvandaan krijgt in SigninLogs risico medium met `anonymizedIPAddress`, MFA slaagt, en ernaast staat een realtime-detectie in AADUserRiskEvents. Het zijn steeds dezelfde mensen en dezelfde drie uitgangen (Zurich, Stockholm, Frankfurt), dus wie de geschiedenis van het IP en de persoon bekijkt, ziet een gewoonte en geen overname.
- De uitgangen liggen in 203.0.113.2 tot en met 19. De aanvallers van de diensten gebruiken .20 en hoger, dus een VPN-uitgang valt nooit samen met een aanvalsadres.
- **passwordSpray** komt er bewust niet bij. Volgens Microsoft Learn ("What are risk detections?") vuurt die detectie pas als een spray gelukt is. Dat is een incident en geen ruis.

### Sysmon 7, 10 en 12 (v0.1.15)

- **10 (ProcessAccess) op lsass.exe.** Defender (MsMpEng.exe) opent lsass een paar keer per uur op elke host met Sysmon, de EDR-sensor (MsSense.exe) ook. Het masker is altijd een querymasker: 0x1000 of 0x1400. Credential dumping opent lsass met een leesmasker, dus SourceImage en GrantedAccess samen maken het verschil. De kennisbank heeft er een query voor ("Wie opent lsass"). Welke maskers Defender en de sensor precies gebruiken, is niet bevestigd uit een primaire bron.
- **7 (ImageLoaded).** Alleen dbghelp.dll en dbgcore.dll, geladen door WerFault.exe bij een crashrapport. Een config die image loads logt, neemt meestal alleen zulke DLL's mee, want dit zijn de DLL's die een geheugendump nodig heeft. Welke config een SOC precies draait, verschilt; hier is het een aanname.
- **12 (CreateKey en DeleteKey).** Op servers maakt TiWorker.exe tijdens updates een pakketsleutel onder Component Based Servicing aan en haalt die binnen 40 minuten weer weg.
- **Eigen bron.** De rest van de data bleef gelijk, en er komt geen alert bij. Een test vergelijkt de alerts met en zonder deze bron.

### Verouderde wachtwoorden in 4625 (v0.1.16)

- **Twee vaste paren per wereld.** Steeds hetzelfde account, dezelfde bron en hetzelfde doel, elke 30 minuten, de hele week, ook in de dunne historie:
  - een laptop met een gekoppelde schijf naar FS-02, alleen op werkdagen tussen 08:00 en 18:00;
  - svc_report vanaf SQL-02 naar FS-01, dag en nacht.
- Elke poging is 4625 met Status 0xC000006D en SubStatus 0xC000006A (fout wachtwoord), aanmeldtype 3, NTLM.
- **Ver onder de bruteforceregel.** Twee per uur per bron, de regel kijkt pas bij twintig.
- **Geen 4740.** Een lockout heeft een eigen regel en zou een incident geven. Hier lopen de pogingen verder uit elkaar dan het observatievenster van het lockoutbeleid. Dat het domein zo is ingesteld, is een aanname.
- Een analist ziet het met `SecurityEvent | where EventID == 4625 | summarize count(), min(TimeGenerated), max(TimeGenerated) by TargetUserName, Computer, IpAddress`: twee regels die al dagen lopen.

### Rustige nacht op 2b gespeeld (v0.1.17)

Een ronde met de hand op seed nacht-01, level 2b. Wat opviel en wat er nu anders is:

- **Een gesloten incident kwam terug als New.** Ik sloot incident 10844 (NXDOMAIN van LNX-MON01). Een uur later vuurde de regel weer op dezelfde host. De generator kende alleen zijn eigen rijen, groepeerde de nieuwe alert in 10844 en schreef een rij met Status New eroverheen. Nu telt een sluiting door de analist ook als gesloten, en de nieuwe alert krijgt een nieuw incident. Bij Sentinel is heropenen van gesloten incidenten een instelling die standaard uit staat. Een toegewezen incident houdt bij zo'n toevoeging zijn eigenaar, status en opmerkingen. Daar is een test voor.
- **Linux-hosts schreven Windows-logs.** LNX-BKP01 kreeg 4624's (een beheerder RDP'te ernaartoe) en Sysmon-rijen. Nu schrijven alleen Windows-hosts SecurityEvent en de Windows-eventlog; Linux logt naar Syslog. Ook daar is een test voor.
- **Een callcenter-agent wisselde per rij van IP.** AG-1264 deed ViewCustomer vanaf 10.10.31.159 en een minuut later SimSwap vanaf 10.10.31.16. Een analist zou dan aan een gedeelde login denken. Nu werkt een agent een dag lang vanaf hetzelfde bureau. Callcenters flexwerken, dus de volgende dag mag het een ander bureau zijn.
- **"Scanner" klopte niet bij NXDOMAIN.** De NXDOMAIN-ruis komt van LNX-MON01: monitoring die nog hostnamen van afgevoerde servers controleert. De debrief, de overdracht en de mail van de avonddienst noemden de kwetsbaarheidsscanner. Dat staat nu goed, ook in dienst B.
- **Annemiek, de L2 van de avond,** zei dat ze tot middernacht bleef en niet zei wat daarna. Ze zegt nu dat ze vanaf middernacht op afroep is.

### Tweede ronde op 2b (v0.1.18)

Na v0.1.17 dezelfde nacht nog een keer gespeeld. Wat er nog mis was:

- **Gesloten incident kwam toch terug.** Het eerste uur van een dienst wordt bij het laden al gemaakt. De alert van 00:00 zat dus al in incident 10843 voordat ik het om 23:01 sloot. Nu herschrijft een wijziging van de analist ook de rijen die de generator al vooruit had geschreven. Na een sluiting worden die alerts een nieuw incident. Na een toewijzing nemen die rijen de eigenaar en de status over. Daar is een test voor.
- **Toewijzen en sluiten in dezelfde milliseconde.** Met de klok op pauze kregen beide rijen hetzelfde tijdstip. `arg_max(TimeGenerated, *)` toonde dan Active, terwijl de wachtrij Closed liet zien. Bij een gelijke waarde kiezen `arg_max` en `arg_min` nu de rij die als laatste is gelezen. Kusto laat die keuze open; zo zeggen Logs en de wachtrij hetzelfde (v0.1.19). Een eerdere poging schoof de sluiting een milliseconde op, maar met de klok op pauze lag die dan in de toekomst en bleef het incident op Active staan.
- **`_GetWatchlist` volgde het tijdbereik.** Met "laatste 24 uur" bestond geen enkele watchlist, omdat de items aan het begin van de week staan. Volgens Microsoft Learn ("Build queries or rules with watchlists") negeert Sentinel de tijd bij `_GetWatchlist`. Dat doet de engine nu ook. De ruwe tabel Watchlist volgt het tijdbereik nog wel.
- **DnsEvents miste ResultCode.** De tabelreferentie op Microsoft Learn heeft `ResultCode` (int) en `Severity` (int). Hier stond Severity als tekst en ontbrak ResultCode. Nu is het 3 bij Name Error en 0 bij Success. Severity is leeg zonder threat-intel-treffer.
- **"Kom erop terug" zonder vervolg.** Wie het NOC iets vroeg, kreeg "geef me een paar minuten" en daarna niets. Nu komt er een tweede bericht. Staat er een CHG- of INC-nummer in de vraag, dan zoekt de collega dat op in ServiceDesk_CL en noemt de samenvatting, wie het goedkeurde en wie het uitvoert. Een nummer dat niet bestaat wordt hardop gezegd. In #soc en #cert-oncall krijgt een vraag geen belofte maar een verwijzing naar Hulp vragen of Escaleren.
- **Klantdossier vond het zakelijke nummer niet.** CrmAudit_CL had klant Z-nummer en msisdn van de simwissel, maar het dossier zei "Geen klant met dit nummer". De zakelijke lijn staat nu als eigen klantrecord in het CRM, met de IMSI en de nieuwe ICCID van de wissel.
- **Niet aangepast:** de fraudedesk antwoordt 's nachts op een los bericht met "Ok.". Verzoeken via het klantdossier (blokkade, SIM-historie, CRM-detail) worden wel netjes opgepakt. Of een echte fraudedesk 's nachts bemand is, is niet bevestigd.

### Derde ronde op 2b: 88 van 100 (v0.1.20)

Seed nacht-01, level 2b, met de hand gespeeld: **88** (juistheid 40/50, volgorde 30/30, SLA 8/10, meldingen 10/10). Wat ik zelf liet liggen: mezelf melden in #soc, en een klantdossier openen voordat het ticket een incident had. Het venster waarschuwde daar wel voor. Wat de simulator fout deed:

- **Twee routes, één telde.** "SIM-historie opvragen" en "Nummer blokkeren" in het klantdossier gaan naar dezelfde fraudedesk als het verzoek in de chat. De debrief telde alleen de chat. Nu tellen beide.
- **Twee antwoorden op één verzoek.** Een blokkade via de chat kreeg het antwoord van de dienst ("bevroren en teruggedraaid") en daarna nog het standaardantwoord ("geblokkeerd voor wijzigingen"). Nu komt er één antwoord.
- **De fat-finger-afleiding viel midden in de nacht.** Een winkelmanager die om 00:08 zes keer een fout wachtwoord typt vanaf de winkel, is geen ruis maar een vraag. Bovendien zei de uitleg "vanochtend wachtwoord gewijzigd", terwijl de entiteitspagina juni liet zien. 's Nachts is het nu iemand van het NOC, met een wachtwoord dat aan het begin van de eigen dienst is gewijzigd. Overdag staat de wijziging van die ochtend op de entiteitspagina.
- **Wat klopte:** met v0.1.17 tot en met v0.1.19 kwam de NXDOMAIN van middernacht als nieuw incident binnen, bevestigde het NOC de change met de tekst uit ServiceDesk_CL, vond het klantdossier de zakelijke lijn, en werkte de watchlist met "laatste 24 uur". De aanvaller bleef ook na de wachtwoordreset op de VPN tot het NOC het adres blokkeerde. Dat is zo bedoeld: een reset verbreekt een lopende tunnel niet.

### Vrijdagmiddag op 2b: 100 van 100 (v0.1.21)

Seed vrijdag-01, level 2b, met de hand gespeeld. Ik zocht het slachtoffer via de gemelde mail en SigninLogs, en trok de sessies in om 13:13, een uur voor de alert van de regel. Resultaat: **100** (juistheid 50/50, volgorde 30/30, SLA 10/10, meldingen 10/10). Wat de simulator fout deed:

- **Het token werkte nog na intrekken.** De aanval lag vooraf in de data. Daardoor las de aanvaller om 13:30 gewoon verder en verstuurde hij om 13:34 de valse rekeningwijziging, twintig minuten nadat IT de sessies had ingetrokken. Exchange Online volgt intrekken binnen minuten (continuous access evaluation). Nu verandert een uitgevoerd verzoek de data vanaf het moment dat IT antwoordt: de latere rijen van die sessie verdwijnen, en de aanvaller komt terug en wordt geweigerd met ResultType 50173 ("grant revoked") op dezelfde SessionId. De debrief toont de stap "valse mail" als **voorkomen**. Het gevolg "geld weg" vervalt dan, en crediteuren komt niet vragen naar een mail die nooit kwam. Wie te laat intrekt, verliest het geld nog steeds. Voor beide routes is er een test.
- **Crediteuren antwoordde in de toekomst.** Wie om 13:05 waarschuwde, kreeg "De wijziging van Fiberwerken staat stil", terwijl die mail pas om 13:34 komt. Een waarschuwing vooraf krijgt nu het antwoord dat er nog niets ligt. Komt de mail daarna toch, dan stuurt de gewaarschuwde medewerker hem door naar het SOC.
- **IT vroeg om een incidentnummer en deed het toch.** Zonder incident zei de servicedesk "graag het incidentnummer erbij", en een paar minuten later stond het domein toch op de blocklist. Nu pakt IT het op en logt het op een eigen servicedeskticket.
- **Date na de ontvangst.** In de gemelde mail stond `Date: 10:32`, terwijl de eerste Received-hop 10:30 was. Date is de klok van de verzender en komt nu voor de eerste hop.
- **Eigen laptop zonder toestel-id.** De niet-interactieve aanmeldingen van een beheerde laptop hadden een leeg deviceId als de host niet in het estate stond. Interactief kreeg zo'n laptop elke keer een nieuw id. Het verschil met de replay "zonder toestel" viel daardoor weg. Nu heeft een laptop één vast id, in beide tabellen.
- **De servicedesk gaf geen antwoord op de vraag.** "Heeft de beller iets ingevuld?" kreeg "Niets bijzonders aan onze kant". Een dienst kan nu eigen antwoorden op losse berichten meegeven. Hier belt de collega die het gesprek aannam de gebruiker terug: geklikt, niets ingevuld.
- **Een echt merk in de watchlist.** In de Scanners-watchlist stond Tool = Nessus. Dat is nu "Authenticated network scan".
- **Wat klopte:** de dubbele EmailEvents-rij na ZAP (zo stuurt de Streaming API het, zie rij 5), LocationDetails als string in AADNonInteractiveUserSignInLogs (zo staat het in het echte schema), het gat in UrlClickEvents op 2b, en de scanner met svc_scan_old (0xc0000064) als ruis. CERT nam niet over na het ticket omdat ik de entiteitspagina oversloeg. Dat is zo ontworpen: de vraag over de reikwijdte blijft dan open.
