# Een dienst schrijven

Een dienst is content. Er zit geen code in: geen functies, geen voorwaarden, alleen gegevens in het formaat van `src/shifts/format.ts`. De motor leest de dienst, zet de injects op de simulatieklok, laat de collega's reageren en bouwt aan het eind de debrief. Wie een dienst schrijft hoeft de motor niet te kennen.

Dit document beschrijft het formaat met "Rustige nacht" (`src/shifts/rustige-nacht.ts`) als eerste voorbeeld. Dienst B (`src/shifts/dienst-b.ts`) staat verderop als tweede, groter voorbeeld, gevolgd door een lege sjabloon.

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

Een inject, verwachte handeling, rubriekveld of gevolg kan met `levels: ['1']` tot bepaalde niveaus beperkt worden, en met `incident: 'id'` aan een incident gekoppeld worden: dan doet het alleen mee als dat incident aan staat.

Ook een incident kan `levels` hebben. Dan telt het alleen mee op die niveaus, en het tellen begint bij de incidenten die over blijven. Zo is "Rustige nacht" op niveau 0 en 1 een nacht zonder incident en op 2a en 2b een nacht met twee: de incidenten staan op `levels: ['2a', '2b']`.

Teksten die over de dienst als geheel gaan, kunnen per niveau anders zijn in `byLevel`: een eigen briefing, en een eigen `firstQuarter`, `doubt` en `slow` voor de debrief. Wat er niet staat, komt uit `meta` en `debrief`. Een briefing die zegt "er is vannacht geen incident" klopt op niveau 1 en liegt op 2a; zet dan op 2a een eigen briefing.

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
| `reply`  | wat fraudedesk, NOC, IT-beheer of een geadresseerde antwoordt op een verzoek of mail van de speler                                         | `to` (fraud, noc, it, mail), `request`, `target`, `delayMin`, `text`, `fromName` (bij mail)           |
| `script` | rijen die van de wereld afhangen (wie klikte, welke host): een functie die ze met de generator-helpers neerzet, zodat ze op de ruis lijken | `run(c)` met `c.ds`, `c.world`, `c.rng`, `c.at`, `c.cast`, `c.ctx(label, at?)`                        |

Wie spreekt is een rol uit het rooster (`{ role: 'l2' }`, `lead`, `cert`, `noc`, `noc2`, `change`, `fraud`, `fraud2`, `servicedesk`, `servicedesk2`) of een naam (`{ name: 'Annemiek Peeters' }`). Rollen krijgen per seed een andere medewerker uit de gegenereerde wereld, met een mailadres dat in de logs klopt. Externe afzenders zijn `{ address, name, external: true }`.

`rows`, `outage`, `timing` en `script` gaan de generator in voordat de historie wordt gemaakt (een `script` draait op zijn `atMin`, maar schrijft in het verleden en de toekomst zoals het wil). De rest levert de motor af op de klok. Een `reply` heeft geen tijd: die wordt gebruikt zodra de speler het verzoek doet.

De ruis is alleen de laatste twaalf uur voor de dienst op volle dichtheid; daarvoor, tot zeven dagen terug, op 10 procent (TIJD.md). Rijen die een dienst zelf neerzet worden nooit verdund. Een aanval die dagen voor de dienst begint staat dus op volle sterkte in een dunne achtergrond, en een detectie die op volume rekent (bijvoorbeeld vijf mislukte pogingen per uur) vuurt in de dunne historie minder vaak.

Verzoeken per `to`:

- `fraud`: crm, sim, block.
- `noc`: block-ip, isolate, change.
- `it`: revoke, inbox-rule, purge, block-sender.
- `mail`: altijd send, met het adres als `target`.

Een account als doel mag met of zonder domein. Een mail-`reply` komt van `fromName`, bijvoorbeeld `{apClerkName}`, vanaf het adres waar de speler heen mailde.

