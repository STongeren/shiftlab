import { describe, expect, it } from 'vitest'
import { Dataset, HOUR } from '../src/engine/generator'
import {
  KqlError,
  execute,
  formatDatetime,
  formatTimespan,
  memoryTables,
  runQuery,
  tokenize,
  type Column,
  type KRow,
  type QueryResult,
} from '../src/engine/kql'

// Every test states why an analyst would type the query. Expected values are
// written out by hand from the fixture below, not copied from the engine.

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 8, 10, 0, 0) // 2026-12-08T10:00:00Z
const NOW = T0 + 60 * MIN // 11:00Z, the simulation clock

const col = (name: string, type: Column['type']): Column => ({ name, type })
const base = [col('TimeGenerated', 'datetime'), col('_IngestionTime', 'datetime')]

function signin(
  min: number,
  upn: string,
  result: string,
  ip: string,
  app: string,
  loc: KRow,
): KRow {
  return {
    TimeGenerated: T0 + min * MIN,
    _IngestionTime: T0 + min * MIN + 90_000,
    UserPrincipalName: upn,
    ResultType: result,
    IPAddress: ip,
    AppDisplayName: app,
    LocationDetails: loc,
  }
}
function event(
  min: number,
  computer: string,
  id: number,
  account: string,
  logonType: number | null,
  cmd: string,
): KRow {
  return {
    TimeGenerated: T0 + min * MIN,
    _IngestionTime: T0 + min * MIN + 30_000,
    Computer: computer,
    EventID: id,
    Account: account,
    LogonType: logonType,
    CommandLine: cmd,
  }
}

const FIXTURE = {
  Signin: {
    columns: [
      ...base,
      col('UserPrincipalName', 'string'),
      col('ResultType', 'string'),
      col('IPAddress', 'string'),
      col('AppDisplayName', 'string'),
      col('LocationDetails', 'dynamic'),
    ],
    rows: [
      signin(0, 'anna@nk.example', '0', '10.0.0.5', 'Office 365 Exchange Online', {
        countryOrRegion: 'NL',
        city: 'Utrecht',
      }),
      signin(5, 'anna@nk.example', '50126', '203.0.113.9', 'OfficeHome', { countryOrRegion: 'NG' }),
      signin(6, 'anna@nk.example', '50126', '203.0.113.9', 'OfficeHome', { countryOrRegion: 'NG' }),
      signin(7, 'anna@nk.example', '0', '203.0.113.9', 'OfficeHome', { countryOrRegion: 'NG' }),
      signin(10, 'bob@nk.example', '0', '10.0.0.6', 'Microsoft Teams', { countryOrRegion: 'NL' }),
      signin(20, 'Admin-Carla@nk.example', '53003', '10.0.0.7', 'Azure Portal', {
        countryOrRegion: 'NL',
      }),
      signin(30, 'dave@nk.example', '0', '10.0.0.8', 'OfficeHome', {}),
    ],
  },
  Events: {
    columns: [
      ...base,
      col('Computer', 'string'),
      col('EventID', 'long'),
      col('Account', 'string'),
      col('LogonType', 'long'),
      col('CommandLine', 'string'),
    ],
    rows: [
      event(1, 'ws-01.nk.example', 4624, 'NK\\anna', 2, ''),
      event(
        2,
        'ws-01.nk.example',
        4688,
        'NK\\anna',
        null,
        'powershell.exe -NoProfile -enc SQBFAFgA',
      ),
      event(3, 'srv-01.nk.example', 4625, 'NK\\svc_legacy', 3, ''),
      event(4, 'srv-01.nk.example', 4625, 'NK\\svc_legacy', 3, ''),
      event(8, 'srv-01.nk.example', 4624, 'NK\\svc_legacy', 3, ''),
      event(9, 'dc-01.nk.example', 4672, 'NK\\adm-carla', null, ''),
    ],
  },
  Users: {
    columns: [col('UserPrincipalName', 'string'), col('Department', 'string'), col('Vip', 'bool')],
    rows: [
      { UserPrincipalName: 'anna@nk.example', Department: 'Sales', Vip: false },
      { UserPrincipalName: 'anna@nk.example', Department: 'Sales NL', Vip: false },
      { UserPrincipalName: 'bob@nk.example', Department: 'Ops', Vip: true },
      { UserPrincipalName: 'erik@nk.example', Department: 'Legal', Vip: false },
    ],
  },
  Net: {
    columns: [
      ...base,
      col('SourceIP', 'string'),
      col('DestinationIP', 'string'),
      col('SentBytes', 'long'),
    ],
    rows: [
      // 10.0.0.5 talks to 203.0.113.50 every 60 seconds, give or take one.
      ...[0, 60, 120, 181, 240, 300].map((s) => ({
        TimeGenerated: T0 + s * 1000,
        _IngestionTime: T0 + s * 1000,
        SourceIP: '10.0.0.5',
        DestinationIP: '203.0.113.50',
        SentBytes: 512,
      })),
      {
        TimeGenerated: T0 + 7 * 1000,
        _IngestionTime: T0,
        SourceIP: '10.0.0.6',
        DestinationIP: '198.51.100.1',
        SentBytes: 20_000,
      },
      {
        TimeGenerated: T0 + 900 * 1000,
        _IngestionTime: T0,
        SourceIP: '10.0.0.6',
        DestinationIP: '198.51.100.1',
        SentBytes: 1_000,
      },
    ],
  },
  Alerts: {
    columns: [
      ...base,
      col('AlertName', 'string'),
      col('Entities', 'string'),
      col('Tags', 'dynamic'),
    ],
    rows: [
      {
        TimeGenerated: T0,
        _IngestionTime: T0,
        AlertName: 'Brute force',
        Entities:
          '[{"$id":"3","Type":"account","Name":"anna"},{"$id":"4","Type":"ip","Address":"203.0.113.9"}]',
        Tags: ['a', 'b'],
      },
      { TimeGenerated: T0 + MIN, _IngestionTime: T0, AlertName: 'Empty', Entities: '[]', Tags: [] },
      {
        TimeGenerated: T0 + 2 * MIN,
        _IngestionTime: T0,
        AlertName: 'None',
        Entities: '',
        Tags: null,
      },
    ],
  },
  Empty: { columns: [...base, col('Computer', 'string'), col('EventID', 'long')], rows: [] },
}

const tables = memoryTables(FIXTURE)

function run(query: string, maxRows?: number): QueryResult {
  return execute(query, { now: NOW, tables, maxRows })
}
function rows(query: string): KRow[] {
  return run(query).rows
}
function one<T = unknown>(query: string): T {
  const r = run(query)
  return r.rows[0][r.columns[0].name] as T
}
function fails(query: string): KqlError {
  try {
    run(query)
  } catch (e) {
    if (e instanceof KqlError) return e
    throw e
  }
  throw new Error(`expected ${query} to fail`)
}
const names = (r: QueryResult) => r.columns.map((c) => c.name)

