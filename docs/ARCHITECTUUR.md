# Architectuur

Shiftlab is een offline SOC-dienstsimulator. Een dienst is data; de motor speelt hem af.

```
                      +-----------------------------+
                      |  Dienstdefinitie (content)   |
                      |  src/shifts/*.ts             |
                      |  seed, niveau, injects,      |
                      |  waarheid, rubriek, debrief  |
                      +--------------+--------------+
                                     |
                                     v
  +------------------+     +---------+---------+     +------------------+
  |  Generator       |---->|  Tabellen          |<----|  Injects op      |
  |  engine/generator|     |  (in-memory, UTC)  |     |  simtijd         |
  |  seed -> wereld  |     |  SecurityEvent,    |     |  alert, mail,    |
  |  basisfrequenties|     |  SigninLogs, ...   |     |  chat, uitval    |
  +------------------+     +---------+---------+     +------------------+
                                     |
                                     v
                           +---------+---------+
                           |  KQL-subset        |
                           |  engine/kql        |
                           |  parse -> evaluate |
                           +---------+---------+
                                     |
                                     v
  +------------------+     +---------+---------+     +------------------+
  |  Klok            |---->|  Werkplek (UI)     |---->|  Onderzoeksstaat |
  |  engine/clock    |     |  src/workplace     |     |  engine/state    |
  |  simtijd, factor,|     |  incidenten, logs, |     |  wat bekeken,    |
  |  SLA, Cbw, AVG   |     |  mail, chat, ...   |     |  bookmarks,      |
  +------------------+     +---------+---------+     |  handelingen     |
                                     |               +--------+---------+
                                     |                        |
                                     v                        v
                           +---------+---------+     +--------+---------+
                           |  Collega-logica    |<----|  Nakijker        |
                           |  L2, CERT, NOC,    |     |  engine/grader   |
                           |  fraudedesk        |     |  per veld, orde  |
                           +--------------------+     +--------+---------+
                                                               |
                                                               v
                                                      +--------+---------+
                                                      |  Debrief         |
                                                      |  twee tijdlijnen |
                                                      |  gevolgen        |
                                                      +------------------+
```

## Stroom van een dienst

1. De trainer of speler kiest een dienst, een seed en een niveau.
2. De generator bouwt de wereld (Noordkabel: medewerkers, hosts, klanten, agents) en vult de tabellen met ruis volgens basisfrequenties. Decoys krijgen een label in de waarheid.
3. De klok start op de starttijd van de dienst en loopt met de factor van het niveau (2x, 4x, 6x). Injects vuren op simtijd.
4. De speler werkt in de werkplek: zoekt met KQL, leest mail, chat, opent entiteiten, maakt bookmarks, schrijft het ticket, escaleert, meldt, draagt over.
5. Elke handeling gaat naar de onderzoeksstaat. Collega's reageren op die staat, niet op de getypte tekst.
6. Aan het eind kijkt de nakijker per veld en op volgorde na, en bouwt de debrief: de aanvalstijdlijn uit de waarheid naast de tijdlijn uit de staat.

## Grenzen

- Geen backend, geen netwerk. Alles draait in de browser vanaf `dist/index.html`.
- Geen taalmodel. Vrije tekst wordt per veld op verplichte elementen gecontroleerd.
- Geen persoonsgegevens. Dossier staat standaard uit; de debrief is van de speler.
- Een taal: TypeScript. Generator, KQL en UI delen een datamodel (docs/DATAMODEL.md).

## Mappen

| Map                  | Inhoud                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| src/engine/generator | seeded PRNG, wereld, basisfrequenties, injects                                                                                                    |
| src/engine/kql       | tokenizer, parser, compiler met statische typen, evaluator, foutmeldingen in Sentinel-stijl (zie KQL.md)                                          |
| src/engine/clock     | simtijd, factor, pauze, timers                                                                                                                    |
| src/engine/state     | onderzoeksstaat                                                                                                                                   |
| src/engine/grader    | nakijker, score, debrief-opbouw                                                                                                                   |
| src/workplace        | UI-vensters                                                                                                                                       |
| src/shifts           | diensten als content: format.ts (het formaat), run.ts (dienst naar sessie en injects), rustige-nacht.ts; publiek alleen dienst B en Rustige nacht |
| tests                | Vitest                                                                                                                                            |
| docs                 | dit document, datamodel, tijd, Cbw, eigendom, dienst schrijven, trainer, privacy, handover                                                        |

Diensten met niet-publieke veldnamen staan buiten deze repo (D:\shiftlab-kpn).
