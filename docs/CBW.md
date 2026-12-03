# Cyberbeveiligingswet en AVG: feiten met bron

Gecontroleerd op 3 december 2026. Alles hieronder komt uit de wettekst in het Staatsblad en de Staatscourant, de NIS2-richtlijn op EUR-Lex, de AVG, of de sites van NCSC, RDI en AP. Zekerheid: **P** = primaire bron, **S** = alleen secundaire bron. Niets uit dit document gaat de kennisbank van de simulatie in zonder de bron erbij.

## 1. Inwerkingtreding (P)

15 augustus 2026. Cbw is Stb. 2026, 187; het Cyberbeveiligingsbesluit (Cbb) is Stb. 2026, 189, en art. 35 Cbb bepaalt de datum.

- https://zoek.officielebekendmakingen.nl/stb-2026-187.html
- https://zoek.officielebekendmakingen.nl/stb-2026-189.html
- https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht

## 2. Termijnen (P)

| Stap | Cbw | NIS2 | Termijn |
|---|---|---|---|
| Vroegtijdige waarschuwing | art. 26 lid 1 | art. 23 lid 4 sub a | onverwijld, uiterlijk 24 uur na kennisneming |
| Melding (update plus initiële beoordeling) | art. 27 lid 1 | art. 23 lid 4 sub b | onverwijld, uiterlijk 72 uur na kennisneming |
| Tussentijds verslag | art. 28 | art. 23 lid 4 sub c | op verzoek |
| Eindverslag | art. 29 lid 1 | art. 23 lid 4 sub d | een maand na de 72-uursmelding |
| Bij lopend incident | art. 29 lid 2 | art. 23 lid 4 sub e | voortgangsverslag, eindverslag een maand na afhandeling |

Vertrouwensdiensten: 24 uur voor de melding (Cbw art. 27 lid 2). De meldplicht zelf: Cbw art. 25 lid 1.

- NIS2: https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32022L2555

## 3. Inhoud van de meldingen (P)

**Vroegtijdige waarschuwing, Cbw art. 26 lid 2, letterlijk.** De entiteit:

> "a. geeft [...] aan of het significante incident vermoedelijk door een onrechtmatige of kwaadwillige handeling is veroorzaakt; b. geeft [...] aan of het significante incident grensoverschrijdende gevolgen kan hebben; en c. verstrekt [...] de contactgegevens van de functionaris die verantwoordelijk is voor de melding."

Aanvulling Cbb art. 24, alle "zo mogelijk": a. vermoedelijk tijdstip van aanvang; b. aard en merkbare gevolgen; c. prognose van de hersteltijd; d. genomen of voorgenomen maatregelen.

Dus: drie verplichte velden (vermoeden van onrechtmatig of kwaadwillig handelen; mogelijk grensoverschrijdend effect; contactgegevens) en vier optionele velden. "Vermoedelijke oorzaak" als verplicht veld is fout.

**Melding na 72 uur, Cbw art. 27 lid 1, letterlijk:**

> "a. indien van toepassing, een update van de informatie, bedoeld in artikel 26; b. indien van toepassing, een initiële beoordeling van het significante incident, met inbegrip van de ernst en de gevolgen ervan; c. indien van toepassing en beschikbaar, de indicatoren voor aantasting; en d. alle beschikbare informatie die het CSIRT en de bevoegde autoriteit in staat stelt om eventuele grensoverschrijdende gevolgen van het incident te bepalen."

## 4. Startmoment (P)

Cbw art. 26 lid 1: "onverwijld of, indien dat niet mogelijk is, binnen 24 uur nadat zij kennis heeft gekregen van het significante incident". Art. 27 lid 1 idem met 72 uur. NIS2 zegt "onverwijld en in elk geval binnen". Het woord "bewust worden" komt in geen van beide teksten voor. Het NCSC-formulier spreekt informeel van waarneming of constatering (S).

Voor de simulatie: de klok loopt vanaf kennisneming. Als de speler een incident later markeert dan het moment waarop de organisatie er redelijkerwijs kennis van had (bijvoorbeeld de melding van een collega), zegt de debrief dat.

