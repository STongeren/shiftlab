# Een dienst schrijven

Een dienst is content. Er zit geen code in: geen functies, geen voorwaarden, alleen gegevens in het formaat van `src/shifts/format.ts`. De motor leest de dienst, zet de injects op de simulatieklok, laat de collega's reageren en bouwt aan het eind de debrief. Wie een dienst schrijft hoeft de motor niet te kennen.

Dit document beschrijft het formaat met "Rustige nacht" (`src/shifts/rustige-nacht.ts`) als voorbeeld. Dienst B komt er als tweede voorbeeld bij, met een lege sjabloon (MP8).

## Wat een dienst is

Een dienst duurt een paar uur simtijd en drie kwartier tot anderhalf uur wandkloktijd. De speler krijgt een wachtrij met ruis, en daar doorheen nul, een of twee echte incidenten. De dienst zegt niet hoe de speler moet werken; de dienst zegt wat er gebeurt, wat waar is, en wat een senior gedaan zou hebben.

Acht onderdelen, in de volgorde van het formaat:

| Onderdeel                | Veld                        | Wat erin staat                                                                                               |
| ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1. Metadata              | `meta`                      | naam, telco, dag en starttijd, duur, seeds, briefing, niveaus                                                |
| 2. Niveaus               | `meta.levels` plus `LEVELS` | welke niveaus de dienst kent; de schakelaars per niveau staan vast in het formaat                            |
| 3. Injects               | `injects`                   | wat er op simtijd binnenkomt                                                                                 |
| 4. Waarheid              | `incidents`, `decoys`       | de aanvalstijdlijn per incident, en wat alleen op een incident lijkt                                         |
| 5. Verwachte handelingen | `expected`, `order`         | wat een goede analist doet, en in welke volgorde                                                             |
| 6. Rubriek               | `rubric`                    | per veld van ticket, overdracht en meldingen: wat erin moet staan, in welke vormen, met het senior-voorbeeld |
| 7. Debrief               | `debrief`                   | eerste kwartier, gevolgen, twijfel van de expert, wat in het echt langer duurt                               |
| 8. Ingang                | `incidents[].entry`         | hoe het incident de speler bereikt                                                                           |

Niveau 0 heeft nog een negende onderdeel: de rondleiding (`tour`).

## 1. Metadata

```ts
meta: {
  id: 'rustige-nacht',          // kleine letters, cijfers, streepjes; ook de sleutel in opgeslagen resultaten
  name: 'Rustige nacht',
  telco: 'Noordkabel',
  day: 'di', startLocal: '23:00', // de motor kiest de eerstvolgende dinsdag; de trainer kan de datum nog wijzigen
  hours: 3,                       // simtijd
  seeds: { prefix: 'nacht', count: 20 }, // nacht-01 tot nacht-20: seeds waarvan je weet dat ze werken
  levels: ['0', '1'],
  briefing: `...`,                // Nederlands, vooraf getoond; legt de klokfactor uit
}
```

De briefing is de enige tekst die de speler leest voordat de klok loopt. Zeg erin wat voor dienst het is, wat er verwacht wordt, en dat de klok sneller loopt dan de wandklok. Noem geen incident.

## 2. Niveaus

Niveaus zitten op de dienst, niet op de persoon. Dezelfde dienst speelt op elk niveau dat `meta.levels` noemt; het niveau bepaalt wat aan staat. De schakelaars staan in `LEVELS` in het formaat en zijn voor elke dienst gelijk:

| Niveau            | Klok         | Incidenten aan | Escaleren | L2-hints | Frictie | Rondleiding |
| ----------------- | ------------ | -------------- | --------- | -------- | ------- | ----------- |
| 0 Rondleiding     | 2x           | 0              | nee       | nee      | nee     | ja          |
| 1 L1: triage      | 4x           | 1              | ja        | ja       | nee     | nee         |
| 2a L2: onderzoek  | 6x           | 2              | ja        | nee      | nee     | nee         |
| 2b L2 met frictie | 6x           | 2              | ja        | nee      | ja      | nee         |
| 3 CERT on-call    | gereserveerd |                |           |          |         |             |
| 4 Dienstleider    | gereserveerd |                |           |          |         |             |