describe('lexer and parser', () => {
  it('reads comments, newlines and bracketed names like the editor', () => {
    // Analysts paste multi-line queries with comments from a playbook.
    const r = run(`// failed sign-ins
Signin
| where ResultType != "0" // not success
| project ['UserPrincipalName'], ResultType`)
    expect(r.rows.length).toBe(3)
    expect(names(r)).toEqual(['UserPrincipalName', 'ResultType'])
  })

  it('verbatim strings keep backslashes, normal strings unescape them', () => {
    // Windows paths and account names are full of backslashes.
    expect(one(`print @"NK\\anna"`)).toBe('NK\\anna')
    expect(one(`print "NK\\\\anna"`)).toBe('NK\\anna')
    expect(rows(`Events | where Account == @"NK\\anna" | count`)[0].Count).toBe(2)
  })

  it('timespan literals glued to numbers', () => {
    const toks = tokenize('ago(1h) 30m 5d 100ms 2.5h')
    expect(toks.filter((t) => t.kind === 'timespan').map((t) => t.value)).toEqual([
      HOUR,
      30 * MIN,
      5 * 24 * HOUR,
      100,
      2.5 * HOUR,
    ])
  })

  it('syntax error names the token and position like Sentinel', () => {
    // The classic single '=' mistake.
    const e = fails('Signin | where ResultType = "0"')
    expect(e.kind).toBe('syntax')
    expect(e.code).toBe('SYN0002')
    expect(e.message).toContain("Query could not be parsed at '=' on line [1,27]")
    expect(e.line).toBe(1)
    expect(e.column).toBe(27)
  })

  it('missing comma inside bin() is a syntax error at the right place', () => {
    const e = fails('Events | summarize count() by bin(TimeGenerated 1h)')
    expect(e.code).toBe('SYN0002')
    expect(e.column).toBe(49)
  })

  it('unsupported operators explain the alternative', () => {
    const e = fails('Events | mv-apply x on (where true)')
    expect(e.message).toContain('mv-expand')
    expect(fails('Events | make-series n = count() on TimeGenerated step 1h').message).toContain(
      'summarize',
    )
  })

  it('order and limit are accepted as aliases', () => {
    // Both spellings exist in Sentinel, people use them interchangeably.
    expect(rows('Events | order by EventID | limit 1')[0].EventID).toBe(4688)
  })
})

describe('where and comparison operators', () => {
  it('string column compared with a number is SEM0025, exactly as in Sentinel', () => {
    // The most common beginner error: SigninLogs.ResultType is a string.
    const e = fails('Signin | where ResultType == 0')
    expect(e.kind).toBe('semantic')
    expect(e.code).toBe('SEM0025')
    expect(e.message).toBe(
      "Relop semantic error: SEM0025: One of the values provided to the '==' operator does not match the expected type 'string'",
    )
    expect(fails('Signin | where ResultType != 0').code).toBe('SEM0025')
  })

  it('the same comparison with a string literal works', () => {
    expect(rows('Signin | where ResultType == "0" | count')[0].Count).toBe(4)
    expect(rows('Signin | where ResultType != "0" | count')[0].Count).toBe(3)
  })

  it('unknown column is SEM0100 with the operator name', () => {
    // A typo in a column name.
    const e = fails('Signin | where ResultTyp == "0"')
    expect(e.code).toBe('SEM0100')
    expect(e.message).toBe(
      "'where' operator: Failed to resolve scalar expression named 'ResultTyp'",
    )
    expect(fails('Signin | project Upn = UserPrincipalNam').message).toContain("'project' operator")
  })

  it('has matches whole terms, contains matches substrings, both case-insensitive', () => {
    // "Admin" inside Admin-Carla: has finds the term admin, contains too; but has "adm" does not.
    expect(rows('Signin | where UserPrincipalName has "admin" | count')[0].Count).toBe(1)
    expect(rows('Signin | where UserPrincipalName has "adm" | count')[0].Count).toBe(0)
    expect(rows('Signin | where UserPrincipalName contains "adm" | count')[0].Count).toBe(1)
    expect(rows('Signin | where UserPrincipalName contains "ADMIN" | count')[0].Count).toBe(1)
    expect(rows('Signin | where UserPrincipalName has_cs "admin" | count')[0].Count).toBe(0)
    expect(rows('Signin | where UserPrincipalName contains_cs "Admin" | count')[0].Count).toBe(1)
  })

  it('startswith, endswith and their negations', () => {
    expect(rows('Signin | where IPAddress startswith "10." | count')[0].Count).toBe(4)
    expect(rows('Signin | where IPAddress !startswith "10." | count')[0].Count).toBe(3)
    expect(rows('Events | where Computer endswith ".nk.example" | count')[0].Count).toBe(6)
    expect(rows('Events | where Computer !endswith "example" | count')[0].Count).toBe(0)
  })

  it('in, in~ and !in on strings', () => {
    // Known error codes; in~ when the case of the data is unsure.
    expect(rows('Signin | where ResultType in ("50126", "53003") | count')[0].Count).toBe(3)
    expect(rows('Signin | where ResultType !in ("50126", "53003") | count')[0].Count).toBe(4)
    expect(
      rows('Signin | where UserPrincipalName in~ ("admin-carla@nk.example") | count')[0].Count,
    ).toBe(1)
    expect(
      rows('Signin | where UserPrincipalName in ("admin-carla@nk.example") | count')[0].Count,
    ).toBe(0)
  })

  it('in with a number list on a string column is SEM0025', () => {
    expect(fails('Signin | where ResultType in (50126, 53003)').code).toBe('SEM0025')
  })

  it('between on datetime, both inclusive', () => {
    expect(
      rows(
        `Signin | where TimeGenerated between (datetime(2026-12-08T10:05:00Z) .. datetime(2026-12-08T10:07:00Z)) | count`,
      )[0].Count,
    ).toBe(3)
    // start .. duration form
    expect(
      rows(`Signin | where TimeGenerated between (datetime(2026-12-08T10:05:00Z) .. 2m) | count`)[0]
        .Count,
    ).toBe(3)
  })

  it('matches regex on the command line', () => {
    // Encoded PowerShell: -enc or -EncodedCommand followed by base64.
    expect(
      rows(
        `Events | where CommandLine matches regex @"-[eE]nc(odedCommand)?\\s+[A-Za-z0-9+/=]{6,}" | count`,
      )[0].Count,
    ).toBe(1)
  })

  it('takes RE2 inline flags, as KQL does', () => {
    // (?i) at the start makes the match case-insensitive; JavaScript has no inline flags.
    expect(rows(`Events | where CommandLine matches regex "(?i)-ENC" | count`)[0].Count).toBe(
      rows(`Events | where CommandLine matches regex "-[eE][nN][cC]" | count`)[0].Count,
    )
    expect(rows(`print x = extract("(?i)(POWERSHELL)", 1, "c:\\\\powershell.exe")`)[0].x).toBe(
      'powershell',
    )
  })

  it('null in a numeric column compares as unknown, so the row is dropped by both tests', () => {
    // LogonType is null on 4688 and 4672; neither "== 3" nor "!= 3" keeps them.
    expect(rows('Events | where LogonType == 3 | count')[0].Count).toBe(3)
    expect(rows('Events | where LogonType != 3 | count')[0].Count).toBe(1)
    expect(rows('Events | where isnull(LogonType) | count')[0].Count).toBe(2)
  })

  it('and/or with three-valued logic', () => {
    expect(rows('Events | where EventID == 4625 or LogonType == 2 | count')[0].Count).toBe(3)
    expect(rows('Events | where EventID == 4624 and LogonType == 3 | count')[0].Count).toBe(1)
    expect(rows('Events | where not(EventID == 4624) | count')[0].Count).toBe(4)
  })

  it('long and real compare and divide like Kusto', () => {
    // 7/2 is 3 for longs, 3.5 when one side is real; division by zero gives null for longs.
    const r = run('print a = 7 / 2, b = 7.0 / 2, c = 7 / 0, d = 7 % 3, e = toreal(1) / 0')
    expect(r.rows[0]).toMatchObject({ a: 3, b: 3.5, c: null, d: 1, e: Infinity })
    expect(r.columns.map((c) => c.type)).toEqual(['long', 'real', 'long', 'long', 'real'])
  })

  it('filter is an alias of where', () => {
    expect(rows('Events | filter EventID == 4625 | count')[0].Count).toBe(2)
  })
})

