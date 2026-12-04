# Playtest 1: nulmeting dienst B

Eerste gemeten playtest. Dit is de **nulmeting** voor de onderzoeksvraag van
project 1: welke ontwerpkenmerken maken een offline oefendienst leerzaam, en
verbetert zo'n dienst de kwaliteit van triage, escalatie en overdracht. Zonder
een beginpunt is er later niets om verbetering aan af te meten.

Deze sessie **draait de eigenaar zelf**. Twee of drie HvA-studenten die de
dienst niet kennen spelen dienst B. De bouwer observeert en helpt niet. Het
bouwwerk (de motor, de nakijker, de debrief) staat klaar; wat hier ontbreekt is
de waarneming van echte spelers, en die kan alleen een mens met spelers in de
kamer verzamelen.

## Wie en wat

- 2 of 3 spelers, L1- of L2-niveau, geen uitleg vooraf behalve "je neemt een
  dienst over, alles staat op het scherm".
- Dienst: **Donderdagochtend** (dienst B; het onderwerp staat alleen in het
  trainerpaneel), niveau **1** voor L1-spelers,
  **2a** voor wie verder is. Niveau 2b (frictie) alleen als er tijd over is.
- Per speler een eigen seed uit phish-01..20, zodat de cast verschilt en spelers
  elkaar niet kunnen naspelen.
- Klok op de standaard van het niveau (niveau 1: 4x, niveau 2a: 6x). De trainer
  pauzeert alleen bij een technische hapering, niet om te helpen.
- Laat spelers vooraf niet de README of docs/ lezen: daar staat wat de dienst is.
- Duur: niveau 1 is 4 uur dienst op 4x is ongeveer 60 minuten; 2a op 6x ongeveer
  40 minuten. Reken 90 minuten per speler met debrief.

## Meten met de rubriek

De nakijker levert vier cijfers plus de velden. Noteer per speler:

| Maat | Bron | Waarde |
| --- | --- | --- |
| Totaal (0-100) | debrief, kop | |
| Juistheid (0-50) | debrief, tegel | |
| Volgorde (0-30) | debrief, tegel | |
| Snelheid, SLA (0-10) | debrief, tegel | |
| Meldingen (0-10) | debrief, tegel | |
| Incident herkend? | tijdlijn-tab, klopt de keten | ja / deels / nee |
| Escalatie op tijd? | handelingen-tab | ja / laat / niet |
| Overdracht compleet? | velden-tab | ja / deels / nee |
| Tijd tot eerste handeling | journaal, eerste niet-stille actie | min |
| Tijd tot triage incident | journaal, incident.assign | min |

De vier cijfers en de tijden zijn de harde nulmeting. De drie ja/deels/nee-regels
vatten de onderzoeksvraag samen: triage, escalatie, overdracht.

## Observeren, niet helpen

Schrijf mee in het trainerpaneel (observatienotitie, los van de score). Let op:

1. **Waar lopen ze vast.** Welk venster vinden ze niet, welke query lukt niet,
   waar blijven ze hangen. Noteer het tijdstip.
2. **Wat voelt nep.** Elke regel data, mail of chat die een analist niet gelooft.
   Dit voedt docs/REALISME-TODO.md.
3. **Wat de ruis doet.** Volgen ze een decoy (scanner, net group, MFA-registratie)
   en hoe lang. Te makkelijk of te gemeen is allebei een bevinding.
4. **Of elke actie aankomt.** Zien en horen ze dat een handeling gebeurt, of
   twijfelen ze of er iets is opgeslagen.

## Afstellen na afloop (stap 3 van MP7)

Pas hierna, op wat je zag, niet op gevoel. Kandidaten en hun huidige stand:

- **Ruisverhouding** (volume 0,5 / 1 / 1,5 op het startscherm). Standaard 1. Te
  druk om de keten te vinden: omlaag. Te leeg om echt te zoeken: omhoog.
- **Klokfactoren** (niveau 1: 4x, 2a/2b: 6x). Lopen spelers achter de feiten aan:
  trager. Zitten ze te wachten: sneller.
- **L2-hints** (aan op niveau 1). Geven ze te veel weg of komen ze te vroeg:
  later laten vallen of korter.
- **CERT-vragen** (de zeven eerste vragen). Te streng of te mild bij overname:
  de drempel per vraag bijstellen.

Elke wijziging met de reden in deze file en in docs/REALISME-TODO.md.

## Uitslag

(In te vullen na de sessie. Per speler de tabel hierboven, daaronder de drie
belangrijkste bevindingen en de doorgevoerde wijzigingen met commit-hash.)

### Speler 1

### Speler 2

### Speler 3

### Drie bevindingen

1.
2.
3.

### Doorgevoerd