Test een nieuwe dienst met een speelronde in `tests/playthrough-<dienst>.test.ts`: een zorgvuldige en een haastige speler, via de store. Haal de seeds uit `tests/bots/seeds.ts` (`seeds()` en `runs()`). Dan loopt `SWEEP=8 npx vitest run tests/playthrough-` je dienst op elk niveau over acht seeds. Een seed die faalt is een fout in de dienst, niet in de test. Met `SCORES=1` en `--silent=false` erbij print elke ronde ook het cijfer; roep daarvoor `noteScore(g.total)` aan voor je `expect(g.total)`.

De `queries` van een rondleiding staan op niveau 0 als knoppen boven de editor in Logs. Een klik laadt de query; Run voert hem uit.

Elke inject kan `unlessDone` dragen: het id van een verwachte handeling. Heeft de speler die al gedaan, dan blijft de inject weg. Zo komt niemand vragen wat het SOC al verteld heeft.

Een journaalregel van een incidenthandeling draagt `incidentTitle` en `incidentEntities`. Een `match.text` kan zo twee incidenten van dezelfde regel uit elkaar houden op het account: `{ruleMakerSam}`.

`timing` met een `where` geldt alleen voor de rijen waarvan die kolommen kloppen: zo loopt de proxy in CET terwijl de firewall in dezelfde tabel in UTC blijft. Een `alert` met `provider` komt uit een ander product dan de eigen regels, bijvoorbeeld Identity Protection.

**Cast per seed.** `cast(world, rng)` kiest wie deze seed de hoofdrollen speelt (wie klikte, van wie het wachtwoord op de jump host stond) en geeft een `Record<string, string>` terug. In de tekst van injects, onderwerpen, transcripts en alert-entiteiten verwijs je ernaar met `{sleutel}`; de motor vult dat in, en ook in de aanvalsstappen, de senior-voorbeelden en de debrief (niet in patronen en queries). Een `script` leest dezelfde namen uit `c.cast` en zoekt de medewerker op via `world.employeeByUpn`, zodat de logs en de verhaaltekst over dezelfde persoon gaan.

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

Hoe de matcher kijkt:

- `kind` is exact, met een uitzondering: `logs.bookmark` telt ook een hele query als bewijs (`logs.bookmark.query`).
- `detail` vergelijkt velden in de details, en bij chatverzoeken ook in de actie zelf: `{ kind: 'chat.noc-request', detail: { subtype: 'isolate' } }`.
- `text` zoekt in het label en de details, hoofdletterongevoelig. Een lijst betekent: een van deze. Handelingen op een incident dragen de titel van dat incident mee (`incidentTitle`), dus `{ kind: 'incident.close', text: 'domain controller', detail: { classification: 'BenignPositive' } }` raakt alleen het sluiten van dat incident, ook al verschilt het nummer per seed.

Een `match.text` zoekt zonder hoofdletters en moet aan het begin van een woord staan: `SigninLogs` telt niet voor een query op `AADNonInteractiveUserSignInLogs`. Wil je die tabel, noem hem dan voluit.

Kan een handeling op twee goede manieren, dan zet je de tweede in `also`: `{ match: { kind: 'logs.run', text: 'SimChange_CL' }, also: [{ kind: 'chat.fraud-request', detail: { subtype: 'sim' } }] }`. Zelf in de tabel kijken of het de fraudedesk vragen telt dan allebei. Ontbreekt de bron op een frictieniveau, maak dan een aparte handeling voor dat niveau zonder de query: een lege tabel nakijken is daar geen werk.

`why` is wat de speler leest als de handeling gemist is. Geen rood kruis zonder uitleg. Met `forbidden: true` beschrijf je wat niet mag (een klantdossier openen zonder incident); doen kost dan het gewicht.

Volgorde-eisen staan apart in `order`: dit voor dat, met de reden. Bewijs vastleggen voordat je een account laat blokkeren. Escaleren met de zeven CERT-vragen beantwoord. Bij een insider: fraudedesk als eigenaar, beperkte kring, bewijsborging, geen eigen blokkade zonder instructie.

## 6. Rubriek per veld