describe('project and extend', () => {
  it('project renames and computes; unnamed expressions become Column1', () => {
    const r = run(
      'Signin | project User = UserPrincipalName, ResultType, tolower(AppDisplayName) | take 1',
    )
    expect(names(r)).toEqual(['User', 'ResultType', 'Column1'])
    expect(r.rows[0].Column1).toBe('office 365 exchange online')
  })

  it('extend keeps all columns and adds the new one at the end', () => {
    const r = run('Events | extend IsFailure = EventID == 4625 | take 1')
    expect(names(r).slice(-1)).toEqual(['IsFailure'])
    expect(r.columns.length).toBe(FIXTURE.Events.columns.length + 1)
    expect(r.rows[0].IsFailure).toBe(false)
  })

  it('extend over an existing column replaces it', () => {
    const r = run('Events | extend Computer = toupper(Computer) | project Computer | take 1')
    expect(r.rows[0].Computer).toBe('WS-01.NK.EXAMPLE')
    expect(r.columns.filter((c) => c.name === 'Computer').length).toBe(1)
  })

  it('project-away with a wildcard, project-keep, project-rename, project-reorder', () => {
    expect(names(run('Events | project-away *Time*, CommandLine'))).toEqual([
      'Computer',
      'EventID',
      'Account',
      'LogonType',
    ])
    expect(names(run('Events | project-keep EventID, Computer'))).toEqual(['Computer', 'EventID'])
    expect(names(run('Events | project-rename Host = Computer | project Host'))).toEqual(['Host'])
    expect(names(run('Events | project-reorder EventID, Account')).slice(0, 3)).toEqual([
      'EventID',
      'Account',
      'TimeGenerated',
    ])
  })

  it('dot notation on a dynamic column; missing fields read as null', () => {
    // LocationDetails.countryOrRegion is the usual way to get the country.
    const r = run(
      'Signin | project Country = tostring(LocationDetails.countryOrRegion), City = LocationDetails.city | where isempty(City)',
    )
    expect(r.rows.length).toBe(6)
    expect(r.rows.map((x) => x.Country)).toEqual(['NG', 'NG', 'NG', 'NL', 'NL', ''])
    expect(r.rows[5].City).toBeNull()
  })

  it('dot notation on a string column is refused with a hint', () => {
    // Entities is a string in Sentinel; you must parse it first.
    const e = fails('Alerts | project Entities.Type')
    expect(e.code).toBe('SEM0001')
    expect(e.message).toContain('parse_json')
  })

  it('bracket indexing on dynamic with a $-key', () => {
    expect(
      rows(
        `Alerts | extend E = todynamic(Entities) | project Id = tostring(E[0]["$id"]) | take 1`,
      )[0].Id,
    ).toBe('3')
  })

  it('print, datatable and range work as sources', () => {
    expect(one('print 1 + 1')).toBe(2)
    const r = run('datatable(Name:string, N:long) ["a", 1, "b", 2] | where N > 1')
    expect(r.rows).toEqual([{ Name: 'b', N: 2 }])
    expect(rows('range i from 1 to 5 step 2').map((x) => x.i)).toEqual([1, 3, 5])
  })
})

describe('summarize', () => {
  it('count() by column, default name count_', () => {
    // Failed sign-ins per user.
    const r = run('Signin | where ResultType != "0" | summarize count() by UserPrincipalName')
    expect(names(r)).toEqual(['UserPrincipalName', 'count_'])
    expect(r.rows).toEqual([
      { UserPrincipalName: 'anna@nk.example', count_: 2 },
      { UserPrincipalName: 'Admin-Carla@nk.example', count_: 1 },
    ])
  })

  it('bin on datetime keeps the column name and floors to the bin', () => {
    // Events per 5 minutes, the basic timeline.
    const r = run(
      'Signin | summarize n = count() by bin(TimeGenerated, 5m) | sort by TimeGenerated asc',
    )
    expect(names(r)).toEqual(['TimeGenerated', 'n'])
    expect(r.columns[0].type).toBe('datetime')
    expect(r.rows.map((x) => [formatDatetime(x.TimeGenerated as number), x.n])).toEqual([
      ['2026-12-08T10:00:00.0000000Z', 1],
      ['2026-12-08T10:05:00.0000000Z', 3],
      ['2026-12-08T10:10:00.0000000Z', 1],
      ['2026-12-08T10:20:00.0000000Z', 1],
      ['2026-12-08T10:30:00.0000000Z', 1],
    ])
  })

  it('dcount and make_set: distinct IPs per user, set in first-seen order without duplicates', () => {
    const r = run(
      'Signin | summarize Ips = dcount(IPAddress), Set = make_set(IPAddress), List = make_list(ResultType) by UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
    )
    expect(r.rows[0].Ips).toBe(2)
    expect(r.rows[0].Set).toEqual(['10.0.0.5', '203.0.113.9'])
    expect(r.rows[0].List).toEqual(['0', '50126', '50126', '0'])
    expect(names(r)).toEqual(['UserPrincipalName', 'Ips', 'Set', 'List'])
  })

  it('default names of make_set, dcount, min, max, avg, sum', () => {
    const r = run(
      'Net | summarize make_set(DestinationIP), dcount(DestinationIP), min(TimeGenerated), max(TimeGenerated), avg(SentBytes), sum(SentBytes)',
    )
    expect(names(r)).toEqual([
      'set_DestinationIP',
      'dcount_DestinationIP',
      'min_TimeGenerated',
      'max_TimeGenerated',
      'avg_SentBytes',
      'sum_SentBytes',
    ])
    expect(r.rows[0].sum_SentBytes).toBe(6 * 512 + 21_000)
    expect(r.columns[2].type).toBe('datetime')
  })

  it('arg_max(TimeGenerated, *) returns the latest row per key with all columns', () => {
    // The standard way to read the current state of SecurityIncident.
    const r = run(
      'Signin | summarize arg_max(TimeGenerated, *) by UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
    )
    expect(r.rows[0].ResultType).toBe('0')
    expect(r.rows[0].IPAddress).toBe('203.0.113.9')
    expect(names(r)[0]).toBe('UserPrincipalName')
    expect(names(r)).toContain('AppDisplayName')
  })

  it('arg_max takes the row read last on a tie, like the incident queue', () => {
    // assign and close with the clock paused: two rows in the same millisecond
    const r = run(
      'datatable(N:long, T:long, Status:string) [1, 5, "Active", 1, 5, "Closed", 2, 4, "New"] | summarize arg_max(T, Status) by N | sort by N asc',
    )
    expect(r.rows.map((x) => x.Status)).toEqual(['Closed', 'New'])
  })

  it('arg_min with named columns', () => {
    const r = run(
      'Signin | summarize arg_min(TimeGenerated, IPAddress) by UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
    )
    expect(names(r)).toEqual(['UserPrincipalName', 'TimeGenerated', 'IPAddress'])
    expect(r.rows[0].IPAddress).toBe('10.0.0.5')
  })

  it('countif, sumif, dcountif', () => {
    const r = run(
      'Signin | summarize Failures = countif(ResultType != "0"), Foreign = dcountif(IPAddress, tostring(LocationDetails.countryOrRegion) != "NL") by UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
    )
    expect(r.rows[0]).toEqual({ UserPrincipalName: 'anna@nk.example', Failures: 2, Foreign: 1 })
    expect(one('Net | summarize sumif(SentBytes, SourceIP == "10.0.0.6")')).toBe(21_000)
  })

  it('summarize without by on an empty input gives one row with count 0; with by gives no rows', () => {
    expect(rows('Empty | summarize count()')).toEqual([{ count_: 0 }])
    expect(rows('Empty | summarize count() by Computer')).toEqual([])
    expect(rows('Empty | count')).toEqual([{ Count: 0 }])
  })

  it('percentile on intervals finds the beacon: the typical gap is one minute', () => {
    // Beaconing: per source and destination, sort the times, take the gaps, look at the median and spread.
    const r = run(`Net
| summarize Times = make_list(TimeGenerated) by SourceIP, DestinationIP
| mv-expand Times to typeof(datetime)
| sort by SourceIP asc, DestinationIP asc, Times asc
| extend Gap = Times - prev(Times, 1)
| where prev(SourceIP) == SourceIP and prev(DestinationIP) == DestinationIP
| summarize Beacons = count(), P50 = percentile(Gap, 50), P90 = percentile(Gap, 90), Spread = max(Gap) - min(Gap) by SourceIP, DestinationIP`)
    const beacon = r.rows.find((x) => x.SourceIP === '10.0.0.5')!
    expect(beacon.Beacons).toBe(5)
    expect(beacon.P50).toBe(60_000)
    expect(beacon.P90).toBe(61_000)
    expect(beacon.Spread).toBe(2000)
    expect(r.columns.find((c) => c.name === 'P50')!.type).toBe('timespan')
    expect(formatTimespan(beacon.P50 as number)).toBe('00:01:00')
  })

  it('percentiles gives one column per percentile', () => {
    const r = run('Net | summarize percentiles(SentBytes, 50, 95)')
    expect(names(r)).toEqual(['percentile_SentBytes_50', 'percentile_SentBytes_95'])
    expect(r.rows[0].percentile_SentBytes_50).toBe(512)
    expect(r.rows[0].percentile_SentBytes_95).toBe(20_000)
  })

  it('min and max on datetime keep the datetime type', () => {
    const r = run(
      'Signin | summarize First = min(TimeGenerated), Last = max(TimeGenerated) by UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
    )
    expect(r.columns.map((c) => c.type)).toEqual(['string', 'datetime', 'datetime'])
    expect((r.rows[0].Last as number) - (r.rows[0].First as number)).toBe(7 * MIN)
  })

  it('summarize by two keys and an expression key', () => {
    const r = run(
      'Signin | summarize n = count() by UserPrincipalName, Country = tostring(LocationDetails.countryOrRegion) | where n > 1',
    )
    expect(r.rows).toEqual([{ UserPrincipalName: 'anna@nk.example', Country: 'NG', n: 3 }])
  })

  it('sum on a string column is refused', () => {
    expect(fails('Signin | summarize sum(ResultType)').code).toBe('SEM0025')
  })

  it('take_any(*) picks one whole row per group', () => {
    const r = run(
      'Events | summarize take_any(*) by Computer | project Computer, EventID | sort by Computer asc',
    )
    expect(r.rows).toEqual([
      { Computer: 'dc-01.nk.example', EventID: 4672 },
      { Computer: 'srv-01.nk.example', EventID: 4625 },
      { Computer: 'ws-01.nk.example', EventID: 4624 },
    ])
  })

  it('avg of a timespan stays a timespan, stdev is a real', () => {
    const r = run(
      'Net | where SourceIP == "10.0.0.5" | serialize | extend Gap = TimeGenerated - prev(TimeGenerated) | summarize avg(Gap), stdev(SentBytes)',
    )
    expect(r.columns.map((c) => c.type)).toEqual(['timespan', 'real'])
    expect(r.rows[0].avg_Gap).toBe(60_000)
    expect(r.rows[0].stdev_SentBytes).toBe(0)
  })
})

