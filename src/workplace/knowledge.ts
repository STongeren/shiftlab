// Knowledge base content. Playbooks per incident type, the escalation matrix,
// contacts, the Cbw and AVG cheat sheet with sources (from docs/CBW.md), and
// the KQL cheat sheet. The CMDB page reads the world directly.
export interface KbDoc {
  id: string
  group: string
  title: string
  /** Lightweight markup: lines starting with "# " are headings, "- " bullets, "1. " numbered, "| " table rows, "> " source lines, "```" code. */
  body: string
}

const playbook = (id: string, title: string, body: string): KbDoc => ({
  id,
  group: 'Playbooks',
  title,
  body,
})

export const KB_DOCS: KbDoc[] = [
  {
    id: 'start',
    group: 'Werkwijze',
    title: 'Eerste tien minuten van een incident',
    body: `# Volgorde
1. Wijs het incident aan jezelf toe. Status New naar Active telt voor de SLA.
2. Lees de alert en de regel erachter (Analytics rule onder de alert). Weet wat de drempel is voordat je oordeelt.
3. Open de entiteiten: account, host, IP. Eerste en laatste activiteit, watchlist, Entra-gegevens.
4. Kijk een uur voor en een uur na de alert in Logs. Niet alleen de regel-query; ook wat ervoor gebeurde.
5. Schrijf in het ticket: wie, wat, wanneer, waar, impact, bewijs (bookmarks), volgende stap.
6. Twijfel je over impact: escaleer naar L2. Vroeg escaleren is nooit fout; laat escaleren wel.

# Wat je nooit doet
- Een incident sluiten zonder classificatie en reden.
- Een klantdossier openen zonder incident of ticket waar die klant in staat. Elke opening wordt gelogd.
- Namen van een mogelijke insider in het gewone ticket zetten. Markeer "beperkte kring".
- Een mail van een melder beantwoorden met wat je al weet van het onderzoek.`,
  },
  playbook(
    'pb-phishing',
    'Phishing op medewerkers',
    `# Alerts
Phishing email delivered to inbox (NK-008), Inbound mail spoofing own domain (NK-012), meldingen via servicedesk of soc-postvak.

# Stappen
1. Mail zelf: afzender, SenderIPv4, AuthenticationDetails (SPF, DKIM, DMARC, CompAuth), URLs, bijlagen. Headers volledig lezen.
2. Bereik: EmailEvents op SenderFromAddress, Subject en NetworkMessageId. Hoeveel ontvangers, welke DeliveryAction.
3. Klikken: UrlClickEvents op de URL. Wie klikte, vanaf welk IP, ClickAllowed of geblokkeerd.
4. Inlog na klik: SigninLogs van de klikkers in de twee uur erna. Nieuw IP, ander land, MFA-push geweigerd.
5. Bij geslaagde inlog vanaf vreemd IP: sessies intrekken en wachtwoord resetten via Verzoek IT-beheer in #servicedesk, escaleer naar L2.
6. Nagekomen verwijdering: EmailPostDeliveryEvents op de NetworkMessageId. Phish ZAP betekent dat Defender de mail later terugtrok. In EmailEvents komt dan een tweede rij voor dezelfde mail en ontvanger, met DeliveryLocation Quarantine; tel met summarize arg_max(TimeGenerated, *) by NetworkMessageId, RecipientEmailAddress, anders tel je elke mail dubbel.
7. Blokkeer het afzenderdomein en haal de overige exemplaren weg via Verzoek IT-beheer (afzender blokkeren, mail uit alle postvakken halen).
8. Ticket: aantal ontvangers, aantal klikkers, aantal geslaagde inlogs, IOC's.

# Query
\`\`\`
let msg = EmailEvents | where TimeGenerated > ago(24h) | where SenderFromAddress =~ "<afzender>" | project NetworkMessageId, RecipientEmailAddress, DeliveryAction;
UrlClickEvents | where TimeGenerated > ago(24h) | join kind=inner msg on NetworkMessageId | project TimeGenerated, AccountUpn, Url, ActionType, IPAddress
\`\`\``,
  ),
  playbook(
    'pb-signin',
    'Verdachte aanmelding: buiten EU, na mislukkingen, MFA-moeheid',
    `# Alerts
Sign-in from outside the EU (NK-001), Multiple failed sign-ins followed by success (NK-002), Account locked out (NK-011).

# Stappen
1. Is het IP een VPN-pool (10.60.0.0/22), een eigen uitgaand adres of een bekend reis-IP van deze gebruiker. Entity page van het IP.
2. Baseline: SigninLogs van de gebruiker over 7 dagen. Zelfde land, zelfde UserAgent, zelfde app.
3. MFA: ResultType 500121, 50074, 50076, 50079 in de uren ervoor. Veel pushes en dan een succes is MFA-moeheid.
4. Na het succes: wat deed de sessie. Mail-regels, nieuwe MFA-methode (AuditLogs), downloads.
5. Bel of chat de gebruiker alleen via een bekend kanaal, nooit via het e-mailadres uit de alert.
6. Bevestigd: escaleren naar L2, wachtwoord en sessies via servicedesk, incident op High.
7. Niet bevestigd maar onverklaard: Active laten, opmerking met wat je controleerde, overdragen.

# Let op
Location in SigninLogs komt uit geo-IP en is bij mobiele netwerken en VPN-diensten vaak fout. Een land is een aanwijzing, geen bewijs.`,
  ),
  playbook(
    'pb-host',
    'Host: nieuwe service, vreemd proces op DC, brute force',
    `# Alerts
New service installed on server (NK-004), Uncommon process on domain controller (NK-005), Brute force attempt against Windows host (NK-003), Privileged account logon outside office hours (NK-010).

# Stappen
1. CMDB: is de host bekend, wie is eigenaar, is er een change (vraag NOC-change).
2. Het proces: pad, commandoregel, ouderproces, account. Bekende beheer-tooling (Veeam, SCCM, monitoring) staat in de kennisbank onder CMDB.
3. Rond het moment: 4624 op de host (wie zat erop), 4688 ervoor en erna, Sysmon 3 (netwerkverbindingen), DnsEvents van het host-IP.
4. Zijsprong: hetzelfde account op andere hosts in hetzelfde uur (lateral movement).
5. Bij een DC of jump host zonder change: direct escaleren naar L2 en CERT-piket, host isoleren via NOC pas na akkoord L2.
6. Brute force: bron-IP intern of extern, welke accounts, is er een 4624 na de reeks. Scanner op de watchlist is ruis, maar een scanner die slaagt niet.

# Query
\`\`\`
SecurityEvent | where TimeGenerated between (datetime(<start>) .. datetime(<eind>)) | where Computer startswith "<host>" | where EventID in (4624, 4688, 7045, 4672) | project TimeGenerated, EventID, Account, TargetUserName, NewProcessName, CommandLine, IpAddress | sort by TimeGenerated asc
\`\`\``,
  ),
  playbook(
    'pb-dns',
    'DNS: veel NXDOMAIN, nieuw domein, beaconing',
    `# Alerts
Excessive NXDOMAIN from single host (NK-009).

# Stappen
1. Welke namen: make_set(Name) per ClientIP. Willekeurige tekens wijzen op DGA, een vaste reeks op een stuk gereedschap dat zoekt.
2. Is de ClientIP een scanner of monitoringhost (watchlist Scanners, CMDB-rol scanner, nps, wsus). Dan ruis, en een tuningticket.
3. Nieuw domein: baseline over 7 dagen (leftanti). Resolved IP buiten eigen ranges.
4. Beaconing: CommonSecurityLog sessies naar hetzelfde doel met vaste tussenpozen (prev en percentile, zie KQL-spiekbrief).
5. Bij een werkstation: proces erbij via Sysmon 22 ontbreekt hier; gebruik 4688 en Sysmon 3 op het moment van de lookups.
6. Bevestigd: host isoleren via NOC, L2 erbij, IOC's in het ticket.`,
  ),
  playbook(
    'pb-simswap',
    'SIM-swap en insider',
    `# Alerts
SIM swap outside store opening hours (NK-006), Multiple SIM swaps by one agent (NK-007), meldingen van klanten via servicedesk, verzoeken van de fraudedesk.

# Eigenaarschap
De fraudedesk is eigenaar van insiderzaken. Het SOC levert de technische feiten en houdt het incident open. Namen van medewerkers alleen in het ticket met markering "beperkte kring".

# Stappen
1. CrmAudit_CL: wie deed de wissel, welk kanaal, welke verificatiemethode, was er een override en met welke reden.
2. SimChange_CL (via fraudedesk): ChangeType (physical, esim, port_out), ProvisioningStatus, tijd tussen aanvraag en provisioning.
3. Hetzelfde AgentId over 7 dagen: aantal wissels, kanaal, tijden, vergeleken met collega's van dezelfde winkel.
4. De klant: PortalLogin_CL (nieuw apparaat, mislukte MFA), ServiceDesk_CL (belde de klant zelf, met welke verificatie).
5. Bij meerdere klanten door een agent buiten openingstijd: nummers blokkeren via fraudedesk, escaleren naar L2 en fraudedesk, overweeg Cbw-vroegtijdige waarschuwing als het significant kan worden (zie Cbw-spiekbrief).
6. Geen CDR-tabel: verkeersgegevens vraag je niet op in de werkplek. Dat loopt via de fraudedesk en de jurist.

# Let op
Een winkel die op zaterdag open is, geeft weekendwissels die legitiem zijn. Kijk naar de openingstijden van de winkel (Contactlijst, winkels) voordat je "buiten openingstijd" gelooft.`,
  ),
  playbook(
    'pb-mailbox',
    'Postvakregel, overgenomen postvak en betalingsfraude',
    `# Alerts
Inbox rule hides or moves finance mail (NK-013), meldingen van crediteuren of een leverancier over een gewijzigd rekeningnummer, gebruikers die een mail missen.

# Stappen
1. De regel zelf: OfficeActivity met Operation New-InboxRule of Set-InboxRule. Lees Parameters: naam, voorwaarden (woorden, afzender), MoveToFolder, MarkAsRead, DeleteMessage, ForwardTo.
2. Wie en vanaf waar: ClientIP (met poort bij Exchange) en ClientInfoString. Kantoor of thuislijn van de medewerker, of een hostingadres.
3. Rijen van dezelfde SessionId: MailItemsAccessed, Send, SoftDelete. Wat werd er gelezen, verstuurd en weggehaald.
4. De aanmelding: SigninLogs van het account. Een succes zonder toestel vanaf een vreemd adres, met MFA geslaagd, wijst op een proxy die de MFA doorgeeft (adversary in the middle). Een token dat daarna wordt hergebruikt, geeft geen nieuwe interactieve aanmelding: het staat in AADNonInteractiveUserSignInLogs. Zelfde SessionId als de aanmelding via de proxy, een ander IP, geen toestel. AADUserRiskEvents kan het later nog als anomalousToken melden (offline detectie, uren na het gebruik).
5. De ingang: een phishingmail kort ervoor, EmailEvents en EmailPostDeliveryEvents.
6. Betalingsfraude: verstuurde mail van het account naar crediteuren of leveranciers (EmailEvents, Intra-org en Outbound). Waarschuw crediteuren direct, per mail of telefoon; een geblokkeerd account haalt geen betaling terug.
7. Via Verzoek IT-beheer: sessies intrekken en wachtwoord resetten, postvakregel verwijderen. Escaleer naar CERT.

# Let op
Mensen maken zelf ook regels op woorden als factuur. Een eigen regel komt van kantoor of thuis, heeft een naam die zegt wat hij doet, gaat naar een zichtbare map en markeert niets als gelezen. Regels uit Outlook op het bureaublad staan als UpdateInboxRules in de log, met OperationProperties in plaats van Parameters.
De unified audit log komt laat binnen: een half uur is normaal, langer komt voor. Kijk naar ingestion_time().`,
  ),
  {
    id: 'escalatie',
    group: 'Werkwijze',
    title: 'Escalatiematrix',
    body: `# Wie bel je wanneer
| Situatie | Naar | Kanaal | Binnen |
| Twijfel over triage of impact | L2 | #soc, Hulp vragen | direct |
| Bevestigde compromittering account | L2, daarna servicedesk voor reset | #soc, Escaleren | 15 min |
| Server, DC of jump host geraakt | L2 en CERT-piket | #cert-oncall, Escaleren | direct |
| Insider of fraude met klantgegevens | Fraudedesk (eigenaar), L2 geïnformeerd | #fraudedesk, Verzoek | 30 min |
| Netwerkblokkade, isolatie, change opvragen | NOC | #noc, Verzoek NOC | na akkoord L2 |
| Account, postvak of mailfilter (sessies, regels, afzenders) | IT-beheer via de servicedesk | #servicedesk, Verzoek IT-beheer | direct |
| Mogelijke betalingsfraude | Crediteuren direct waarschuwen, CERT-piket | mail aan crediteuren plus #cert-oncall | voor de eerstvolgende betaalrun |
| Mogelijk significant incident (Cbw) | Shift lead en CERT, melding door de functionaris | #cert-oncall | kennisneming start de klok |
| Persoonsgegevens gelekt | Privacy officer (privacy@noordkabel.example) | mail plus #soc | zelfde dienst |
| Pers, klanten of toezichthouder bellen | Shift lead, nooit zelf antwoorden | #soc | direct |

# De zeven vragen van CERT
CERT-piket stelt bij elke escalatie dezelfde vragen. Heb ze klaar:
1. Wat is er precies gezien (bron, tijd in UTC, entiteit)?
2. Sinds wanneer, en is het nog gaande?
3. Welke systemen en accounts zijn geraakt, en welke mogelijk?
4. Wat is de impact op dienstverlening en klanten, nu en verwacht?
5. Wat is al gedaan (geblokkeerd, gereset, geïsoleerd) en door wie?
6. Welk bewijs is veiliggesteld (bookmarks, exports, hashes)?
7. Wie weet ervan en wie moet het nog weten?

# Vroeg escaleren
Een escalatie die achteraf niet nodig was, kost tien minuten. Een late escalatie kost een nacht. In de debrief wordt vroeg escaleren nooit afgestraft.`,
  },
  {
    id: 'contacten',
    group: 'Werkwijze',
    title: 'Contactlijst',
    body: `# Intern (fictief, Noordkabel)
| Rol | Bereik | Hoe |
| SOC L2 | 07:00 tot 23:00 | #soc |
| Shift lead | 07:00 tot 19:00 | #soc, toestel 2410 |
| CERT-piket | 24/7 | #cert-oncall, piket 06-0000 0001 |
| NOC | 24/7 | #noc, toestel 2000 |
| Change manager | kantooruren | #noc-change |
| Fraudedesk | 08:00 tot 22:00 | #fraudedesk, toestel 2600 |
| Servicedesk en IT-beheer | 07:00 tot 18:00, IT-beheer piket daarna | #servicedesk, toestel 2000 |
| Crediteuren | kantooruren, betaalrun vrijdag 16:00 | crediteuren@noordkabel.example, toestel 2650 |
| Privacy officer (FG) | kantooruren | privacy@noordkabel.example |
| Jurist | kantooruren | juridisch@noordkabel.example |
| Communicatie | kantooruren, piket via shift lead | communicatie@noordkabel.example |

# Winkels en openingstijden
Winkels: maandag tot zaterdag 09:00 tot 18:00, koopavond donderdag tot 21:00, zondag gesloten. Dealers: eigen tijden, meestal 10:00 tot 18:00. Telefonische klantenservice 08:00 tot 22:00. Portaal: altijd.

# Extern
| Partij | Waarvoor | Hoe |
| NCSC (CSIRT en meldpunt) | Cbw-meldingen, advies | MijnNCSC of webformulier; 24/7 piket |
| RDI | toezichthouder telecom onder de Cbw | via de functionaris, niet door het SOC |
| Autoriteit Persoonsgegevens | datalekmelding AVG | Meldformulier datalekken, door de FG |
| Partner-CSIRT's | IOC-uitwisseling | cert@noordkabel.example, TLP respecteren |
| Abuse desks | meldingen over eigen IP-ruimte | abuse@noordkabel.example |

> In deze simulatie zijn alle namen, nummers en adressen fictief. De echte contactgegevens van NCSC, RDI en AP staan op hun eigen sites.`,
  },
  {
    id: 'cbw',
    group: 'Wet',
    title: 'Cbw en AVG spiekbrief',
    body: `# Termijnen (Cbw, in werking sinds 15 augustus 2026)
| Stap | Artikel | Termijn |
| Vroegtijdige waarschuwing | Cbw art. 26 lid 1 | onverwijld, uiterlijk 24 uur na kennisneming |
| Melding (update plus initiële beoordeling) | Cbw art. 27 lid 1 | onverwijld, uiterlijk 72 uur na kennisneming |
| Tussentijds verslag | Cbw art. 28 | op verzoek |
| Eindverslag | Cbw art. 29 lid 1 | een maand na de 72-uursmelding |
> Stb. 2026, 187 (Cbw) en Stb. 2026, 189 (Cbb). https://zoek.officielebekendmakingen.nl/stb-2026-187.html

# De klok start bij kennisneming
"onverwijld of, indien dat niet mogelijk is, binnen 24 uur nadat zij kennis heeft gekregen van het significante incident" (Cbw art. 26 lid 1). Niet bij de alert, niet bij het ticket: bij het moment dat de organisatie er redelijkerwijs kennis van had. Een melding van een collega telt.

# Vroegtijdige waarschuwing: drie verplichte velden (Cbw art. 26 lid 2)
1. Of het significante incident vermoedelijk door een onrechtmatige of kwaadwillige handeling is veroorzaakt.
2. Of het significante incident grensoverschrijdende gevolgen kan hebben.
3. De contactgegevens van de functionaris die verantwoordelijk is voor de melding.
Zo mogelijk ook (Cbb art. 24): vermoedelijk tijdstip van aanvang; aard en merkbare gevolgen; prognose van de hersteltijd; genomen of voorgenomen maatregelen.
> "Vermoedelijke oorzaak" is geen verplicht veld. Wie dat invult in plaats van de drie hierboven, meldt verkeerd.

# Melding na 72 uur (Cbw art. 27 lid 1)
a. indien van toepassing een update van de informatie uit art. 26; b. een initiële beoordeling van het incident, met inbegrip van de ernst en de gevolgen; c. indien beschikbaar de indicatoren voor aantasting; d. alle informatie waarmee CSIRT en bevoegde autoriteit grensoverschrijdende gevolgen kunnen bepalen.

# Wanneer is het significant (Cbw art. 25 lid 2)
a. een ernstige operationele verstoring van de diensten of financiële verliezen veroorzaakt of kan veroorzaken; of b. andere entiteiten heeft getroffen of kan treffen door aanzienlijke materiële of immateriële schade.
Telecomdrempels (Regeling cyberbeveiliging EZK, art. 7 en 8): onder meer een onderbreking voor 50.000 of meer gebruikers gedurende 4 uur of langer, of onbereikbaarheid van het alarmnummer. Een inbraak op één jump host of een SIM-swapgolf haalt die drempels niet vanzelf, maar kan onder sub b vallen. Twijfel is hier normaal: leg hem voor aan de shift lead en CERT.
> Stcrt. 2026, 25627. https://zoek.officielebekendmakingen.nl/stcrt-2026-25627.html

# Waar en door wie
Aan het CSIRT (NCSC) en de bevoegde autoriteit (minister van EZ, toezicht door de RDI). In de praktijk één melding via MijnNCSC. De melding doet de aangewezen functionaris, niet de L1. Het SOC levert de feiten en de tijdstippen.
> Besluit aanwijzing toezichthouders, Stcrt. 2026, 25628. https://www.ncsc.nl/cyberincidenten-melden-bij-het-ncsc

# AVG-datalek (AVG art. 33)
Aan de Autoriteit Persoonsgegevens zonder onredelijke vertraging en indien mogelijk uiterlijk 72 uur na kennisneming, tenzij waarschijnlijk geen risico. Inhoud (art. 33 lid 3): a. aard van de inbreuk, waar mogelijk categorieën en aantal betrokkenen en registers; b. naam en contactgegevens van de FG of een ander contactpunt; c. waarschijnlijke gevolgen; d. genomen of voorgestelde maatregelen, waaronder beperking van nadelige gevolgen. De Cbw-melding vervangt de AVG-melding niet: twee aparte meldingen.
> https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32016R0679 en https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-een-datalek

# Rechtspraak die dit tastbaar maakt
ECLI:NL:RBNNE:2024:4600: onrechtmatige toegang bij een telecomdealer, simswaps, diefstal van cryptovaluta, 42 maanden gevangenisstraf.
> https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBNNE:2024:4600`,
  },
  {
    id: 'ticket',
    group: 'Werkwijze',
    title: 'Een ticket dat een collega kan overnemen',
    body: `# De velden
| Veld | Wat erin staat | Niet |
| Wie | Accounts, hosts, IP's, klantnummers. Bij een insider: "medewerker winkel X", naam alleen in beperkte kring | Namen van collega's in het gewone ticket |
| Wat | Wat er technisch gebeurde, in de volgorde waarin het gebeurde | "Verdachte activiteit" zonder meer |
| Wanneer | Eerste en laatste gebeurtenis in UTC, en het moment van kennisneming | Alleen de tijd van de alert |
| Waar | Systemen, locaties, kanalen | Alles wat je nog niet hebt gecontroleerd |
| Impact | Nu en verwacht: accounts, klanten, diensten, gegevens | Giswerk zonder "mogelijk" ervoor |
| Bewijs | Bookmarks uit Logs, met notitie waarom deze rij telt | Schermafbeeldingen zonder query |
| Volgende stap | Wie doet wat, wanneer | "Monitoren" |
| Prioriteit | P1 dienst of klantgegevens geraakt, P2 bevestigde compromittering, P3 verdacht en onverklaard, P4 ruis en tuning | |
| Classificatie | TP, BP, FP zoals in het incident | Leeg laten bij sluiten |

# Tijd
Alle tijden in het ticket in UTC, net als in de logs. Zet er "UTC" achter. De klok rechtsboven is Amsterdam.`,
  },
  {
    id: 'kql',
    group: 'KQL',
    title: 'KQL-spiekbrief',
    body: `# Regels die tijd schelen
- Begin altijd met een tijdfilter: where TimeGenerated > ago(1h). Zonder filter leest de motor de hele historie.
- ResultType in SigninLogs is een string: == "0", niet == 0.
- Entities in SecurityAlert is tekst: eerst todynamic(), dan mv-expand.
- In AADNonInteractiveUserSignInLogs zijn DeviceDetail, LocationDetails en Status tekst, anders dan in SigninLogs: parse_json(LocationDetails).city.
- has zoekt hele woorden, contains een deelreeks. has is sneller en mist "adm-carla" bij has "carla".
- sort by is aflopend. Zet asc als je de eerste wilt.
- join zonder kind is innerunique: een linkerrij per sleutel. Voor een baseline gebruik je leftanti.
- now() is de simulatieklok. Een rij die pas over twee minuten binnenkomt, is er nu nog niet.
- Tijd in resultaten staat in UTC. Amsterdam is in de winter een uur later.

De werkende queries per tabel staan hieronder; Open in Logs zet ze in de editor.`,
  },
]

export const KB_GROUPS = ['Werkwijze', 'Playbooks', 'Wet', 'KQL', 'CMDB']
