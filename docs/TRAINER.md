# De trainer

Een dienst draait zonder trainer: de speler start zelf, de motor kijkt na, de
debrief legt uit. De trainer maakt er een les van. Dit beschrijft wat de trainer
doet en waar de knoppen zitten.

Reken **anderhalf uur trainer per speleruur**: voorbereiden, meekijken, de
debrief bespreken.

## Starten

1. Open de motor (`dist/index.html`, of de dev-server). Het startscherm vraagt
   naam, dienst, niveau, starttijd, seed en volume.
2. **Dienst en niveau.** Niveau 0 is de rondleiding (geen incident), 1 is L1-
   triage met één incident en hints, 2a is L2-onderzoek met twee incidenten,
   2b is 2a met frictie (een bron valt uit, logs komen laat, de klok wijkt af).
3. **Seed.** Elke seed (bijvoorbeeld phish-01) geeft dezelfde wereld en dezelfde
   aanval, maar de cast verschilt: een andere medewerker klikt, een andere host.
   Geef spelers naast elkaar verschillende seeds zodat ze elkaar niet naspelen.
4. **Volume.** Klein, normaal of druk; hoeveel ruis door de wachtrij loopt.
5. De klok loopt op de factor van het niveau (0: 2x, 1: 4x, 2a/2b: 6x). Je kunt
   die tijdens de dienst wijzigen.

## Tijdens de dienst

De trainerstrook onderaan heeft drie knoppen: **Paneel**, **Tweede scherm** en,
na de overdracht, **Debrief**.

- **Pauze en kloksnelheid** staan in de strook en in het paneel. Pauzeer bij een
  hapering of om iets te bespreken, niet om te helpen met de zaak zelf.
- **Het paneel** (knop Paneel) toont:
  - de **antwoordsleutel**: de score tot nu toe en de zeven eerste vragen van de
    CERT, met per vraag of het werk ze al beantwoordt. Zet dit alleen aan als je
    wilt meekijken; de speler ziet het niet.
  - **injects maken** zonder code: een chatbericht, een mail, een telefoontje,
    een alert of een bronuitval op de simulatieklok inbrengen. Zo kun je druk
    toevoegen of een speler een duw geven.
  - de **observatienotitie** en, op niveaus met hints, de **L2-hints** die de
    motor zou geven.
- **Het tweede scherm** (knop Tweede scherm) opent `#trainer` in een nieuwe tab
  van dezelfde browser. Dat scherm volgt de dienst via de browser zelf: klok,
  voortgang, het journaal van de laatste handelingen. Je kunt er pauzeren, de
  klok wijzigen, de antwoordsleutel aanzetten, een chatbericht inbrengen en de
  notitie schrijven. Bedoeld voor een tweede monitor naast de speler.

## De observatienotitie

Schrijf wat de score niet ziet: twijfelde de speler lang voor een escalatie, las
hij de overdrachtsmail, vroeg hij hulp, volgde hij een decoy. De notitie staat
los van de score en wordt alleen bewaard als het dossier aan staat (zie
docs/PRIVACY.md); standaard verdwijnt hij met de tab.

## De debrief bespreken

Na de overdracht (of via de knop Debrief) komt de debrief: het totaal in vier
delen, en vijf tabs — tijdlijnen, handelingen, velden, gevolgen, en "wat doe ik
anders".

- Bespreek met de speler erbij. De debrief is van de speler.
- Begin bij de **tijdlijnen** (wat gebeurde er echt, wat zag de speler) en de
  **gevolgen** (wat volgt er in de wereld), niet bij het cijfer.
- Bij **velden** staat naast de tekst van de speler hoe een senior het schrijft.
  Gebruik dat om te laten zien wat een goed ticket of een goede overdracht is,
  niet om af te rekenen.
- Vroeg escaleren is geen fout. De CERT vraagt terug wat ontbreekt; dat is de les.

## Wat de trainer niet doet

- Niet de zaak oplossen voor de speler. Een duw via een inject of een hint mag;
  het antwoord geven niet.
- De score niet in een mail aan een leidinggevende zetten. Rapporteer over de
  groep en de dienst (welke stappen worden vaak gemist), niet over een persoon.
  Zie docs/PRIVACY.md.