describe('sort, top, take, distinct', () => {
  it('sort by defaults to descending', () => {
    // People forget "desc" and still expect newest first; Kusto does that.
    const r = run('Signin | sort by TimeGenerated | project UserPrincipalName')
    expect(r.rows[0].UserPrincipalName).toBe('dave@nk.example')
    expect(r.rows[6].UserPrincipalName).toBe('anna@nk.example')
  })

  it('nulls go first in asc and last in desc unless told otherwise', () => {
    expect(
      rows('Events | sort by LogonType asc | project LogonType').map((x) => x.LogonType),
    ).toEqual([null, null, 2, 3, 3, 3])
    expect(
      rows('Events | sort by LogonType desc | project LogonType').map((x) => x.LogonType),
    ).toEqual([3, 3, 3, 2, null, null])
    expect(
      rows('Events | sort by LogonType desc nulls first | project LogonType').map(
        (x) => x.LogonType,
      ),
    ).toEqual([null, null, 3, 3, 3, 2])
  })

  it('multi-key sort is stable', () => {
    const r = run('Events | sort by Computer asc, TimeGenerated desc | project Computer, EventID')
    expect(r.rows.map((x) => x.EventID)).toEqual([4672, 4624, 4625, 4625, 4688, 4624])
  })

  it('top n by key equals sort then take', () => {
    expect(rows('Net | top 1 by SentBytes')[0].SentBytes).toBe(20_000)
    expect(rows('Net | top 2 by SentBytes asc').map((x) => x.SentBytes)).toEqual([512, 512])
    expect(rows('Signin | take 0')).toEqual([])
  })

  it('distinct on one and several columns', () => {
    expect(rows('Signin | distinct UserPrincipalName').length).toBe(4)
    expect(rows('Signin | distinct UserPrincipalName, ResultType').length).toBe(5)
    expect(rows('Events | distinct Computer').map((x) => x.Computer)).toEqual([
      'ws-01.nk.example',
      'srv-01.nk.example',
      'dc-01.nk.example',
    ])
  })

  it('sorting by a dynamic column is refused with a hint', () => {
    expect(fails('Signin | sort by LocationDetails').message).toContain('tostring()')
  })
})