Meldplicht per dienst staat in `notifications: { required: ['cbwEarly', 'cbw72', 'avg'], why }`. Zonder dat veld verwacht de nakijker geen melding, en kost een ingediende melding de tien meldingspunten: een melding zonder incident is ook fout.

De nakijker kijkt per veld: ticket (wie, wat, wanneer, waar, impact, volgende stap), escalatiebericht, overdracht (open, gedaan, wachtend, eerste handeling), meldingen. Per veld noem je de elementen die erin moeten staan, elk met meerdere geaccepteerde vormen als reguliere expressie (een IP, een hostnaam, een tijd in UTC of CET), en de reden. Daarnaast het senior-voorbeeld: hoe een ervaren analist dat veld zou schrijven. Dat voorbeeld komt in de debrief naast de tekst van de speler, en moet zelf aan de rubriek voldoen (een test controleert dat). Incidentnummers verschillen per seed: schrijf `{nr:deel van de titel}` en de debrief maakt er "Incident 12289:" van. Op dezelfde manier geeft `{account:deel van de titel}` het eerste account uit dat incident (zonder domein) en `{first:deel van de titel}` de eerste activiteit als "02:14 UTC (03:14 lokaal)". Cast-velden zoals `{victim}` worden overal ingevuld, ook in de tekst en het doel (`target`) van een `reply` en in de query van een eigen alertregel. Een telefoonnummer als doel herkent de desk in elke vorm: 06, +316 of 00316, met of zonder spaties.

```ts
{ field: 'ticket.when', label: 'Wanneer',
  elements: [{ name: 'een tijdstip met tijdzone',
    forms: ['\\d{1,2}:\\d{2}\\s*(UTC|Z|CET|CEST|lokaal|Amsterdam)', '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}'],
    why: 'Logs staan in UTC, de klok in Amsterdam. Zeg welke.' }],
  senior: '2026-12-09 00:12 UTC (01:12 lokaal), eerste logon; laatste activiteit 00:31 UTC.' }
```

## 7. Debrief

- `firstQuarter`: wat er in het eerste kwartier toe deed, in woorden.
- `consequences`: drie of vier voorgeschreven gevolgen per niveau (een gevolg met `levels` telt alleen op die niveaus). Elk gevolg heeft een voorwaarde (gemiste handelingen, of iets dat juist gebeurde) en een tekst die zegt wat er dan in de wereld volgt. Geen moraal: niet "dat was fout", wel "de ochtendploeg begint zonder beeld en belt om 07:20 de piket".
- `doubt`: waar de expert zelf twijfelde. Dit is de plek waar de speler leert dat het vak geen antwoordenlijst is.
- `slow`: wat in het echt langer duurt dan in de dienst.

Het veld "wat doe ik anders" en de vergelijking met de vorige run zijn van de debrief zelf (MP5), niet van de dienst.

## 8. Ingang

Elk incident heeft een ingang: `siem-alert`, `noc-ticket`, `servicedesk`, `external-cert`, `bank`, `fraud-rule` of `colleague`. De ingang bepaalt welke inject het incident aankondigt en wat de speler als eerste ziet. Wissel per dienst; een SOC dat alleen SIEM-alerts krijgt bestaat niet.

## Dienst B: een aanval als script

"Rustige nacht" zet zijn incident met losse `rows`-injects neer: een handvol
rijen op een vast tijdstip. Dat werkt voor een rustige keten, maar een phishing-
tot-jump-host-aanval raakt tien tabellen en moet tussen de ruis liggen, niet
ernaast. Dienst B gebruikt daarom twee dingen die het formaat erbij kreeg: een
**cast** per seed en een **script**-inject.

### Cast: wie de aanval raakt verschilt per seed

`cast(world, rng)` kiest uit de wereld wie de rollen speelt en geeft een platte
tabel terug. Overal in de dienst (onderwerpen, teksten, alert-entiteiten) vervang
je een rol met `{sleutel}`; de motor vult de naam in bij het laden. Zo kan geen
speler de dienst van zijn buurman naspelen.

