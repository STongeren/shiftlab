# KQL-subset

De werkplek draait echte KQL op de tabellen uit de generator. De motor staat in `src/engine/kql` en doet drie dingen: tekst naar tokens (lexer.ts), tokens naar een boom (parser.ts), boom naar rijen (compile.ts voor expressies, engine.ts voor operators). Alles is bewust zo gebouwd dat een query zich gedraagt zoals in de Sentinel-editor, inclusief de foutmeldingen. Wat afwijkt staat in KQL-AFWIJKINGEN.md.

## Gebruik

```ts
import { runQuery } from './engine/kql'

const result = runQuery(text, { dataset, now, timeRange, maxRows })
```

- `now` is de simulatietijd in UTC-milliseconden. `now()` en `ago()` rekenen hiermee. Rijen met een `_IngestionTime` na `now` zijn onzichtbaar (zie TIJD.md).
- `timeRange` is de tijdkiezer van het portaal: alleen rijen met `TimeGenerated` in dat venster worden gelezen. Zonder tijdkiezer geldt het hele bereik van de dataset tot `now`.
- `maxRows` is standaard 30.000, net als in het portaal. Daarboven wordt het resultaat afgekapt met een waarschuwing in `warnings`.

Het resultaat:

| Veld                     | Inhoud                                                             |
| ------------------------ | ------------------------------------------------------------------ |
| `columns`                | naam en type per kolom, in de volgorde van de query                |
| `rows`                   | rijen als platte objecten; elke kolom aanwezig, strings nooit null |
| `truncated`, `totalRows` | afgekapt of niet, en hoeveel rijen er waren                        |
| `render`                 | de `render`-regel als die er was (`{ chart: 'piechart' }`)         |
| `stats`                  | milliseconden, gelezen rijen, gelezen tabellen                     |
| `warnings`               | tekstmeldingen zoals de afkapping                                  |

Fouten komen als `KqlError` met `kind` (syntax, semantic, runtime), `code` (SYN0002, SEM0100, SEM0025, ...), `line` en `column`. De tekst is die van Sentinel waar wij hem kennen; nooit een stack trace.

Waarden in `rows` zijn ruw: datetime en timespan zijn getallen in milliseconden. Formatteren doet de UI met het kolomtype (`formatDatetime`, `formatTimespan` in values.ts).

Voor tests zonder generator is er `memoryTables()` plus `execute()`.

## Wat werkt

Operators: `where` (ook `filter`), `project`, `project-away`, `project-keep`, `project-rename`, `project-reorder`, `extend`, `summarize ... by` met `bin()`, `sort by` en `order by` (standaard aflopend), `take` en `limit`, `top N by`, `distinct`, `count`, `join kind=innerunique|inner|leftouter|rightouter|fullouter|leftanti|rightanti|leftsemi|rightsemi on`, `union` (ook met `withsource=` en jokertekens zoals `Device*`), `let` (scalar en tabular), `serialize`, `mv-expand` (met `to typeof()` en `limit`), `parse` (simple, regex, relaxed), `search`, `getschema`, `render`, `print`, `datatable`, `range`, `_GetWatchlist('Alias')` als bron (ook in een `in ()`-subquery).

Aggregaties: `count`, `countif`, `dcount`, `dcountif`, `count_distinct`, `sum`, `sumif`, `avg`, `avgif`, `min`, `minif`, `max`, `maxif`, `arg_max`, `arg_min`, `make_set`, `make_set_if`, `make_list`, `make_list_if`, `make_list_with_nulls`, `make_bag`, `take_any`, `any`, `percentile`, `percentiles`, `stdev`, `variance`. Een uitdrukking over aggregaties mag ook: `Jitter = max(Gap) - min(Gap)`.

Vensterfuncties na `serialize`, `sort` of `top`: `row_number()`, `prev()`, `next()`, `row_cumsum()`.

Operatoren: `==`, `!=`, `=~`, `!~`, `<`, `>`, `<=`, `>=`, `+`, `-`, `*`, `/`, `%`, `and`, `or`, `not`, `contains`, `has`, `hasprefix`, `hassuffix`, `startswith`, `endswith` (elk ook met `!` en `_cs`), `has_any`, `has_all`, `in`, `!in`, `in~`, `!in~` (ook met een subquery), `between`, `!between`, `matches regex`.