describe('join', () => {
  it('default kind innerunique keeps one left row per key, inner keeps them all', () => {
    // Enrich sign-ins with the department. anna has 4 sign-ins and 2 user rows.
    expect(
      rows(
        'Signin | join Users on UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
      ).length,
    ).toBe(2)
    expect(
      rows(
        'Signin | join kind=inner Users on UserPrincipalName | where UserPrincipalName == "anna@nk.example"',
      ).length,
    ).toBe(8)
  })

  it('right-side columns with the same name get the suffix 1', () => {
    const r = run('Signin | join kind=inner Users on UserPrincipalName | take 1')
    expect(names(r)).toContain('UserPrincipalName1')
    expect(names(r)).toContain('Department')
  })

  it('leftouter keeps unmatched left rows with nulls on the right', () => {
    const r = run(
      'Signin | join kind=leftouter Users on UserPrincipalName | where UserPrincipalName == "dave@nk.example"',
    )
    expect(r.rows.length).toBe(1)
    expect(r.rows[0].Department).toBe('')
    expect(r.rows[0].Vip).toBeNull()
  })

  it('leftanti finds users who never signed in, rightanti the other way round', () => {
    expect(
      rows('Users | join kind=leftanti Signin on UserPrincipalName').map(
        (x) => x.UserPrincipalName,
      ),
    ).toEqual(['erik@nk.example'])
    expect(
      rows('Signin | join kind=rightanti Users on UserPrincipalName').map(
        (x) => x.UserPrincipalName,
      ),
    ).toEqual(['erik@nk.example'])
    expect(rows('Signin | join kind=leftsemi Users on UserPrincipalName').length).toBe(5)
  })

  it('fullouter has both unmatched sides', () => {
    const r = run(
      'Signin | join kind=fullouter Users on UserPrincipalName | project L = UserPrincipalName, R = UserPrincipalName1',
    )
    expect(r.rows.filter((x) => x.L === '').length).toBe(1)
    expect(r.rows.filter((x) => x.R === '').length).toBe(2)
  })

  it('$left.X == $right.Y keys with different names', () => {
    const r = run(
      `Events | extend Upn = strcat(tolower(replace_string(Account, "NK\\\\", "")), "@nk.example") | join kind=inner Users on $left.Upn == $right.UserPrincipalName | summarize count() by Department`,
    )
    expect(r.rows).toEqual([
      { Department: 'Sales', count_: 2 },
      { Department: 'Sales NL', count_: 2 },
    ])
  })

  it('null keys never match, not even each other', () => {
    const r = run(
      `datatable(K:long, A:string) [1, "a", long(null), "b"] | join kind=inner (datatable(K:long, B:string) [1, "x", long(null), "y"]) on K`,
    )
    expect(r.rows.length).toBe(1)
    expect(r.rows[0]).toMatchObject({ K: 1, A: 'a', B: 'x', K1: 1 })
  })

  it('empty strings are values and do match', () => {
    const r = run(
      `datatable(K:string) [""] | join kind=inner (datatable(K:string, B:long) ["", 7]) on K`,
    )
    expect(r.rows.length).toBe(1)
  })

  it('a key with different types on both sides is refused', () => {
    expect(
      fails('Events | join kind=inner (Signin | extend EventID = ResultType) on EventID').code,
    ).toBe('SEM0025')
  })

  it('join with an empty right side returns nothing for inner and everything for leftouter', () => {
    expect(rows('Events | join kind=inner Empty on Computer').length).toBe(0)
    expect(rows('Events | join kind=leftouter Empty on Computer').length).toBe(6)
  })
})

describe('union and search', () => {
  it('union merges columns; missing ones are empty', () => {
    const r = run('union Signin, Events | summarize count() by isempty(Computer)')
    expect(r.rows).toEqual([
      { Column1: true, count_: 7 },
      { Column1: false, count_: 6 },
    ])
  })

  it('union withsource tells where a row came from', () => {
    const r = run('union withsource=Tbl Signin, Events | summarize count() by Tbl')
    expect(r.rows).toEqual([
      { Tbl: 'Signin', count_: 7 },
      { Tbl: 'Events', count_: 6 },
    ])
    expect(names(r)[0]).toBe('Tbl')
  })

  it('union with a wildcard and as an operator', () => {
    expect(rows('union E* | count')[0].Count).toBe(6)
    expect(rows('Signin | union Events | count')[0].Count).toBe(13)
  })

  it('search looks through every string column of every table', () => {
    const r = run('search "svc_legacy" | summarize count() by $table')
    expect(r.rows).toEqual([{ $table: 'Events', count_: 3 }])
    expect(rows('Events | search "POWERSHELL"').length).toBe(1)
  })

  it('getschema lists the columns', () => {
    const r = run('Users | getschema')
    expect(r.rows.map((x) => [x.ColumnName, x.ColumnType])).toEqual([
      ['UserPrincipalName', 'string'],
      ['Department', 'string'],
      ['Vip', 'bool'],
    ])
  })
})

describe('mv-expand', () => {
  it('expands an array into rows, one per element', () => {
    // Entities of an alert, after todynamic().
    const r = run(
      'Alerts | where AlertName == "Brute force" | mv-expand E = todynamic(Entities) | project Type = tostring(E.Type)',
    )
    expect(r.rows.map((x) => x.Type)).toEqual(['account', 'ip'])
  })

  it('an empty array gives no rows, null gives one row with null', () => {
    expect(rows('Alerts | where AlertName == "Empty" | mv-expand Tags').length).toBe(0)
    const r = run('Alerts | where AlertName == "None" | mv-expand Tags')
    expect(r.rows.length).toBe(1)
    expect(r.rows[0].Tags).toBeNull()
  })

  it('a property bag expands to one row per key', () => {
    const r = run(
      'Signin | where UserPrincipalName == "bob@nk.example" | mv-expand LocationDetails | project LocationDetails',
    )
    expect(r.rows).toEqual([{ LocationDetails: { countryOrRegion: 'NL' } }])
  })

  it('to typeof() converts the new column', () => {
    const r = run('Alerts | mv-expand T = Tags to typeof(string) | where isnotempty(T)')
    expect(r.columns.find((c) => c.name === 'T')!.type).toBe('string')
    expect(r.rows.map((x) => x.T)).toEqual(['a', 'b'])
  })

  it('limit caps the number of rows per input row', () => {
    expect(rows('Alerts | mv-expand Tags limit 1 | where isnotempty(Tags)').length).toBe(1)
  })

  it('mv-expand on a string column is refused with a hint', () => {
    expect(fails('Alerts | mv-expand Entities').message).toContain('parse_json')
  })
})

describe('let, toscalar and subqueries', () => {
  it('let scalar and let tabular used with in ()', () => {
    // Users that failed, then their successes: the classic "did the brute force succeed".
    const r = run(`let failed = Signin | where ResultType != "0" | distinct UserPrincipalName;
let since = datetime(2026-12-08T10:00:00Z);
Signin | where TimeGenerated >= since and ResultType == "0" and UserPrincipalName in (failed) | project UserPrincipalName, IPAddress`)
    expect(r.rows).toEqual([
      { UserPrincipalName: 'anna@nk.example', IPAddress: '10.0.0.5' },
      { UserPrincipalName: 'anna@nk.example', IPAddress: '203.0.113.9' },
    ])
  })

  it('a column shadows a let variable of the same name', () => {
    expect(rows('let Computer = "x"; Events | project Computer | take 1')[0].Computer).toBe(
      'ws-01.nk.example',
    )
  })

  it('toscalar pulls one value out of a query', () => {
    expect(one('print toscalar(Net | summarize max(SentBytes))')).toBe(20_000)
    expect(
      rows('Net | where SentBytes == toscalar(Net | summarize max(SentBytes)) | count')[0].Count,
    ).toBe(1)
  })

  it('a parenthesised subquery as source and as join side', () => {
    expect(rows('(Signin | where ResultType == "0") | count')[0].Count).toBe(4)
    expect(rows('Signin | join kind=inner (Users | where Vip) on UserPrincipalName').length).toBe(1)
  })

  it('an unknown table is reported as such', () => {
    const e = fails('SigninLog | count')
    expect(e.code).toBe('SEM0100')
    expect(e.message).toContain("'SigninLog'")
  })
})

