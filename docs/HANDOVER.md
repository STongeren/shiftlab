# Overdracht

Wat het stagebedrijf krijgt, hoe het draait zonder internet en zonder npm, en
hoe je het bijwerkt. Voor de eigendoms- en licentieafspraken: docs/EIGENDOM.md.

## Wat KPN krijgt

- **Deze repository**: de broncode, de documentatie (docs/), de tests en de twee
  publieke diensten ("Rustige nacht" en dienst B). Alle rechten voorbehouden;
  het stagebedrijf krijgt de licentie uit docs/EIGENDOM.md.
- **Een offline pakket**: één bestand, `dist/index.html`, met alles erin
  (de motor, de stijl, de twee diensten). Geen losse bestanden, geen map met
  afhankelijkheden.
- Niet in deze repository: dienst A (SIM-swap via een insider) en alles met
  veldnamen van KPN. Dat staat apart (D:\shiftlab-kpn) en blijft van het bedrijf.

## Draaien zonder internet en zonder npm

De motor is een statische webpagina. Er is geen server, geen cloud, geen account,
en er gaat niets de machine af.

1. Neem het bestand `dist/index.html`.
2. Dubbelklik het, of sleep het in een browser (Chrome of Edge). Het opent vanaf
   de schijf; `file://` is genoeg.
3. Vul een naam in, kies een dienst en een niveau, en start.

Dat is alles. Het pakket werkt op een machine zonder internet, zonder Node en
zonder iets te installeren. Een USB-stick of een gedeelde map volstaat om het te
verspreiden. Voor een tweede scherm (de trainer): open `dist/index.html` nog een
keer in **dezelfde browser** en zet `#trainer` achter het adres; de twee tabs
praten via de browser, niet via het netwerk.

## Zelf een pakket bouwen

Nodig: Node 20 of hoger. Eenmalig, met internet, om de afhankelijkheden te halen:

```
npm install
```

Daarna, ook offline:

```
npm run build
```

Dat levert een nieuwe `dist/index.html`. De build draait eerst de
TypeScript-controle; faalt die, dan is er geen pakket.

## Bijwerken

- **Een dienst toevoegen of wijzigen** is content, geen code: zie
  docs/DIENST-SCHRIJVEN.md. Een nieuwe dienst komt in `src/shifts/`, wordt
  toegevoegd aan `src/shifts/index.ts`, en verschijnt vanzelf op het startscherm.
- **De motor wijzigen**: `npm run test` moet groen blijven (de reproduceerbaar-
  heid, de KQL-semantiek, de Windows-codes en de nakijker staan in tests/). Daarna
  opnieuw bouwen. Wijzigingen aan de motor in stagetijd vloeien terug naar deze
  repository, tenzij ze vertrouwelijke informatie bevatten (docs/EIGENDOM.md).
- **Controleren voor je uitlevert**: `npm run build`, open de verse
  `dist/index.html`, speel beide diensten op elk niveau. Wat niet klopt gaat in
  docs/REALISME-TODO.md.

## Waar wat staat

| Map | Wat |
|---|---|
| `src/engine/` | generator, KQL, nakijker, klok, onderzoeksstaat |
| `src/workplace/` | de werkplek (vensters, trainer, debrief) |
| `src/shifts/` | de diensten als content |
| `docs/` | ontwerp, datamodel, tijd, KQL, privacy, deze overdracht |
| `tests/` | reproduceerbaarheid, KQL, nakijker, diensten |
| `dist/` | het offline pakket (na `npm run build`) |
