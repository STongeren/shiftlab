# Privacy van de speler

Een dossier per analist is monitoring van werknemers. Daarom staat het uit, en gaat het alleen aan onder voorwaarden die vooraf op papier staan.

## Wat de motor bewaart

| Wat | Waar | Standaard | Voor wie |
|---|---|---|---|
| De debrief van de dienst die net gespeeld is | alleen in het geheugen van de browsertab | altijd | de speler, tijdens de debrief |
| Een samenvatting van de vorige run op dezelfde dienst en hetzelfde niveau: score in vier delen, gemiste handelingen, het eigen "wat doe ik anders" | `localStorage` van de browser, sleutel `shiftlab.last.<dienst>.<niveau>` | aan | de speler, in de debrief ("vorige keer") |
| Dossier: elke run met score, gemiste handelingen en de observatienotitie van de trainer, per spelersnaam | `localStorage`, sleutel `shiftlab.dossier.<naam>` | **uit** | de trainer, in het trainerpaneel |

Niets verlaat de browser. Er is geen server, geen export naar PDF, geen mail. De samenvatting van de vorige run staat op de machine waar gespeeld is; op een andere machine is hij er niet.

## De observatienotitie

De trainer kan tijdens de dienst een notitie schrijven (trainerpaneel, of het tweede scherm). Die notitie is van de trainer, staat los van de score, en wordt alleen bewaard als het dossier aan staat. Bedoeld voor wat een score niet ziet: twijfelde de speler lang voor een escalatie, las hij de overdrachtsmail, vroeg hij hulp.

## Voorwaarden om het dossier aan te zetten

Het dossier gaat alleen aan als dit geregeld is, en de trainer zet het aan, niet de speler:

1. **Doelbinding.** Het dossier dient een opleidingsdoel: de trainer kiest het volgende niveau, bespreekt de debrief, ziet voortgang over meerdere diensten. Het wordt niet gebruikt voor beoordeling van functioneren, beloning of selectie. Dat staat op schrift bij de werkgever.
2. **Bewaartermijn.** Een vaste termijn, bijvoorbeeld de duur van het opleidingstraject plus drie maanden. Daarna wist de trainer het dossier (knop in het trainerpaneel) of de browseropslag.
3. **Opt-in.** De speler weet dat het dossier aan staat en heeft daarmee ingestemd. Bij de start van een dienst met dossier aan staat dat op het startscherm.
4. **Ondernemingsraad.** Een dossier per medewerker is een voorziening gericht op controle van gedrag of prestaties (WOR art. 27 lid 1 onder l). Instemming van de OR of een afspraak dat het buiten die regeling valt (vrijwillig, opleidingsdoel, geen gevolgen) is vooraf geregeld.
5. **Inzage.** De speler kan het eigen dossier altijd zien en laten wissen.

Zonder een van deze vijf blijft het dossier uit. Het gaat dan niet "even aan om te testen".

## Wat de motor niet doet

- Geen rangen, geen ranglijst, geen vergelijking tussen spelers.
- Geen score die ergens heen gaat. De score is een gespreksopening voor de debrief.
- Geen opname van scherm of toetsaanslagen. Het journaal bevat handelingen (incident toegewezen, query gedraaid), geen tekst van vrije velden behalve wat de speler zelf in ticket, chat en overdracht zet; dat staat in de debrief en, met dossier aan, in het dossier.

## Voor de trainer

Bespreek de debrief met de speler erbij. De debrief is van de speler; de observatienotitie is van de trainer. Zet ze niet in een mail aan een leidinggevende. Wie voortgang wil rapporteren, rapporteert over de groep en over de dienst (welke stappen worden vaak gemist), niet over een persoon.
