# Tijd in Shiftlab

Alles wat met tijd te maken heeft, staat hier. Dit is de bron van waarheid voor de generator, de KQL-laag en de UI.

## Drie klokken

| Klok | Wat | Waar zichtbaar |
| --- | --- | --- |
| Gebeurtenistijd | Het moment waarop iets echt gebeurde. Bestaat alleen in de generator. | Nergens direct. |
| `TimeGenerated` | Gebeurtenistijd plus de klokafwijking van de bron. Dit is wat de bron zelf in het log zet. | In elke tabel, zoals in Sentinel. |
| `_IngestionTime` | Het moment waarop de rij in de SIEM aankwam. Gebeurtenistijd plus een vertraging per bron. | Via `ingestion_time()` in KQL. De rij is pas zichtbaar als de simulatieklok hier voorbij is. |

In Sentinel is `TimeGenerated` de tijd die de bron rapporteert en `ingestion_time()` de tijd van aankomst. Dat verschil is in de praktijk de oorzaak van "waarom zie ik dit nu pas", en daarom bestaat het hier ook.

## Opslag en weergave

- Alle tijden zijn UTC, opgeslagen als epoch-milliseconden.
- De UI toont Europe/Amsterdam. In de winter is dat UTC+1, in de zomer UTC+2.
- `TimeGenerated` in resultaten staat in UTC, zoals in Sentinel. De speler ziet dus een uur verschil met de wandklok. Dat is bewust: het is een van de dingen die een L1 moet leren.
- Zomertijd komt uit `Intl.DateTimeFormat` met `timeZone: 'Europe/Amsterdam'`. De generator berekent lokale uren per uurblok, niet per rij.

## Activiteitscurve

Het volume per bron volgt het Amsterdamse uur en de weekdag (`officeActivity` in `time.ts`).

| Lokaal uur | 0-5 | 6 | 7 | 8 | 9-11 | 12 | 13-15 | 16 | 17 | 18 | 19-23 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Factor | 0.03-0.04 | 0.15 | 0.45 | 0.8 | 1.0 | 0.7 | 0.9 | 0.7 | 0.4 | 0.2 | 0.12-0.05 |

- Weekend: 15 procent van een werkdag.
- Maandagochtend 8-11: 30 procent extra (iedereen logt in, wachtwoorden verlopen).
- Vrijdag vanaf 15: 30 procent minder.
- Servers, SOC en NOC hebben een bodem van 35 procent en volgen daarbovenop de kantoorcurve (`opsActivity`).
- Klantkanalen: winkels 9-18 (niet op zondag), telefoon 8-22, portaal hele dag met een piek 18-21 (`customerActivity`).

## Klokafwijking per bron

Een echte omgeving heeft nooit overal dezelfde klok. De standaard staat in `DEFAULT_TIMING`:

| Bron | Afwijking | Vertraging (gemiddeld) | Reden |
| --- | --- | --- | --- |
| Windows (SecurityEvent, Event) | 0 | 45-50 s | AD-synchroon. |
| SigninLogs | 0 | 3 min | Entra ID levert in batches. |
| EmailEvents, UrlClickEvents | 0 | 4-5 min | Defender for Office levert in batches. |
| DnsEvents | -8 s | 2 min | DNS-server loopt iets achter. |
| CommonSecurityLog (firewall, proxy, VPN) | +133 s | 90 s | Firewall-klok loopt ruim twee minuten voor. Dit is de klassieke valkuil. |
| Syslog | +2 s | 60 s | Linux met NTP, klein verschil. |
| Device* (EDR) | 0 | 2 min | Cloud-agent. |
| CrmAudit_CL, ServiceDesk_CL | 0 | 10 min | Batch-export uit het CRM. |
| SimChange_CL | +41 s | 15 min | Provisioningsysteem, eigen klok, langzame export. |
| PortalLogin_CL | 0 | 5 min | Webserverlogs via een collector. |

Een dienst kan deze waarden overschrijven, bijvoorbeeld om in level 2b een bron een uur te laten achterlopen of een hele bron 40 minuten later te laten aankomen.

## Gevolgen voor de speler

1. Een firewallregel en een Windows-logon van dezelfde actie liggen ruim twee minuten uit elkaar in `TimeGenerated`. Wie op de minuut correleert, mist de koppeling.
2. Een `SimChange_CL`-rij van 14:02 is pas rond 14:17 zoekbaar. Wie om 14:10 zoekt en niets vindt, moet later nog een keer kijken.
3. `TimeGenerated` is UTC. Een melding van de klantenservice "om kwart over drie" is in het log 14:15 (winter) of 13:15 (zomer).
4. `ingestion_time()` is de enige manier om te bewijzen dat een rij laat binnenkwam. In de debrief staat dit expliciet.

## Historie

Een dienst van acht uur heeft 24 uur volledige historie ervoor en zes dagen met 10 procent dichtheid daarvoor. Dat is genoeg om "is dit normaal voor deze gebruiker" te beantwoorden zonder dat de generator in de weg zit.