describe('scalar functions', () => {
  it('strcat formats datetimes the Kusto way', () => {
    expect(one('print strcat("t=", datetime(2026-12-08T10:00:00Z), " n=", 5, " b=", true)')).toBe(
      't=2026-12-08T10:00:00.0000000Z n=5 b=true',
    )
  })

  it('tostring on dynamic, datetime and timespan', () => {
    expect(one('print tostring(dynamic({"a":1}))')).toBe('{"a":1}')
    expect(one('print tostring(1h + 30m)')).toBe('01:30:00')
    expect(one('print tostring(1d + 2s)')).toBe('1.00:00:02')
  })

  it('split, extract, substring, indexof, replace_string, trim', () => {
    expect(one('print split("NK\\\\anna", "\\\\")[1]')).toBe('anna')
    expect(one('print split("a.b.c", ".", 2)')).toBe('c')
    expect(one('print extract(@"-enc\\s+(\\S+)", 1, "powershell -enc SQBFAFgA")')).toBe('SQBFAFgA')
    expect(one('print substring("abcdef", 2, 3)')).toBe('cde')
    expect(one('print indexof("abc", "c")')).toBe(2)
    expect(one('print replace_string("a-b-c", "-", "")')).toBe('abc')
    expect(one('print trim(@"\\s+", "  x ")')).toBe('x')
    expect(one('print trim_end("@nk.example", "anna@nk.example")')).toBe('anna')
  })

  it('parse_json, bag_keys, array_length, set_has_element', () => {
    expect(one("print array_length(parse_json('[1,2,3]'))")).toBe(3)
    expect(one('print bag_keys(dynamic({"x":1,"y":2}))')).toEqual(['x', 'y'])
    expect(one('print set_has_element(dynamic(["a","b"]), "b")')).toBe(true)
    expect(one('print parse_json("not json")')).toBe('not json')
  })

  it('iff needs a bool and matching branch types; case and coalesce', () => {
    expect(one('print iff(1 > 0, "yes", "no")')).toBe('yes')
    expect(fails('print iff("x", 1, 2)').code).toBe('SEM0025')
    expect(fails('print iff(true, "a", 1)').code).toBe('SEM0025')
    expect(
      rows(
        'Signin | extend Kind = case(ResultType == "0", "ok", ResultType == "50126", "bad password", "other") | summarize count() by Kind',
      ),
    ).toEqual([
      { Kind: 'ok', count_: 4 },
      { Kind: 'bad password', count_: 2 },
      { Kind: 'other', count_: 1 },
    ])
    expect(one('print coalesce("", "fallback")')).toBe('fallback')
  })

  it('now() and ago() follow the simulation clock, not the wall clock', () => {
    expect(one('print now()')).toBe(NOW)
    expect(one('print ago(1h)')).toBe(T0)
    expect(rows('Signin | where TimeGenerated > ago(45m) | count')[0].Count).toBe(2)
  })

  it('datetime arithmetic, startofday, bin on a long, hourofday, dayofweek', () => {
    expect(one('print datetime(2026-12-08T10:00:00Z) + 90m')).toBe(T0 + 90 * MIN)
    expect(one('print datetime(2026-12-08T10:00:00Z) - datetime(2026-12-08T09:00:00Z)')).toBe(HOUR)
    expect(one('print startofday(datetime(2026-12-08T10:00:00Z))')).toBe(Date.UTC(2026, 11, 8))
    expect(one('print bin(1234, 100)')).toBe(1200)
    expect(one('print hourofday(datetime(2026-12-08T22:15:00Z))')).toBe(22)
    // 2026-12-08 is a Tuesday: dayofweek is 2 days.
    expect(one('print dayofweek(datetime(2026-12-08))')).toBe(2 * 24 * HOUR)
    expect(
      one(
        'print datetime_diff("minute", datetime(2026-12-08T10:30:00Z), datetime(2026-12-08T10:00:00Z))',
      ),
    ).toBe(30)
    expect(one('print format_datetime(datetime(2026-12-08T10:05:09Z), "yyyy-MM-dd HH:mm")')).toBe(
      '2026-12-08 10:05',
    )
  })

  it('datetime_utc_to_local gives Amsterdam time', () => {
    expect(
      one('print datetime_utc_to_local(datetime(2026-12-08T10:00:00Z), "Europe/Amsterdam")'),
    ).toBe(T0 + HOUR)
    expect(
      one('print datetime_utc_to_local(datetime(2026-07-08T10:00:00Z), "Europe/Amsterdam")'),
    ).toBe(Date.UTC(2026, 6, 8, 12))
  })

  it('ipv4 helpers for private ranges and CIDR tests', () => {
    expect(one('print ipv4_is_private("10.20.7.13")')).toBe(true)
    expect(one('print ipv4_is_private("203.0.113.9")')).toBe(false)
    expect(one('print ipv4_is_in_range("10.20.7.13", "10.20.0.0/16")')).toBe(true)
    expect(one('print ipv4_is_match("10.20.7.13", "10.20.9.1", 16)')).toBe(true)
    expect(
      rows('Signin | where not(ipv4_is_private(IPAddress)) | distinct IPAddress').map(
        (x) => x.IPAddress,
      ),
    ).toEqual(['203.0.113.9'])
  })

  it('strlen counts characters, isempty treats "" and null alike, countof counts terms', () => {
    expect(one('print strlen("héllo")')).toBe(5)
    expect(one('print isempty("")')).toBe(true)
    expect(one('print isnotempty(" ")')).toBe(true)
    expect(one('print countof("a,b,c", ",")')).toBe(2)
    expect(one('print countof("a1b22c333", @"\\d+", "regex")')).toBe(3)
  })

  it('base64 and url helpers decode what attackers encode', () => {
    expect(one('print base64_decode_tostring("SGVsbG8=")')).toBe('Hello')
    expect(one('print base64_encode_tostring("Hello")')).toBe('SGVsbG8=')
    expect(one('print url_decode("a%20b%2Fc")')).toBe('a b/c')
    expect(one('print tostring(parse_url("https://evil.example:8443/x/y?z=1").Host)')).toBe(
      'evil.example',
    )
  })

  it('conversions: toint, tolong, toreal, tobool, todatetime, totimespan', () => {
    expect(one('print toint("42")')).toBe(42)
    expect(one('print tolong("4.7")')).toBe(4)
    expect(one('print toreal("4.7")')).toBe(4.7)
    expect(one('print tobool("true")')).toBe(true)
    expect(one('print todatetime("2026-12-08T10:00:00Z")')).toBe(T0)
    expect(one('print totimespan("01:30:00")')).toBe(90 * MIN)
    expect(one('print toint("abc")')).toBeNull()
  })

  it('unknown function and wrong argument count are reported', () => {
    const e = fails('print foo(1)')
    expect(e.code).toBe('SEM0100')
    expect(e.message).toContain("'foo'")
    expect(fails('print strlen("a", "b")').message).toContain('expected 1 argument')
  })

  it('ingestion_time() and pack_all()', () => {
    const r = run(
      'Signin | take 1 | project Delay = ingestion_time() - TimeGenerated, All = pack_all()',
    )
    expect(r.rows[0].Delay).toBe(90_000)
    expect((r.rows[0].All as KRow).UserPrincipalName).toBe('anna@nk.example')
  })

  it('column_ifexists falls back when the column is missing', () => {
    expect(rows('Events | project X = column_ifexists("Missing", "dflt") | take 1')[0].X).toBe(
      'dflt',
    )
    expect(rows('Events | project X = column_ifexists("Computer", "dflt") | take 1')[0].X).toBe(
      'ws-01.nk.example',
    )
  })

  it('max_of, min_of, round, abs, floor', () => {
    expect(one('print max_of(3, 9, 4)')).toBe(9)
    expect(one('print min_of(3, 9, 4)')).toBe(3)
    expect(one('print round(3.14159, 2)')).toBe(3.14)
    expect(one('print abs(-5)')).toBe(5)
    expect(one('print floor(datetime(2026-12-08T10:17:00Z), 1h)')).toBe(T0)
  })
})

