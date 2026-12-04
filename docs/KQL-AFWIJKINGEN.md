# KQL: waar de motor afwijkt van Kusto

Alles hieronder is bewust of bekend. Een speler die iets uit deze lijst tegenkomt, leert niets verkeerds dat in een echt SOC pijn doet; dat is de maatstaf. Punten met "niet geverifieerd" zijn gedrag waarvan ik de exacte Kusto-uitkomst niet uit een primaire bron heb kunnen bevestigen.

## Bewust anders

| Onderwerp | Kusto | Hier | Waarom |
| --- | --- | --- | --- |
| Resultaatlimiet | 30.000 rijen; het portaal toont een gele balk met een tekst die per versie verschilt | 30.000 rijen; waarschuwing "Results truncated: the query returned N rows, showing the first 30,000. Add a where, summarize or take to narrow it." | De exacte portaaltekst is niet vastgelegd; de strekking en het getal kloppen. |
| `dcount` | benadering (HyperLogLog), afwijking tot enkele procenten | exact | Een exacte telling is nooit fout voor een speler; de benadering nabootsen zou nep-ruis zijn. |
| `percentile` | benadering (T-Digest) | nearest-rank op de gesorteerde waarden | Voor de kleine groepen in een dienst geeft nearest-rank hetzelfde als Kusto op kleine invoer. |
| `hash`, `hash_sha256` | echte hashes | FNV-achtige vervanger | Alleen bedoeld voor groeperen en maskeren in een query; nooit als bewijs. |
| Operators buiten de subset | `mv-apply`, `make-series`, `top-nested`, `top-hitters`, `invoke`, `evaluate`, `externaldata`, `as`, `lookup`, `facet`, `fork`, `partition`, `reduce`, `scan`, `sample` | semantische fout met het alternatief in de subset | Buiten wat een L1 of L2 in een dienst nodig heeft. `make-series` komt terug zodra een dienst een grafiek over tijd nodig heeft. |
| `render` | tekent een grafiek | wordt onthouden in `result.render`, de werkplek tekent | De motor is hoofdloos. |
| Reguliere expressies | RE2 | JavaScript RegExp, zonder vlaggen | Voor patronen die analisten typen gelijk; lookbehind werkt hier wel en in RE2 niet, dus een query die hier werkt kan daar falen. |
| `search` | doorzoekt alle kolommen met de termindex | deelreeks in string- en dynamic-kolommen, hoofdletterongevoelig | Zelfde treffers in de praktijk, langzamer op grote tabellen. |
| Kolomnamen bij `project` zonder naam | `Column1`, `Column2` per operator | idem | Geverifieerd gedrag, geen afwijking; genoemd omdat `print` `print_0` geeft. |
| `union withsource` | nieuwe kolom vooraan | idem, maar elke rij wordt gekopieerd | Een union over zes tabellen met 200.000 rijen kost ruim een seconde. Zet `where TimeGenerated > ago(...)` in de delen, niet erachter. |

## Nog niet geverifieerd

- `has` met een zoekterm korter dan drie tekens. Kusto's termindex kent termen van minimaal drie tekens; wat `has "ab"` precies doet is niet uit de documentatie te halen. Hier matcht het hele termen van elke lengte.
- String-operatoren (`has`, `contains`, `startswith`) op een niet-stringkolom, zoals `EventID contains "46"`. Hier wordt de waarde via `tostring()` vergeleken. Kusto doet mogelijk hetzelfde, mogelijk een fout.
- `iff()` met takken van verschillend type. Hier: long en real mengen tot real, elke andere mix is een fout. Kusto staat waarschijnlijk minder toe.
- Foutcodes buiten SYN0002, SEM0100 en SEM0025. De tekst van die drie volgt Sentinel; andere fouten dragen de code SEM0001 met een eigen tekst.
- Naamgeving van `arg_max(X, A, B)`: hier `X`, `A`, `B`. Kusto doet dat ook, maar bij uitdrukkingen in plaats van kolommen is de naam hier `arg_max_1` en in Kusto iets anders.
- `make_set_if` heet hier `set_X`, net als `make_set`. Kusto kan `set_X` of iets met `if` geven.
- `ModifiedBy` in SecurityIncident wanneer een alert aan een bestaand incident wordt toegevoegd: hier "Incident creation". De echte waarde is niet bevestigd.
- `$id`-nummering in `Entities`: hier vanaf "3" per entiteit. Sentinel nummert vanaf een hoger getal en springt soms.

## Niet gebouwd, met opzet

- Geen `AADNonInteractiveUserSignInLogs`, `Watchlist`-functie `_GetWatchlist()` en geen `materialize()`. Watchlists komen in MP3 als tabellen (`Watchlist` met `SearchKey` en `WatchlistItem`), dan ook `_GetWatchlist('Admins')` als suikerlaag.
- Geen geo-functies, geen `series_*`, geen `ipv6_*`.
- Geen query-optimalisatie: een `where` na een `join` wordt niet naar voren getrokken. Op een dienst van 400.000 rijen merkt een speler er niets van; op de volledige historie wel (een seconde in plaats van een tiende).