## 5. Toezichthouder voor telecom (P)

- Bevoegde autoriteit: Minister van Economische Zaken voor onder meer "digitale infrastructuur" (Cbw art. 15 lid 1). Bijlage 1 Cbw noemt daaronder aanbieders van openbare elektronische communicatienetwerken en -diensten.
- Toezichthoudende ambtenaren: inspecteurs van de Rijksinspectie Digitale Infrastructuur (RDI), Besluit aanwijzing toezichthouders Cyberbeveiligingswet EZK, Stcrt. 2026, 25628. https://zoek.officielebekendmakingen.nl/stcrt-2026-25628.html
- Sectorregeling met drempels voor telecom: Regeling cyberbeveiliging EZK, Stcrt. 2026, 25627, art. 2 en 8. https://zoek.officielebekendmakingen.nl/stcrt-2026-25627.html
- RDI zelf: https://www.rdi.nl/onderwerpen/digitale-weerbaarheid/cyberbeveiligingswet/sectoren-onder-toezicht

## 6. Waar melden (P voor de wet, S voor het portaal)

Wet: aan "haar CSIRT en haar bevoegde autoriteit" (Cbw art. 26, 27, 29). CSIRT is de Minister van JenV (Cbb art. 2 lid 1), in de praktijk het NCSC. Cbb art. 25: de melding gaat via een door de minister ingericht meldpunt.

Praktijk (S): één melding via MijnNCSC of het NCSC-webformulier; het NCSC deelt significante meldingen met het sectorale CSIRT en de toezichthouder. Vrijwillige meldingen gaan niet naar de toezichthouder.

- https://www.ncsc.nl/cyberincidenten-melden-bij-het-ncsc
- https://www.rdi.nl/onderwerpen/digitale-weerbaarheid/cyberbeveiligingswet/meldplicht

## 7. AVG-datalekmelding (P)

AVG art. 33 lid 1: melden "zonder onredelijke vertraging en, indien mogelijk, uiterlijk 72 uur nadat hij er kennis van heeft genomen" aan de Autoriteit Persoonsgegevens, tenzij waarschijnlijk geen risico. Bij overschrijding een motivering. Inhoud: art. 33 lid 3. De AP neemt meldingen alleen via het Meldformulier datalekken.

De Cbw vervangt de AVG-melding niet. Twee aparte meldingen. Cbw art. 58 regelt alleen samenwerking tussen bevoegde autoriteit en AP en sluit een dubbele boete voor dezelfde gedraging uit.

- https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32016R0679
- https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-een-datalek

## 8. Significant incident (P)

Cbw art. 25 lid 2: een incident is significant als het "a. een ernstige operationele verstoring van de diensten of financiële verliezen voor de betrokken entiteit veroorzaakt of kan veroorzaken; of b. andere entiteiten heeft getroffen of kan treffen door aanzienlijke materiële of immateriële schade te veroorzaken." Nadere criteria: Cbw art. 25 lid 3 en 4, Cbb art. 23. Voor telecom: Regeling cyberbeveiliging EZK art. 7 en 8, onder meer een onderbreking van 50.000 of meer gebruikers gedurende 4 uur of langer, of onbereikbaarheid van het alarmnummer.

Voor de simulatie is dit de kern van de twijfel in de debrief: een inbraak op één jump host of een SIM-swapgolf bij tientallen klanten haalt die telecomdrempels niet vanzelf, maar kan wel onder sub b vallen. De expert twijfelt hier terecht.

## 9. Rechtspraak (P)

ECLI:NL:RBNNE:2024:4600, Rechtbank Noord-Nederland, 25 november 2024. Verdachte logde onrechtmatig in bij een T-Mobile-dealer en in klantaccounts, voerde simswaps uit om nummers over te nemen, stal cryptovaluta en verstuurde phishing-sms'en. Straf: 42 maanden gevangenisstraf, plus tenuitvoerlegging van 24 maanden voorwaardelijk uit een eerdere zaak. https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBNNE:2024:4600

## Niet gevonden

Een geconsolideerde wettekst op wetten.overheid.nl. Alle citaten komen uit het Staatsblad en de Staatscourant.