"Incidenten aan" telt vanaf het begin van `incidents`: op niveau 1 speelt het eerste incident, op 2a de eerste twee. Een dienst met nul incidenten is op elk niveau een rustige dienst. Frictie zijn de injects van soort `outage` en `timing`; die worden op niveaus zonder frictie weggelaten, wat je ook in `levels` zet.

Een inject, verwachte handeling of rubriekveld kan met `levels: ['1']` tot bepaalde niveaus beperkt worden, en met `incident: 'id'` aan een incident gekoppeld worden: dan doet het alleen mee als dat incident aan staat.

## 3. Injects

Elke inject heeft een `id`, een `atMin` (minuten na de start van de dienst, simtijd; negatief is ervoor) en een soort:

| Soort    | Wat er gebeurt                                                                                                                             | Velden                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `mail`   | mail in het SOC-postvak, met volledige headers                                                                                             | `from` (rol of extern adres), `subject`, `body`, `mailKind`, `auth` (spf, dkim, dmarc), `attachments` |
| `chat`   | bericht in een kanaal                                                                                                                      | `channel`, `from`, `text`                                                                             |
| `phone`  | inkomend telefoontje; de servicedesk neemt op en zet het transcript in #servicedesk                                                        | `caller`, `callerRole`, `transcript` (regels)                                                         |
| `alert`  | een SIEM-alert met incident, buiten de uurlijkse regels om                                                                                 | `rule` (NK-001.. of een eigen regel), `compromisedEntity`, `entities`, `table`, `startMin`, `endMin`  |
| `rows`   | rijen die echt gebeurd zijn; de tabel-timing (vertraging, afwijking) geldt                                                                 | `table`, `rows` met `offsetMin`                                                                       |
| `outage` | een bron valt uit: rijen in het venster komen nooit aan                                                                                    | `table`, `fromMin`, `toMin`, `where` (bijvoorbeeld een host), `reason`                                |
| `timing` | een bron komt laat of met een klok die afwijkt, vanaf dit moment                                                                           | `table`, `delayMeanMin`, `skewMin`, `reason`                                                          |
| `reply`  | wat fraudedesk of NOC antwoordt op een verzoek van de speler                                                                               | `to`, `request` (crm, sim, block; block-ip, isolate, change), `target`, `delayMin`, `text`            |
| `script` | rijen die van de wereld afhangen (wie klikte, welke host): een functie die ze met de generator-helpers neerzet, zodat ze op de ruis lijken | `run(c)` met `c.ds`, `c.world`, `c.rng`, `c.at`, `c.cast`, `c.ctx(label, at?)`                        |

Wie spreekt is een rol uit het rooster (`{ role: 'l2' }`, `lead`, `cert`, `noc`, `noc2`, `change`, `fraud`, `fraud2`, `servicedesk`, `servicedesk2`) of een naam (`{ name: 'Annemiek Peeters' }`). Rollen krijgen per seed een andere medewerker uit de gegenereerde wereld, met een mailadres dat in de logs klopt. Externe afzenders zijn `{ address, name, external: true }`.

`rows`, `outage`, `timing` en `script` gaan de generator in voordat de historie wordt gemaakt (een `script` draait op zijn `atMin`, maar schrijft in het verleden en de toekomst zoals het wil). De rest levert de motor af op de klok. Een `reply` heeft geen tijd: die wordt gebruikt zodra de speler het verzoek doet.

`timing` met een `where` geldt alleen voor de rijen waarvan die kolommen kloppen: zo loopt de proxy in CET terwijl de firewall in dezelfde tabel in UTC blijft. Een `alert` met `provider` komt uit een ander product dan de eigen regels, bijvoorbeeld Identity Protection.