```ts
cast(world, rng) {
  const victim = rng.pick(world.employees.filter((e) => !e.isAdmin && e.department === 'Sales'))
  const admin = rng.pick(world.employees.filter((e) => e.isAdmin && e.department === 'IT'))
  return {
    victim: victim.upn,            // gebruik als {victim}
    victimName: victim.displayName,
    admin: admin.adminAccount,
    foreignIp: `203.0.113.${rng.int(20, 230)}`,
  }
}
```

### Script: de aanval tussen de ruis leggen

Een `script`-inject is een functie die bij het klaarzetten draait, voordat de
dienst begint. Hij krijgt de dataset, de wereld, een eigen seeded `rng`, de cast
en een `ctx` om rijen te stempelen, en legt de aanval neer met dezelfde helpers
waarmee de generator de ruis maakt. Daardoor is het bewijs niet te onderscheiden
van echt verkeer; de speler moet het vinden, niet herkennen aan een ander
formaat. De analytics-regels (NK-004, NK-008) gaan vanzelf af op wat het script
neerzet, net als op echte activiteit.

```ts
{
  id: 'attack',
  kind: 'script',
  atMin: 14,
  run(c) {
    const at = (min: number) => c.shiftStart + min * MINUTE
    // Lookalike-domein met eigen SPF/DKIM: DMARC pass, niet aligned.
    c.world.mailDomains.set('noordkabel-servicedesk.example', {
      domain: 'noordkabel-servicedesk.example', spf: true, dkim: true,
      dmarc: 'quarantine', ips: ['203.0.113.140'],
    })
    // c.cast.victim is een UPN; zoek de medewerker in de wereld op.
    const victim = c.world.employeeByUpn.get(c.cast.victim)!
    mail.emitMail(c.ctx('mail', at(14)), at(14), { to: victim, /* ... */ })
    mail.emitClick(/* ... */)                 // UrlClickEvents
    signin.signinRow(/* MFA-moeheid: 3x 500121, dan 0 */)
    network.emitVpn(/* SAML-login vanaf {foreignIp} */)
    windows.emitLogon(/* 4624 type 3 dan 10 op JMP-01 */)
    windows.emitKerberos(/* 4768/4769 op de DC */)
    windows.emitProcess(/* 4688 recon */)
    network.emitWeb(/* beacon en 180 MB exfil */)
  },
}
```

De hele keten staat als waarheid in `incidents[].timeline` met een ATT&CK-id per
stap; het script en de tijdlijn vertellen hetzelfde verhaal, het ene in data, het
andere voor de nakijker en de debrief.

### Frictie op één bron

Niveau 2b zet de EDR op de jump host "uit" en laat de firewall te laat loggen.
Dat is geen vlag in een scherm maar een `outage` en een `timing` op de data:

```ts
{ kind: 'outage', table: 'DeviceProcessEvents', fromMin: 0, toMin: 240,
  where: { DeviceName: 'jmp-01.nk.example' }, reason: 'EDR-agent offline' },
{ kind: 'timing', table: 'CommonSecurityLog', atMin: 0, delayMeanMin: 20 },
```

De recon is er dan alleen nog in `SecurityEvent` 4688, en het firewallbeeld loopt
twintig minuten achter. De speler merkt het alleen als hij de bron mist.

## Rondleiding (niveau 0)

Een dienst die niveau 0 kent heeft een `tour`: per venster een opdracht met een voorwaarde uit het journaal waaraan de motor ziet dat hij gedaan is, en per tabel een werkende query. De opdracht staat onderin in de statusbalk zodra het venster open is; een vinkje als hij af is. De queries staan in de kennisbank.

```ts
{ window: 'mail', task: 'Lees de overdrachtsmail van de vorige dienst.',
  done: { kind: 'mail.open', text: 'Overdracht' } }
```

### Een naam die niets verraadt