describe('parse', () => {
  it('parse kind=simple pulls fields out of a message', () => {
    // Syslog style: "sshd: Failed password for root from 1.2.3.4 port 22"
    const r = run(
      `print Msg = "Failed password for root from 203.0.113.9 port 2222 ssh2" | parse Msg with * "for " User " from " Ip " port " Port:long " " *`,
    )
    expect(r.rows[0]).toMatchObject({ User: 'root', Ip: '203.0.113.9', Port: 2222 })
    expect(r.columns.find((c) => c.name === 'Port')!.type).toBe('long')
  })

  it('rows that do not match get empty values', () => {
    const r = run(`Events | parse CommandLine with * "-enc " Encoded | project Encoded`)
    expect(r.rows.map((x) => x.Encoded)).toEqual(['', 'SQBFAFgA', '', '', '', ''])
  })

  it('parse kind=regex uses capture groups', () => {
    expect(
      rows(
        `print S = "user=anna id=42" | parse kind=regex S with "user=" U:string @"\\s+id=" Id:long`,
      )[0],
    ).toMatchObject({ U: 'anna', Id: 42 })
  })
})

describe('serialize and window functions', () => {
  it('prev without serialize is refused with a hint', () => {
    const e = fails('Events | extend Prev = prev(EventID)')
    expect(e.message).toContain('serialize')
  })

  it('row_number after sort, prev with default, next', () => {
    const r = run(
      'Events | sort by TimeGenerated asc | extend N = row_number(), P = prev(EventID, 1, 0), Nx = next(EventID) | project N, EventID, P, Nx',
    )
    expect(r.rows[0]).toEqual({ N: 1, EventID: 4624, P: 0, Nx: 4688 })
    expect(r.rows[5]).toEqual({ N: 6, EventID: 4672, P: 4624, Nx: null })
  })

  it('row_cumsum gives a running total', () => {
    expect(
      rows(
        'Net | where SourceIP == "10.0.0.5" | serialize Total = row_cumsum(SentBytes) | project Total',
      ).map((x) => x.Total),
    ).toEqual([512, 1024, 1536, 2048, 2560, 3072])
  })

  it('time between consecutive failures of one account', () => {
    // Brute-force cadence: sort per account, subtract previous time.
    const r = run(
      'Events | where EventID == 4625 | sort by Account asc, TimeGenerated asc | extend Gap = iff(prev(Account) == Account, TimeGenerated - prev(TimeGenerated), timespan(null)) | project Gap',
    )
    expect(r.rows.map((x) => x.Gap)).toEqual([null, MIN])
  })
})

describe('result shape and limits', () => {
  it('every output row has every column, strings empty instead of null', () => {
    const r = run('Events | take 1')
    expect(Object.keys(r.rows[0]).length).toBe(r.columns.length)
    expect(rows('Alerts | where AlertName == "None" | project Entities')[0].Entities).toBe('')
  })

  it('the 30,000-row cap truncates and warns', () => {
    const r = run('range i from 1 to 100 step 1', 10)
    expect(r.truncated).toBe(true)
    expect(r.rows.length).toBe(10)
    expect(r.totalRows).toBe(100)
    expect(r.warnings[0]).toContain('100')
  })

  it('render is recorded and does not change the rows', () => {
    const r = run('Signin | summarize count() by ResultType | render piechart')
    expect(r.render).toEqual({ chart: 'piechart' })
    expect(r.rows.length).toBe(3)
  })

  it('stats count the rows read per table', () => {
    const r = run('Signin | join kind=inner Users on UserPrincipalName | count')
    expect(r.stats.tables).toEqual(['Signin', 'Users'])
    expect(r.stats.rowsScanned).toBe(11)
  })

  it('an empty table still answers with its columns', () => {
    const r = run('Empty | where EventID == 4625 | project Computer')
    expect(r.rows).toEqual([])
    expect(names(r)).toEqual(['Computer'])
  })

  it('an invalid datetime literal is a semantic error, not a crash', () => {
    expect(fails('print datetime(2026-13-45)').kind).toBe('semantic')
  })
})

describe('on a generated dataset', () => {
  const SHIFT = Date.UTC(2026, 11, 8, 6, 0, 0)
  const ds = new Dataset({
    seed: 'kql',
    shiftStart: SHIFT,
    thinHistoryDays: 1,
    fullHistoryHours: 6,
    density: 0.4,
  })
  const now = SHIFT + 2 * HOUR
  const q = (text: string, opts: Partial<Parameters<typeof runQuery>[1]> = {}) =>
    runQuery(text, { dataset: ds, now, ...opts })

  it('now() is the simulation clock and ago() counts back from it', () => {
    expect(q('print now()').rows[0].print_0).toBe(now)
    const r = q(
      'SecurityEvent | where TimeGenerated > ago(1h) | summarize min(TimeGenerated), max(TimeGenerated)',
    )
    expect(r.rows[0].min_TimeGenerated as number).toBeGreaterThan(now - HOUR)
    expect(r.rows[0].max_TimeGenerated as number).toBeLessThanOrEqual(now)
  })

  it('rows ingested after now are invisible, and become visible when the clock moves', () => {
    // A row that happened a minute ago but arrives in three minutes.
    const later = ds.inject(
      'SigninLogs',
      now - MIN,
      { UserPrincipalName: 'late.bird@noordkabel.example', ResultType: '0' },
      { skewMs: 0, delayMeanMs: 3 * MIN, delaySdMs: 0 },
    )
    expect(later._IngestionTime as number).toBeGreaterThan(now)
    expect(
      q('SigninLogs | where UserPrincipalName == "late.bird@noordkabel.example" | count').rows[0]
        .Count,
    ).toBe(0)
    expect(
      q('SigninLogs | where UserPrincipalName == "late.bird@noordkabel.example" | count', {
        now: now + 5 * MIN,
      }).rows[0].Count,
    ).toBe(1)
  })

  it('the time picker limits what a query sees', () => {
    const all = q('SecurityEvent | count').rows[0].Count as number
    const lastHour = q('SecurityEvent | count', { timeRange: { from: now - HOUR, to: now } })
      .rows[0].Count as number
    expect(lastHour).toBeGreaterThan(0)
    expect(lastHour).toBeLessThan(all)
  })

  it('schema types come through: EventID is long, TimeGenerated datetime, Entities string', () => {
    const r = q('SecurityEvent | getschema | where ColumnName in ("EventID", "TimeGenerated")')
    expect(r.rows.map((x) => x.ColumnType)).toEqual(['datetime', 'long'])
    expect(q('SecurityAlert | getschema | where ColumnName == "Entities"').rows[0].ColumnType).toBe(
      'string',
    )
  })

  it('SecurityAlert.Entities is JSON text that opens with todynamic()', () => {
    const r = q(
      'SecurityAlert | extend E = todynamic(Entities) | mv-expand E | summarize count() by Type = tostring(E.Type)',
    )
    expect(r.rows.length).toBeGreaterThan(0)
    expect(r.rows.every((x) => typeof x.Type === 'string' && x.Type !== '')).toBe(true)
  })

  it('SecurityIncident is read with arg_max per IncidentNumber; alerts of one rule and entity group within five hours', () => {
    const r = q(
      'SecurityIncident | summarize arg_max(TimeGenerated, *) by IncidentNumber | summarize Incidents = count(), Alerts = sum(array_length(AlertIds)), Grouped = countif(array_length(AlertIds) > 1)',
    )
    const alerts = q('SecurityAlert | count').rows[0].Count
    expect(r.rows[0].Alerts).toBe(alerts)
    expect(r.rows[0].Incidents as number).toBeLessThan(alerts as number)
    expect(r.rows[0].Grouped as number).toBeGreaterThan(0)
    // Every modification row of an incident has at least the alerts of the row before it.
    const rowsPer = q(
      'SecurityIncident | sort by IncidentNumber asc, TimeGenerated asc | project IncidentNumber, N = array_length(AlertIds), Status',
    ).rows
    for (let i = 1; i < rowsPer.length; i++)
      if (rowsPer[i].IncidentNumber === rowsPer[i - 1].IncidentNumber)
        expect(rowsPer[i].N as number).toBeGreaterThanOrEqual(rowsPer[i - 1].N as number)
  })

  it('an unknown table name lists as SEM0100 and a wildcard union reads the Device tables', () => {
    expect(() => q('SecurityEvents | count')).toThrow(KqlError)
    const r = q('union withsource=T Device* | summarize count() by T')
    const seen = r.rows.map((x) => x.T as string)
    expect(seen).toEqual(expect.arrayContaining(['DeviceNetworkEvents', 'DeviceProcessEvents']))
    expect(seen.every((n) => n.startsWith('Device'))).toBe(true)
  })

  it('union * reads every table, and where * has searches every string column', () => {
    const all = q('union withsource=T * | summarize count() by T').rows.map((x) => x.T as string)
    expect(all).toEqual(expect.arrayContaining(['SecurityEvent', 'SigninLogs', 'DnsEvents']))
    const hit = q('union withsource=T * | where * has "198.51.100" | summarize count() by T')
    expect(hit.rows.length).toBeGreaterThan(1)
    const n = (text: string) => q(text).rows[0].Count as number
    const total = n('SigninLogs | count')
    // has and !has split the table; a condition after and still applies
    expect(
      n('SigninLogs | where * has "198.51.100" | count') +
        n('SigninLogs | where * !has "198.51.100" | count'),
    ).toBe(total)
    expect(
      n('SigninLogs | where * has "198.51.100" and ResultType == "0" | count'),
    ).toBeLessThanOrEqual(n('SigninLogs | where * has "198.51.100" | count'))
    // has matches whole terms, contains any substring: "fail" is inside failureReason
    expect(n('SigninLogs | where * has "fail" | count')).toBeLessThan(
      n('SigninLogs | where * contains "fail" | count'),
    )
  })
})