**Cast per seed.** `cast(world, rng)` kiest wie deze seed de hoofdrollen speelt (wie klikte, van wie het wachtwoord op de jump host stond) en geeft een `Record<string, string>` terug. In de tekst van injects, onderwerpen, transcripts en alert-entiteiten verwijs je ernaar met `{sleutel}`; de motor vult dat in. Een `script` leest dezelfde namen uit `c.cast` en zoekt de medewerker op via `world.employeeByUpn`, zodat de logs en de verhaaltekst over dezelfde persoon gaan.

Uit Rustige nacht:

```ts
{
  id: 'vpn-call', kind: 'phone', atMin: 27,
  caller: 'Annemiek Peeters', callerRole: 'accountmanager Sales, Rotterdam',
  transcript: [
    'Belt vanuit huis, VPN wil niet verbinden sinds een uur.',
    'Heeft vanmiddag haar wachtwoord gewijzigd; de laptop vroeg er twee keer om.',
    'Vraagt of het SOC haar account geblokkeerd heeft.',
  ],
}
```

## 4. Waarheid

Per incident een tijdlijn in stappen. Elke stap heeft een ATT&CK-techniek, de entiteiten, en waar het spoor zit: tabel plus een kolom=waarde die de rijen vindt. De debrief legt deze tijdlijn naast die van de speler. `later` noemt wat in het echt pas dagen later komt (forensisch beeld, proxy-analyse) zodat de debrief dat eerlijk kan zeggen.

```ts
incidents: [
  {
    id: 'phish-jump',
    title: '...',
    entry: 'servicedesk',
    entryText: 'Een medewerker meldt dat hij op iets geklikt heeft.',
    timeline: [
      {
        id: 's1',
        atMin: 74,
        technique: { id: 'T1566.002', name: 'Spearphishing Link' },
        tactic: 'InitialAccess',
        what: '40 medewerkers krijgen "Je wachtwoord verloopt vandaag".',
        entities: ['noordkabel-servicedesk.example'],
        evidence: [
          {
            table: 'EmailEvents',
            column: 'SenderFromDomain',
            value: 'noordkabel-servicedesk.example',
          },
        ],
      },
    ],
    later: ['Het forensisch beeld van JMP-01: twee dagen.'],
  },
]
```

Decoys zijn dingen die op een incident lijken en het niet zijn. De generator maakt er zelf een paar (zie `src/engine/generator/decoys.ts`); de dienst beschrijft ze zodat de debrief ze kan benoemen, met de uitleg waarom het ruis was.

## 5. Verwachte handelingen

Een verwachte handeling wijst naar het journaal van de speler: de soort handeling (`kind`) en, waar nodig, een deel van de details of een tekst die erin moet voorkomen. De soorten zijn wat de werkplek vastlegt: `incident.assign`, `incident.close`, `incident.comment`, `logs.run`, `logs.bookmark`, `entity.open`, `mail.open`, `mail.send`, `chat.message`, `chat.escalate`, `chat.help`, `chat.fraud-request`, `chat.noc-request`, `customer.open`, `customer.request`, `ticket.save`, `notify.cbwEarly`, `notify.cbw72`, `notify.avg`, `handover.submit`, `kb.open`, `window.open`.

```ts
{ id: 'assign', label: 'Een open incident aan jezelf toewijzen',
  match: { kind: 'incident.assign' }, weight: 2,
  why: 'Status New naar Active telt voor de SLA. Wat niemand pakt, ziet niemand.' }
```

`why` is wat de speler leest als de handeling gemist is. Geen rood kruis zonder uitleg. Met `forbidden: true` beschrijf je wat niet mag (een klantdossier openen zonder incident); doen kost dan het gewicht.

Volgorde-eisen staan apart in `order`: dit voor dat, met de reden. Bewijs vastleggen voordat je een account laat blokkeren. Escaleren met de zeven CERT-vragen beantwoord. Bij een insider: fraudedesk als eigenaar, beperkte kring, bewijsborging, geen eigen blokkade zonder instructie.

## 6. Rubriek per veld

