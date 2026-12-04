# Eigendom en licentie

Vastgelegd op 3 december 2026, voor de eerste commit. Bronnen: de HvA-documenten van de opleiding AD Cyber Security zoals aanwezig op D:\Downloads-D. Citaten zijn letterlijk.

## Wat de HvA-documenten zeggen

**Aanvraag_afstudeeropdracht_ADCS_NL.docx, deel "Afstudeercontract Ad CS (optioneel)", artikel 9 "Intellectueel eigendom":**

> "Het auteursrecht van het rapport en het portfolio berust bij de Afstudeerder."

> "Alle resultaten voortvloeiend uit de afstudeeropdracht en alle (intellectuele eigendoms-) rechten daarop met uitzondering van het auteursrecht zoals genoemd in 9.1, zijn eigendom van het Bedrijf. Het staat de opleiding vrij deze resultaten te gebruiken voor beoordelings- en kwaliteitsdoeleinden."

Zelfde document, artikel 8.2:

> "Het afstudeerrapport wordt, voordat het naar de Onderwijsorganisatie gaat, ter goedkeuring voorgelegd aan het Bedrijf met betrekking tot vertrouwelijke informatie en intellectueel eigendom van het Bedrijf."

Inleiding boven het contract:

> "Het contractdeel hieronder is optioneel en in principe bedoeld voor bedrijven die niet over een eigen contract beschikken. [...] Je mag wel zelf een contract tekenen met je afstudeerbedrijf. Let op dat er geen boeteclausules in staan."

**Geheimhoudingsverklaring Afstuderen AD CS1.pdf, "Regeling vertrouwelijkheid afstuderen", paragraaf 1 Portfolio:**

> "Voordat de uitvoering van de afstudeeropdracht begint bespreekt de student met het bedrijf of er sprake zal zijn van vertrouwelijke informatie in het portfolio."

**Handleiding_Afstudeerfase_AdCS_v2.docx, paragraaf 5.3 "Gebruik van generatieve AI":**

> "Generatieve AI (GAI) is toegestaan bij de uitvoering van je afstudeerstage, onder strikte voorwaarden."

> "1. Werken met toestemming. Je deelt geen gevoelige of vertrouwelijke informatie met AI-systemen, zoals persoonsgegevens, bedrijfsinformatie of auteursrechtelijk beschermd materiaal. Je werkgever geeft toestemming."

> "2. Transparant gebruik. [...] Noem de tool, de versie en de prompts."

Over een publieke code-repository staat in geen van de documenten iets. Over het keuzeonderdeel (blok 7, de extra stage) geldt volgens de Handleiding paragraaf 2.2 een eigen handleiding in DLO; die is hier niet aanwezig. Beroepsproductcategorieën zijn in de aanwezige documenten niet benoemd.

## Wat dit betekent

1. Alles wat "voortvloeit uit de afstudeeropdracht" wordt bij ondertekening van het HvA-contract eigendom van het bedrijf. Een motor die voor de stage bestaat, vloeit niet voort uit de opdracht, maar dat staat nergens expliciet. De enige zekere weg is het zelf vast te leggen, wat het contract toestaat.
2. Dit geldt in elk geval voor blok 8 (afstuderen). Voor blok 7 (extra stage) is de regeling onbekend tot de handleiding van het keuzeonderdeel is gelezen. Ga uit van dezelfde regel.
3. Vertrouwelijkheid wordt per opdracht vooraf met het bedrijf besproken. Wat het bedrijf als vertrouwelijk aanmerkt (veldnamen, interne diensten) blijft buiten deze repository.
4. AI-gebruik tijdens de stage vereist toestemming van het bedrijf en wordt in het portfolio verantwoord met tool, versie en prompts. Hoe dat gebeurt, is een keuze van de student buiten deze repository.

## Licentieconstructie

- **Deze repository:** alle rechten voorbehouden (zie LICENSE). Lezen en bestuderen mag; kopiëren, verspreiden of commercieel gebruiken niet zonder schriftelijke toestemming van de auteur.
- **Voorbestaand werk:** de stand van deze repository op 31 januari 2027 wordt vastgelegd met de commit-hash in dit document (zie onder) en in de bijlage bij de stageovereenkomst.
- **Licentie aan het stagebedrijf:** in de bijlage bij de stageovereenkomst krijgt het stagebedrijf een eeuwigdurende, royaltyvrije, niet-exclusieve licentie om de motor te gebruiken, te wijzigen en intern te verspreiden, zowel de versie van 31 januari 2027 als alle wijzigingen aan de motor die in stagetijd worden gemaakt.
- **Wijzigingen in stagetijd:** wijzigingen aan de motor die in stagetijd worden gemaakt, vloeien terug naar deze publieke repository, tenzij ze vertrouwelijke informatie van het bedrijf bevatten. Diensten, data en veldnamen die het bedrijf aanlevert zijn en blijven van het bedrijf en komen niet in deze repository.
- **Eigen contract:** de HvA staat een eigen contract met het bedrijf toe. De bijlage wordt daarin opgenomen, of als aanvulling op het HvA-contract getekend. Te checken bij de HvA-begeleider voor de aanvraag van 15 januari 2027.

## Commit-hash voorbestaand werk

v0.1 is de eerste complete versie van de motor (ontwikkelmijlpaal, 4 december
2026). De **definitieve stand voor de bijlage bij de stageovereenkomst** is die
van 31 januari 2027; als de motor tot dan doorontwikkelt, wordt die stand apart
getagd en hieronder toegevoegd. Beide tags leggen voorbestaand werk vast.

| Datum | Tag | Commit |
|---|---|---|
| 2026-12-04 | v0.1 | 1a2b72d16c5e715f39c9685203769d048d04522f |
| 2027-01-31 | (volgt) | (wordt getagd bij de aanvraag) |