De speler ziet de naam en de briefing van een dienst voordat hij begint. Zet er
dus niet in wat er gebeurt: "Donderdagochtend", niet "Phishing en een jump host".
Het onderwerp gaat in `meta.topic`; dat tonen alleen het trainerpaneel en de
debrief.

### Een gemelde mail met de originele headers

Wie de headers moet lezen, heeft de mail nodig zoals die bij de medewerker
binnenkwam. Een `mail`-inject met `forwarded` zet het origineel met eigen
`Received`- en `Authentication-Results`-regels onder het meldbericht:

```ts
{ id: 'reported-mail', kind: 'mail', atMin: 69, mailKind: 'user-report',
  from: { name: '{victimName}', upn: '{victim}' },
  subject: 'Gemeld als phishing: Actie vereist: je wachtwoord verloopt vandaag',
  body: 'Dit bericht is door de gebruiker gemeld met Phishing melden.',
  forwarded: {
    from: { address: 'it-support@noordkabel-servicedesk.example',
            name: 'Noordkabel IT Service', ip: '203.0.113.140' },
    to: '{victim}', atMin: 14,
    subject: 'Actie vereist: je wachtwoord verloopt vandaag', body: '...',
    auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } } }
```

### Een aanval die dagen voor de dienst begint

Zondagavond begint op vrijdagmiddag: de phish, de toestemming en het meelezen
liggen twee dagen voor de dienst. Dat kan, zolang het binnen de geschiedenis
valt: de werkplek maakt standaard 24 uur volle en zes dagen dunne geschiedenis.
Leg de rijen met een script-inject op een negatieve `atMin` (vrijdag 15:10 is
`-3050` voor een dienst op zondag 18:00). De regels lopen ook over die uren:
een alert van vrijdag is door de weekendploeg al opgepakt en gesloten, zoals in
het echt.

Twee dingen om op te letten:

- De tijdkiezer van Logs staat op 24 uur. Een query met een eigen filter op
  TimeGenerated zet hem op "Set in query", zoals in het portaal; zonder filter
  ziet de speler alleen de laatste dag.
- Een speeltest met kleine geschiedenis (`thinHistoryDays: 0`) ziet de dagen
  ervoor niet. Geef de test zoveel dagen als de aanval teruggaat.

### Verzoeken aan IT-beheer

Een `reply`-inject met `to: 'it'` antwoordt op een verzoek uit de chat. De
soorten (`request`): `revoke` (sessies intrekken en wachtwoord resetten),
`inbox-rule`, `purge`, `block-sender` en `app-consent` (toestemming aan een app
intrekken en de app uitschakelen; doel is de naam van de app of de AppId). Een
doel zonder domein vindt ook het account met domein; een appnaam moet heel
getypt zijn, dus geef voor "DocuSafe" en "DocuSafe Viewer" elk een antwoord.

## Lege sjabloon

Kopieer naar `src/shifts/<id>.ts`, voeg de dienst toe aan `src/shifts/index.ts`,
en vul in. Laat weg wat je niet gebruikt; `cast`, een `script`-inject, `tour` en
`provider` zijn er voor de zwaardere diensten. De velden hieronder volgen
`src/shifts/format.ts` precies.