Meldplicht per dienst staat in `notifications: { required: ['cbwEarly', 'cbw72', 'avg'], why }`. Zonder dat veld verwacht de nakijker geen melding, en kost een ingediende melding de tien meldingspunten: een melding zonder incident is ook fout.

De nakijker kijkt per veld: ticket (wie, wat, wanneer, waar, impact, volgende stap), escalatiebericht, overdracht (open, gedaan, wachtend, eerste handeling), meldingen. Per veld noem je de elementen die erin moeten staan, elk met meerdere geaccepteerde vormen als reguliere expressie (een IP, een hostnaam, een tijd in UTC of CET), en de reden. Daarnaast het senior-voorbeeld: hoe een ervaren analist dat veld zou schrijven. Dat voorbeeld komt in de debrief naast de tekst van de speler.

```ts
{ field: 'ticket.when', label: 'Wanneer',
  elements: [{ name: 'een tijdstip met tijdzone',
    forms: ['\\d{1,2}:\\d{2}\\s*(UTC|Z|CET|CEST|lokaal|Amsterdam)', '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}'],
    why: 'Logs staan in UTC, de klok in Amsterdam. Zeg welke.' }],
  senior: '2026-12-09 00:12 UTC (01:12 lokaal), eerste logon; laatste activiteit 00:31 UTC.' }
```

## 7. Debrief

- `firstQuarter`: wat er in het eerste kwartier toe deed, in woorden.
- `consequences`: drie of vier voorgeschreven gevolgen. Elk gevolg heeft een voorwaarde (gemiste handelingen, of iets dat juist gebeurde) en een tekst die zegt wat er dan in de wereld volgt. Geen moraal: niet "dat was fout", wel "de ochtendploeg begint zonder beeld en belt om 07:20 de piket".
- `doubt`: waar de expert zelf twijfelde. Dit is de plek waar de speler leert dat het vak geen antwoordenlijst is.
- `slow`: wat in het echt langer duurt dan in de dienst.

Het veld "wat doe ik anders" en de vergelijking met de vorige run zijn van de debrief zelf (MP5), niet van de dienst.

## 8. Ingang

Elk incident heeft een ingang: `siem-alert`, `noc-ticket`, `servicedesk`, `external-cert`, `bank`, `fraud-rule` of `colleague`. De ingang bepaalt welke inject het incident aankondigt en wat de speler als eerste ziet. Wissel per dienst; een SOC dat alleen SIEM-alerts krijgt bestaat niet.

## Rondleiding (niveau 0)

Een dienst die niveau 0 kent heeft een `tour`: per venster een opdracht met een voorwaarde uit het journaal waaraan de motor ziet dat hij gedaan is, en per tabel een werkende query. De opdracht staat onderin in de statusbalk zodra het venster open is; een vinkje als hij af is. De queries staan in de kennisbank.

```ts
{ window: 'mail', task: 'Lees de overdrachtsmail van de vorige dienst.',
  done: { kind: 'mail.open', text: 'Overdracht' } }
```

## Controleren

`validateShift(shift)` geeft een lijst problemen: dubbele ids, een inject na het einde, een techniek die geen ATT&CK-id is, een rubriekvorm die geen geldige expressie is, een debrief met te weinig gevolgen. De test `tests/shifts.test.ts` draait dat over elke dienst in de registry, laadt elke dienst op elk niveau, zet de klok vooruit en kijkt of de injects op tijd aankomen, en draait elke rondleidingsquery.

Speel de dienst daarna zelf op elk niveau, met minstens drie seeds. Wat niet klopt gaat in `docs/REALISME-TODO.md`.

## Wat buiten de dienst blijft

- Namen van echte bedrijven, personen of producten van KPN. De wereld is Noordkabel, de domeinen eindigen op `.example`, IP-adressen komen uit 192.0.2.0/24, 198.51.100.0/24 en 203.0.113.0/24.
- Veldnamen van KPN. Diensten die die nodig hebben staan buiten deze repository.
- Code. Als een dienst iets nodig heeft dat het formaat niet kan, verandert het formaat, niet de dienst.