describe('watchlists', () => {
  const ds = new Dataset({
    seed: 'watchlist-test',
    shiftStart: Date.UTC(2026, 11, 8, 6),
    thinHistoryDays: 0,
    fullHistoryHours: 1,
  })
  ds.ensure(ds.shiftStart + HOUR)
  const now = ds.shiftStart + HOUR

  it('generateStep reaches 1 and then stays there', () => {
    const d = new Dataset({
      seed: 'step',
      shiftStart: Date.UTC(2026, 11, 8, 6),
      thinHistoryDays: 0,
      fullHistoryHours: 1,
      shiftHours: 2,
    })
    const seen: number[] = []
    let p = 0
    while (p < 1 && seen.length < 100) {
      p = d.generateStep()
      seen.push(p)
    }
    expect(seen.length).toBe(3) // one history hour and two shift hours
    expect(seen[0]).toBeCloseTo(1 / 3)
    expect(p).toBe(1)
    expect(d.generateStep()).toBe(1)
  })

  it('_GetWatchlist flattens the item bag into string columns, like Sentinel', () => {
    // An analyst checks whether a logon account is a known admin.
    const r = runQuery(`_GetWatchlist('Admins') | take 1`, { dataset: ds, now })
    expect(r.columns.map((c) => c.name)).toEqual([
      '_DTItemId',
      'LastUpdatedTimeUTC',
      'SearchKey',
      'Account',
      'Owner',
      'Reason',
    ])
    expect(r.columns[1].type).toBe('datetime')
    expect(r.columns[3].type).toBe('string')
    expect(r.rows[0].SearchKey).toMatch(/^adm-/)
    expect(r.rows[0].Account).toBe(r.rows[0].SearchKey)
  })

  it('works as a subquery in an in() filter', () => {
    const r = runQuery(
      `SecurityEvent | where TimeGenerated > ago(2h) | where Account in (_GetWatchlist('ServiceAccounts') | project SearchKey) | summarize dcount(Account)`,
      { dataset: ds, now },
    )
    expect(r.rows.length).toBe(1)
  })

  it('the raw table has one row per item with the item as dynamic', () => {
    const r = runQuery(
      `Watchlist | summarize n = count() by WatchlistAlias | sort by WatchlistAlias asc`,
      {
        dataset: ds,
        now,
      },
    )
    expect(r.rows.map((x) => x.WatchlistAlias)).toEqual([
      'Admins',
      'Scanners',
      'ServiceAccounts',
      'VIP',
    ])
    const one = runQuery(
      `Watchlist | where WatchlistAlias == "Scanners" | project Tool = tostring(WatchlistItem.Tool)`,
      {
        dataset: ds,
        now,
      },
    )
    expect(one.rows[0].Tool).toBe('Authenticated network scan')
  })

  it('an unknown alias is a semantic error that names the known ones', () => {
    expect(() => runQuery(`_GetWatchlist('Nope')`, { dataset: ds, now })).toThrow(
      /Known aliases: Admins/,
    )
  })
})

describe('performance', () => {
  const N = 50_000
  const big: KRow[] = []
  for (let i = 0; i < N; i++)
    big.push({
      TimeGenerated: T0 + i * 100,
      _IngestionTime: T0 + i * 100,
      Computer: `ws-${i % 300}.nk.example`,
      EventID: i % 7 === 0 ? 4625 : 4624,
      Account: `NK\\user${i % 1000}`,
      LogonType: i % 5 === 0 ? 10 : 3,
      CommandLine: '',
    })
  const perfTables = memoryTables({
    Big: { columns: FIXTURE.Events.columns, rows: big },
    Left: {
      columns: [col('K', 'string'), col('A', 'long')],
      rows: Array.from({ length: 10_000 }, (_, i) => ({ K: `k${i}`, A: i })),
    },
    Right: {
      columns: [col('K', 'string'), col('B', 'long')],
      rows: Array.from({ length: 10_000 }, (_, i) => ({ K: `k${(i * 7) % 10_000}`, B: i })),
    },
  })
  // Best of three: the test runner shares the CPU with the generator tests.
  const time = (query: string) => {
    let ms = Infinity
    let r!: QueryResult
    for (let k = 0; k < 3; k++) {
      const t = performance.now()
      r = execute(query, { now: NOW, tables: perfTables })
      ms = Math.min(ms, performance.now() - t)
    }
    return { ms, r }
  }

  it('where over 50k rows under 50 ms', () => {
    const { ms, r } = time('Big | where EventID == 4625 and LogonType == 10 | count')
    expect(r.rows[0].Count).toBe(Math.ceil(N / 35))
    expect(ms).toBeLessThan(50)
  })

  it('summarize by bin over 50k rows under 200 ms', () => {
    const { ms, r } = time('Big | summarize count() by bin(TimeGenerated, 1m), Computer')
    expect(r.rows.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(200)
  })

  it('join 10k x 10k under 500 ms', () => {
    const { ms, r } = time('Left | join kind=inner Right on K | count')
    expect(r.rows[0].Count).toBe(10_000)
    expect(ms).toBeLessThan(500)
  })
})