```ts
import type { Shift } from './format'

export const mijnDienst: Shift = {
  meta: {
    id: 'mijn-dienst', // kleine letters, cijfers, streepjes
    name: '',
    telco: 'Noordkabel',
    day: 'di',
    startLocal: '23:00',
    hours: 3, // simtijd
    seeds: { prefix: 'mijn', count: 20 },
    briefing: ``, // Nederlands, legt de klokfactor uit
    levels: ['0', '1'],
    density: 1, // ruisvolume, 1 is de ontworpen omvang
    topic: '', // waar de dienst over gaat; alleen trainer en debrief
  },

  // Optioneel: alleen als er per seed iets verschilt (wie klikte, welke host).
  cast(world, rng) {
    return {} // sleutels gebruik je als {sleutel} in de teksten
  },

  // De eerste N incidenten staan aan op een niveau (N = LEVELS[niveau].incidents).
  // Zet het echte incident eerst, een decoy-incident dat pas op L2 meespeelt daarna.
  incidents: [
    {
      id: '',
      title: '',
      entry: 'siem-alert', // of noc-ticket, servicedesk, external-cert, bank, fraud-rule, colleague
      entryText: '', // wat de speler als eerste ziet
      timeline: [
        {
          id: '',
          atMin: 0,
          technique: { id: 'T1566.002', name: 'Phishing: Spearphishing Link' },
          tactic: 'initial-access',
          what: '', // een of twee zinnen Nederlands
          entities: [], // accounts, hosts, ip's die meedoen
          evidence: [{ table: '', column: '', value: '' }],
        },
      ],
      later: [], // wat pas na dagen zichtbaar wordt
    },
  ],

  decoys: [
    { id: '', title: '', explanation: '' }, // ruis die op een incident lijkt, en waarom het er geen is
  ],

  injects: [
    // { kind: 'mail', atMin: 0, from: { role: 'lead' }, subject: '', body: '' },
    // { kind: 'chat', atMin: 0, channel: 'soc', from: { role: 'lead' }, text: '' },
    // { kind: 'phone', atMin: 0, caller: '', callerRole: '', transcript: [] },
    // { kind: 'alert', atMin: 0, rule: 'NK-004', compromisedEntity: '', entities: [], table: 'SecurityAlert' },
    // { kind: 'rows', table: '', atMin: 0, rows: [{ row: {} }] },
    // { kind: 'script', id: '', atMin: 0, run(c) {} },
    // { kind: 'outage', table: '', fromMin: 0, toMin: 0, reason: '' },          // alleen op frictieniveaus
    // { kind: 'timing', table: '', atMin: 0, delayMeanMin: 20, reason: '' },    // alleen op frictieniveaus
    // { kind: 'reply', to: 'noc', request: 'isolate', delayMin: 5, text: '' },
  ],

  expected: [
    { id: '', label: '', match: { kind: '' }, weight: 1, why: '' },
    // forbidden: true voor iets dat juist niet mag; levels/incident om te beperken
  ],

  order: [
    // { before: '', after: '', why: '' },
  ],

  rubric: [
    { field: 'ticket.what', label: '', elements: [{ name: '', forms: [''], why: '' }], senior: '' },
  ],

  debrief: {
    firstQuarter: '',
    consequences: [
      { id: '', when: { missed: [''] }, text: '' }, // of when: { happened: { kind: '' } }
    ],
    doubt: '',
    slow: [],
  },

  // Alleen als niveau 0 erbij zit.
  tour: {
    steps: [
      // { window: 'mail', task: '', done: { kind: 'mail.open', text: '' } },
    ],
    queries: [
      // { table: 'SigninLogs', title: '', query: '' },
    ],
  },

  notifications: { required: [], why: '' }, // required: cbwEarly | cbw72 | avg
}
```

## Controleren

`validateShift(shift)` geeft een lijst problemen: dubbele ids, een inject na het einde, een techniek die geen ATT&CK-id is, een rubriekvorm die geen geldige expressie is, een debrief met te weinig gevolgen. De test `tests/shifts.test.ts` draait dat over elke dienst in de registry, laadt elke dienst op elk niveau, zet de klok vooruit en kijkt of de injects op tijd aankomen, en draait elke rondleidingsquery.

Speel de dienst daarna zelf op elk niveau, met minstens drie seeds. Wat niet klopt gaat in `docs/REALISME-TODO.md`.

## Wat buiten de dienst blijft

- Namen van echte bedrijven, personen of producten van KPN. De wereld is Noordkabel, de domeinen eindigen op `.example`, IP-adressen komen uit 192.0.2.0/24, 198.51.100.0/24 en 203.0.113.0/24.
- Veldnamen van KPN. Diensten die die nodig hebben staan buiten deze repository.
- Code. Als een dienst iets nodig heeft dat het formaat niet kan, verandert het formaat, niet de dienst.