Scalaire functies: zie `FUNCTIONS` in functions.ts. De gangbare: strings (`tolower`, `toupper`, `strlen`, `strcat`, `strcat_delim`, `split`, `substring`, `indexof`, `extract`, `extract_all`, `replace_string`, `replace_regex`, `trim`, `trim_start`, `trim_end`, `countof`, `reverse`, `url_decode`, `base64_decode_tostring`, `parse_url`), conversies (`tostring`, `toint`, `tolong`, `toreal`, `tobool`, `todatetime`, `totimespan`, `parse_json`, `todynamic`), keuzes (`iff`, `case`, `coalesce`, `isempty`, `isnotempty`, `isnull`, `isnotnull`), dynamic (`array_length`, `bag_keys`, `bag_has_key`, `pack`, `bag_pack`, `pack_array`, `pack_all`, `set_has_element`, `array_index_of`, `strcat_array`), netwerk (`ipv4_is_private`, `ipv4_is_in_range`, `ipv4_is_in_any_range`, `ipv4_is_match`, `parse_ipv4`, `format_ipv4`), tijd (`now`, `ago`, `bin`, `floor`, `startofday`, `startofhour`, `startofweek`, `startofmonth`, `endofday`, `hourofday`, `dayofweek`, `dayofmonth`, `getyear`, `getmonth`, `datetime_part`, `datetime_diff`, `datetime_add`, `datetime_utc_to_local`, `format_datetime`, `format_timespan`, `make_datetime`, `unixtime_seconds_todatetime`), rekenen (`round`, `abs`, `ceiling`, `sqrt`, `log`, `pow`, `max_of`, `min_of`), en `ingestion_time()`, `column_ifexists()`, `hash()`.

## Typen

Elke kolom heeft een statisch type uit het schema (DATAMODEL.md): `string`, `long`, `real`, `bool`, `datetime`, `timespan`, `dynamic`. De compiler controleert vergelijkingen op type voordat er een rij wordt gelezen, precies zoals Kusto:

- `SigninLogs | where ResultType == 0` geeft SEM0025, want ResultType is een string. `ResultType == "0"` werkt.
- `long / long` is gehele deling (7 / 2 = 3), deling door nul geeft null.
- `datetime - datetime` is een timespan, `datetime + timespan` een datetime.
- Een stringkolom is nooit null; een ontbrekende waarde leest als `""`. `isnull()` op een string is altijd false, gebruik `isempty()`.
- Een dynamic-kolom gaat mee als dynamic; `tostring()` of `tolong()` voor je erop sorteert of vergelijkt met een letterlijke waarde van een ander type.
- `SecurityAlert.Entities` en `ExtendedProperties` zijn JSON-tekst, zoals in Sentinel: eerst `todynamic()`, dan `mv-expand`.

## Semantiek die telt

- `has` zoekt hele termen (letters en cijfers), hoofdletterongevoelig: `UserPrincipalName has "admin"` vindt `Admin-Carla` wel en `adm-carla` niet. `contains` zoekt een deelreeks.
- `==` en `in` zijn hoofdlettergevoelig, `=~` en `in~` niet.
- `sort by X` is aflopend. Nulls staan vooraan bij `asc` en achteraan bij `desc`, tenzij `nulls first` of `nulls last`.
- `summarize` zonder `by` op nul rijen geeft een rij (`count_` 0); met `by` geeft het nul rijen.
- `join` zonder `kind` is `innerunique`: een linkerrij per sleutelwaarde. Nulls matchen nooit, lege strings wel. Rechterkolommen die al links bestaan krijgen het achtervoegsel 1 (`TimeGenerated1`).
- `mv-expand` op een lege array geeft nul rijen, op null een rij met null, op een property bag een rij per sleutel.
- `prev()` en `row_number()` zonder `serialize` of `sort` zijn een fout, met uitleg.
- `now()` is de simulatieklok. Een rij die pas over twee minuten binnenkomt, is er nu nog niet.

## Spiekbriefje per tabel

Vijftien queries die een L1 of L2 het vaakst typt staan in `scripts/kql-selfcheck.ts`. Draai ze met:

```
npm run kql
```

Het script genereert een dienst, draait alle vijftien en drukt de eerste rijen af. Dezelfde queries zijn de basis voor de KQL-spiekbrief in de kennisbank van de werkplek (MP3).

## Tests

`tests/kql.test.ts`: ruim honderd queries met uitgeschreven verwachte uitvoer, elk met als commentaar waarom een analist dit typt. Daarin de randgevallen die ertoe doen: lege tabel, null in een join-sleutel, bin op datetime, sort zonder richting, has tegenover contains met hoofdletters, let tabular in `in ()`, mv-expand op een lege array, puntnotatie op een ontbrekend veld, stringvergelijking op ResultType, percentile op intervallen voor beaconing. Plus drie prestatiegrenzen: `where` over 50.000 rijen onder 50 ms, `summarize by bin` onder 200 ms, `join` 10.000 x 10.000 onder 500 ms.
