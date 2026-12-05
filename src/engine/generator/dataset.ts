// The dataset of one shift: a world, twenty-four tables, truth labels and the
// analytics rules that turn rows into alerts and incidents. Rows are generated
// per hour bucket, in order, the first time a bucket is needed. The same seed
// gives the same rows, whatever is queried first.
import type { HourCtx, Source, TruthLabel } from './context'
import { ALL_DECOYS, type Decoy } from './decoys'
import { Rng } from './rng'
import { ALL_RULES, type Rule, type RuleAlert } from './rules'
import { ALL_SCHEMAS, SCHEMA_BY_NAME } from './schemas'
import { crmSource } from './sources/crm'
import { auditSource, graphSource } from './sources/entra'
import { mailSource } from './sources/mail'
import { dnsInfraSource, networkSource } from './sources/network'
import { officeSource } from './sources/office'
import { nonInteractiveSource, privacyVpnSource, signinSource } from './sources/signin'
import { sysmonSource } from './sources/sysmon'
import { staleCredentialsSource } from './sources/staleCredentials'
import { sysmonAccessSource } from './sources/sysmonAccess'
import { windowsSource } from './sources/windows'
import { DEFAULT_TIMING, HOUR, MINUTE, type SourceTiming, stamp } from './time'
import { INGESTION_COLUMN, TIME_COLUMN, Table, type Row, type Value } from './types'
import { buildWorld, type World } from './world'

export const DEFAULT_SOURCES: Source[] = [
  windowsSource,
  signinSource,
  nonInteractiveSource,
  privacyVpnSource,
  mailSource,
  networkSource,
  dnsInfraSource,
  crmSource,
  officeSource,
  sysmonSource,
  auditSource,
  graphSource,
  sysmonAccessSource,
  staleCredentialsSource,
]

export interface DatasetOptions {
  seed: string
  /** Start of the shift, UTC ms. */
  shiftStart: number
  shiftHours?: number
  /** Volume multiplier, 1 is the designed estate. */
  density?: number
  fullHistoryHours?: number
  thinHistoryDays?: number
  thinDensity?: number
  timing?: Partial<Record<string, Partial<SourceTiming>>>
  world?: { employees?: number; customers?: number }
  sources?: Source[]
  decoys?: Decoy[] | false
  rules?: Rule[]
}

export interface DatasetStats {
  rows: Record<string, number>
  total: number
  hoursGenerated: number
  truth: number
}

export class Dataset {
  readonly options: Required<
    Omit<DatasetOptions, 'timing' | 'world' | 'sources' | 'decoys' | 'rules'>
  >
  readonly seed: string
  readonly world: World
  readonly tables = new Map<string, Table>()
  readonly truth: TruthLabel[] = []
  readonly rules: Rule[]
  readonly sources: Source[]
  readonly timing: Record<string, SourceTiming>
  /** First and last instant for which rows exist, UTC ms. */
  readonly rangeStart: number
  readonly rangeEnd: number
  readonly shiftStart: number
  readonly shiftEnd: number
  private nextBucket: number
  private readonly firstBucket: number
  private readonly lastBucket: number
  private incidentCounter: number
  /** Incidents that may still receive alerts: key rule id + entity. */
  private readonly openIncidents = new Map<string, OpenIncident>()
  /** The latest row an analyst wrote per incident number (via injectRaw). */
  private readonly incidentChanges = new Map<number, Row>()
  private readonly incidentsByNumber = new Map<number, OpenIncident>()
  private decoysApplied = false
  private readonly decoys: Decoy[]
  /** Source outages: rows in the window never arrive. */
  private readonly outages: Outage[] = []
  private readonly timingRules: TimingRule[] = []

  constructor(opts: DatasetOptions) {
    this.options = {
      seed: opts.seed,
      shiftStart: opts.shiftStart,
      shiftHours: opts.shiftHours ?? 8,
      density: opts.density ?? 1,
      // Twelve full hours: the open queue only holds incidents of the last twelve hours anyway.
      // The thin part reaches back to seven days in total, for the baselines. See docs/TIJD.md.
      fullHistoryHours: opts.fullHistoryHours ?? 12,
      thinHistoryDays: opts.thinHistoryDays ?? 6.5,
      thinDensity: opts.thinDensity ?? 0.1,
    }
    this.seed = opts.seed
    this.world = buildWorld(opts.seed, opts.world)
    for (const s of ALL_SCHEMAS) this.tables.set(s.name, new Table(s))
    this.timing = {}
    for (const [name, t] of Object.entries(DEFAULT_TIMING))
      this.timing[name] = { ...t, ...(opts.timing?.[name] ?? {}) }
    this.sources = opts.sources ?? DEFAULT_SOURCES
    this.rules = opts.rules ?? ALL_RULES
    this.decoys = opts.decoys === false ? [] : (opts.decoys ?? ALL_DECOYS)
    this.shiftStart = Math.floor(opts.shiftStart / MINUTE) * MINUTE
    this.shiftEnd = this.shiftStart + this.options.shiftHours * HOUR
    this.rangeStart =
      Math.floor(
        (this.shiftStart -
          this.options.fullHistoryHours * HOUR -
          this.options.thinHistoryDays * 24 * HOUR) /
          HOUR,
      ) * HOUR
    this.rangeEnd = Math.ceil(this.shiftEnd / HOUR) * HOUR
    this.firstBucket = this.rangeStart / HOUR
    this.lastBucket = this.rangeEnd / HOUR - 1
    this.nextBucket = this.firstBucket
    this.incidentCounter = 10000 + new Rng(`${opts.seed}:incidents`).int(0, 4000)
    this.seedWatchlists()
  }

  /** The four watchlists as Sentinel stores them: one row per item, created long before the shift. */
  private seedWatchlists(): void {
    const rng = new Rng(`${this.seed}:watchlists`)
    const created = this.rangeStart - 30 * 24 * HOUR
    const names: Record<string, string> = {
      Admins: 'Privileged accounts',
      ServiceAccounts: 'Service accounts',
      Scanners: 'Vulnerability scanners',
      VIP: 'VIP users',
    }
    for (const [alias, items] of Object.entries(this.world.watchlists)) {
      for (const key of items) {
        const item: Record<string, Value> =
          alias === 'Admins'
            ? {
                Account: key,
                Owner: this.world.employees.find((e) => e.adminAccount === key)?.upn ?? '',
                Reason: 'Tier-1 admin',
              }
            : alias === 'ServiceAccounts'
              ? {
                  Account: key,
                  Owner: 'Platform team',
                  AllowedHosts: 'servers',
                  Reason: 'Service account',
                }
              : alias === 'Scanners'
                ? {
                    IpAddress: key,
                    Owner: 'Vulnerability management',
                    Tool: 'Authenticated network scan',
                    Reason: 'Authorised scanner',
                  }
                : { Upn: key, Role: this.world.employeeByUpn.get(key)?.role ?? '', Reason: 'Board' }
        this.injectRaw('Watchlist', {
          // Sentinel keeps watchlist rows for as long as the workspace lives; here they sit at the start of the range.
          TimeGenerated: this.rangeStart,
          _IngestionTime: this.rangeStart,
          WatchlistAlias: alias,
          WatchlistName: names[alias] ?? alias,
          SearchKey: key,
          WatchlistItem: item,
          _DTItemId: rng.uuid(),
          LastUpdatedTimeUTC: created,
          CreatedBy: 'soc-platform@noordkabel.example',
          UpdatedBy: 'soc-platform@noordkabel.example',
        })
      }
    }
  }

  /** Generate one more hour bucket. Returns the share done, 1 when everything exists. Lets a UI show progress. */
  generateStep(): number {
    this.applyDecoys()
    if (this.nextBucket <= this.lastBucket) {
      this.generateBucket(this.nextBucket)
      this.nextBucket++
    }
    return (this.nextBucket - this.firstBucket) / (this.lastBucket - this.firstBucket + 1)
  }

  table(name: string): Table {
    const t = this.tables.get(name)
    if (!t) throw new Error(`Unknown table ${name}`)
    return t
  }

  /** Density for an hour bucket: thin history, full history, shift. */
  densityAt(ms: number): number {
    const d = this.options.density
    return ms < this.shiftStart - this.options.fullHistoryHours * HOUR
      ? d * this.options.thinDensity
      : d
  }

  /** Make sure every bucket up to and including the one holding `to` exists. */
  ensure(to: number): void {
    this.applyDecoys()
    const target = Math.min(Math.floor((to - 1) / HOUR), this.lastBucket)
    while (this.nextBucket <= target) {
      this.generateBucket(this.nextBucket)
      this.nextBucket++
    }
  }

  ensureAll(): void {
    this.ensure(this.rangeEnd)
  }

  /** Rows of a table in [from, to), visible at simulation time `now`. */
  rows(table: string, from: number, to: number, now = Infinity): Row[] {
    this.ensure(Math.min(to, now === Infinity ? to : Math.max(to, now)))
    return this.table(table).window(from, to, now)
  }

  /** Context for scenario or decoy code that wants the source helpers at a given time. */
  ctx(atMs: number, label: string, density = 1): HourCtx {
    const hourStart = Math.floor(atMs / HOUR) * HOUR
    return {
      rng: new Rng(`${this.seed}:${label}:${hourStart}`),
      world: this.world,
      hourStart,
      hourEnd: hourStart + HOUR,
      density,
      emit: (table, eventMs, row) => this.inject(table, eventMs, row),
    }
  }

  /** Add one row that truly happened at `eventMs`. Stamps per table timing unless overridden. */
  inject(table: string, eventMs: number, row: Row, override: Partial<SourceTiming> = {}): Row {
    const t = this.table(table)
    const rule = this.timingRules.find(
      (r) =>
        r.table === table && Object.entries(r.where).every(([k, v]) => String(row[k] ?? '') === v),
    )
    const timing = {
      ...(this.timing[table] ?? { skewMs: 0, delayMeanMs: 60_000, delaySdMs: 20_000 }),
      ...(rule?.timing ?? {}),
      ...override,
    }
    const stamped = stamp(this.stampRng(table, eventMs), timing, eventMs)
    row[TIME_COLUMN] = stamped.TimeGenerated
    row[INGESTION_COLUMN] = stamped._IngestionTime
    if (this.lost(table, eventMs, row)) return row
    t.push(row)
    return row
  }

  /**
   * Rows laid in ahead that do not happen after all, because the analyst got
   * there first: a revoked token that is no longer used. Only rows after
   * `after` (TimeGenerated) go; what already happened stays.
   */
  retract(table: string, after: number, match: (r: Row) => boolean): Row[] {
    return this.table(table).remove((r) => Number(r[TIME_COLUMN]) > after && match(r))
  }

  /** A source stops delivering for a while: an agent that is off, a forwarder that is down. */
  addOutage(o: Outage): void {
    this.outages.push(o)
  }

  /** One device in a shared table keeps its own clock or delay: the proxy in CET among UTC firewalls. */
  addTimingRule(r: TimingRule): void {
    this.timingRules.push(r)
  }

  private lost(table: string, eventMs: number, row: Row): boolean {
    for (const o of this.outages) {
      if (o.table !== table || eventMs < o.from || eventMs >= o.to) continue
      if (o.where && !Object.entries(o.where).every(([k, v]) => String(row[k] ?? '') === v))
        continue
      return true
    }
    return false
  }

  /** Raise an alert and its incident outside the hourly rule run, for instance from a shift inject. */
  raiseAlert(rule: Rule, a: RuleAlert, at: number): void {
    this.emitAlert(rule, a, at, new Rng(`${this.seed}:raise:${rule.id}:${at}`))
  }

  /** Add a row with TimeGenerated and _IngestionTime already set. */
  injectRaw(table: string, row: Row): Row {
    if (typeof row[TIME_COLUMN] !== 'number') throw new Error('injectRaw needs TimeGenerated')
    if (typeof row[INGESTION_COLUMN] !== 'number') row[INGESTION_COLUMN] = row[TIME_COLUMN]
    this.table(table).push(row)
    // An analyst's change to an incident: alert grouping must build on it later,
    // never write the generator's older state over it.
    if (table === 'SecurityIncident' && typeof row.IncidentNumber === 'number') {
      const prev = this.incidentChanges.get(row.IncidentNumber)
      if (!prev || Number(prev.TimeGenerated) <= Number(row.TimeGenerated))
        this.incidentChanges.set(row.IncidentNumber, row)
      const open = this.incidentsByNumber.get(row.IncidentNumber)
      if (open) this.afterAnalystChange(open, row)
    }
    return row
  }

  /**
   * The generator runs ahead of the clock: alerts of the coming hour may already
   * be grouped into this incident. Rows it wrote for later than the analyst's
   * change must follow that change.
   */
  private afterAnalystChange(open: OpenIncident, change: Row): void {
    const t = Number(change.TimeGenerated)
    const future = open.rows.filter((r) => r.at > t)
    if (!future.length) return
    if (change.Status !== 'Closed') {
      for (const { row } of future) {
        for (const k of [
          'Status',
          'Owner',
          'Severity',
          'Classification',
          'ClassificationReason',
          'ClassificationComment',
          'Comments',
          'Labels',
        ])
          row[k] = change[k]
        row.AdditionalData = {
          ...(row.AdditionalData as Record<string, Value>),
          commentsCount: (change.AdditionalData as Record<string, Value> | undefined)
            ?.commentsCount as Value,
        }
      }
      return
    }
    // Closed: Sentinel groups into open incidents only, so the alerts after the
    // close make a new incident. The rows already written become that incident.
    open.closedAt = t
    open.rows = open.rows.filter((r) => r.at <= t)
    const had = new Set(asIds(change.AlertIds))
    const number = this.incidentCounter++
    const name = new Rng(`${this.seed}:regroup:${open.incidentNumber}:${t}`).uuid()
    const created = future[0].at
    let ids: string[] = []
    for (const { row } of future) {
      ids = asIds(row.AlertIds).filter((id) => !had.has(id))
      Object.assign(row, {
        IncidentName: name,
        IncidentNumber: number,
        ProviderIncidentId: String(number),
        Status: 'New',
        Owner: { objectId: null, email: null, assignedTo: null, userPrincipalName: null },
        Classification: '',
        ClassificationReason: '',
        ClassificationComment: '',
        Comments: [],
        Labels: [],
        ClosedTime: null,
        CreatedTime: created,
        AlertIds: ids,
        AdditionalData: {
          ...(row.AdditionalData as Record<string, Value>),
          alertsCount: ids.length,
          commentsCount: 0,
        },
      })
    }
    const fresh: OpenIncident = {
      incidentNumber: number,
      created,
      closedAt: null,
      pickedAt: null,
      owner: null,
      alertIds: ids,
      base: { ...future[0].row },
      rows: future,
      groupKey: open.groupKey,
    }
    this.incidentsByNumber.set(number, fresh)
    if (this.openIncidents.get(open.groupKey) === open) this.openIncidents.set(open.groupKey, fresh)
  }

  addTruth(label: TruthLabel): void {
    this.truth.push(label)
  }

  /** Change the timing of a table from now on (rows already generated keep theirs). */
  setTiming(table: string, timing: Partial<SourceTiming>): void {
    this.timing[table] = {
      ...(this.timing[table] ?? { skewMs: 0, delayMeanMs: 60_000, delaySdMs: 20_000 }),
      ...timing,
    }
  }

  stats(): DatasetStats {
    const rows: Record<string, number> = {}
    let total = 0
    for (const [name, t] of this.tables) {
      rows[name] = t.length
      total += t.length
    }
    return {
      rows,
      total,
      hoursGenerated: this.nextBucket - this.firstBucket,
      truth: this.truth.length,
    }
  }

  private stampRngCache = new Map<string, Rng>()
  private stampLast: { table: string; bucket: number; rng: Rng } | null = null
  private stampRng(table: string, eventMs: number): Rng {
    // One stream per table per hour, so stamping stays reproducible per bucket.
    // Rows of one source come in runs of the same table and hour: skip the key string then.
    const bucket = Math.floor(eventMs / HOUR)
    const last = this.stampLast
    if (last && last.table === table && last.bucket === bucket) return last.rng
    const key = `${table}:${bucket}`
    let r = this.stampRngCache.get(key)
    if (!r) {
      r = new Rng(`${this.seed}:stamp:${key}`)
      if (this.stampRngCache.size > 4096) this.stampRngCache.clear()
      this.stampRngCache.set(key, r)
    }
    this.stampLast = { table, bucket, rng: r }
    return r
  }

  private applyDecoys(): void {
    if (this.decoysApplied) return
    this.decoysApplied = true
    const rng = new Rng(`${this.seed}:decoys`)
    for (const d of this.decoys) {
      const label = d.apply(this, rng.fork(d.id))
      if (label) this.truth.push(label)
    }
  }

  private generateBucket(bucket: number): void {
    const hourStart = bucket * HOUR
    const density = this.densityAt(hourStart)
    for (const source of this.sources) {
      const ctx: HourCtx = {
        rng: new Rng(`${this.seed}:${source.name}:${bucket}`),
        world: this.world,
        hourStart,
        hourEnd: hourStart + HOUR,
        density,
        emit: (table, eventMs, row) => this.inject(table, eventMs, row),
      }
      source.run(ctx)
    }
    this.runRules(hourStart)
  }

  private runRules(hourStart: number): void {
    const hourEnd = hourStart + HOUR
    const rng = new Rng(`${this.seed}:rules:${hourStart / HOUR}`)
    const view = {
      hourStart,
      hourEnd,
      world: this.world,
      rows: (table: string, from: number, to: number) => this.table(table).window(from, to),
    }
    for (const rule of this.rules) {
      const alerts = rule.evaluate(view)
      for (const a of alerts) this.emitAlert(rule, a, hourEnd, rng)
    }
  }

  private emitAlert(rule: Rule, a: RuleAlert, runTime: number, rng: Rng): void {
    const alertId = rng.uuid()
    const t = runTime + rng.int(5_000, 90_000)
    // Like Sentinel's alert grouping: the same rule on the same entity within
    // five hours lands in the open incident instead of a new one.
    const groupKey = `${rule.id}|${a.compromisedEntity}`
    const open = this.openIncidents.get(groupKey)
    // Closed by the analyst counts as closed: Sentinel groups only into open
    // incidents (re-opening closed ones is an opt-in setting), so a new alert
    // after the close gets a new incident.
    const mine = open ? this.incidentChanges.get(open.incidentNumber) : undefined
    const closedAt =
      mine?.Status === 'Closed' && Number(mine.TimeGenerated) <= t + 2000
        ? Number(mine.TimeGenerated)
        : (open?.closedAt ?? null)
    if (open && t - open.created < INCIDENT_GROUP_WINDOW && (closedAt === null || t < closedAt)) {
      this.emitAlertRow(rule, a, alertId, t)
      this.groupAlert(open, alertId, a, t)
      return
    }
    const incidentNumber = this.incidentCounter++
    const incidentId = rng.uuid()
    const alertRow = this.emitAlertRow(rule, a, alertId, t)
    // Like Sentinel, SecurityIncident gets one row per modification. Analysts
    // read it with arg_max(TimeGenerated, *) by IncidentNumber.
    const created = t + 2000
    const incident: Row = {
      IncidentName: incidentId,
      IncidentNumber: incidentNumber,
      Title: rule.name,
      Description: rule.description,
      Severity: rule.severity,
      Status: 'New',
      Classification: '',
      ClassificationReason: '',
      ClassificationComment: '',
      Owner: { objectId: null, email: null, assignedTo: null, userPrincipalName: null },
      Labels: [],
      FirstActivityTime: a.startTime,
      LastActivityTime: a.endTime,
      CreatedTime: created,
      LastModifiedTime: created,
      ClosedTime: null,
      AlertIds: [alertId],
      BookmarkIds: [],
      Comments: [],
      RelatedAnalyticRuleIds: [
        `/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-sentinel/providers/Microsoft.OperationalInsights/workspaces/law-noordkabel/providers/Microsoft.SecurityInsights/alertRules/${rule.ruleGuid}`,
      ],
      AdditionalData: {
        alertsCount: 1,
        bookmarksCount: 0,
        commentsCount: 0,
        alertProductNames: ['Azure Sentinel'],
        tactics: rule.tactics,
        techniques: rule.techniques,
      },
      ProviderName: 'Azure Sentinel',
      ProviderIncidentId: String(incidentNumber),
      ModifiedBy: 'Incident creation',
      Tasks: [],
    }
    const tracked: OpenIncident = {
      incidentNumber,
      created,
      closedAt: null,
      alertIds: [alertId],
      base: incident,
      rows: [],
      pickedAt: null,
      owner: null,
      groupKey,
    }
    this.incidentsByNumber.set(incidentNumber, tracked)
    const first = this.inject('SecurityIncident', created, { ...incident })
    // Sentinel makes the incident out of the alert: it never shows up before its alert does
    const alertIn = alertRow[INGESTION_COLUMN] as number
    if ((first[INGESTION_COLUMN] as number) <= alertIn) first[INGESTION_COLUMN] = alertIn + 1000
    tracked.rows.push({ at: created, row: first })
    this.openIncidents.set(groupKey, tracked)
    // Incidents from earlier shifts were handled by the analysts on duty then.
    // The shift just before may leave one behind; anything older than half a
    // day someone has picked up since, so the queue is not a week of backlog.
    const earlier = created < this.shiftStart - 3 * HOUR
    const lastShiftDid = earlier && rng.chance(0.9)
    const handled = lastShiftDid || created < this.shiftStart - 12 * HOUR
    // the main stream stays as it was, so a seed keeps the rest of its data
    if (handled && !lastShiftDid) rng = new Rng(`${this.seed}:backlog:${incidentNumber}`)
    if (handled) {
      const security = this.world.employees.filter((e) => e.department === 'Security')
      // a small world may have no security team; IT then covered the queue
      const analysts = security.length
        ? security
        : this.world.employees.filter((e) => e.department === 'IT')
      const analyst = rng.pick(analysts.length ? analysts : this.world.employees)
      const owner = {
        objectId: analyst.objectId,
        email: analyst.email,
        assignedTo: analyst.displayName,
        userPrincipalName: analyst.upn,
      }
      const picked = created + rng.int(5 * MINUTE, 90 * MINUTE)
      tracked.pickedAt = picked
      tracked.owner = owner
      tracked.rows.push({
        at: picked,
        row: this.inject('SecurityIncident', picked, {
          ...incident,
          Status: 'Active',
          Owner: owner,
          LastModifiedTime: picked,
          ModifiedBy: analyst.upn,
        }),
      })
      const closed = picked + rng.int(10 * MINUTE, 4 * HOUR)
      const verdict: [string, string, string] = a.noise
        ? rng.chance(0.6)
          ? [
              'FalsePositive',
              'InaccurateData',
              rng.pick([
                'Bekende ruis, tuningticket staat open.',
                'Zelfde bron als gisteren. Zie tuningticket.',
                'Ruis, regel moet een exclusie krijgen.',
              ]),
            ]
          : [
              'BenignPositive',
              'SuspiciousButExpected',
              rng.pick(['Bekend, verwacht gedrag.', 'Gecontroleerd, verwacht.']),
            ]
        : rng.weighted([
            [
              [
                'BenignPositive',
                'SuspiciousButExpected',
                rng.pick([
                  'Gebruiker gebeld, bevestigd.',
                  'Verwacht gedrag, afgestemd met beheer.',
                  'Geplande actie, change aanwezig.',
                  'Eigen activiteit, bevestigd via Teams.',
                ]),
              ],
              60,
            ],
            [
              [
                'FalsePositive',
                'IncorrectAlertLogic',
                rng.pick(['Regel te breed, zie tuningticket.', 'Drempel te laag voor dit kanaal.']),
              ],
              15,
            ],
            [
              [
                'FalsePositive',
                'InaccurateData',
                'Tijdzone in de bron klopt niet, zie TIJD-notitie.',
              ],
              10,
            ],
            [
              [
                'Undetermined',
                '',
                rng.pick([
                  'Geen reactie van de gebruiker, geen verdere sporen.',
                  'Niet te herleiden, gesloten na 2 dagen zonder vervolg.',
                ]),
              ],
              15,
            ],
          ] as const)
      tracked.closedAt = closed
      tracked.rows.push({
        at: closed,
        row: this.inject('SecurityIncident', closed, {
          ...incident,
          Status: 'Closed',
          Owner: owner,
          LastModifiedTime: closed,
          ClosedTime: closed,
          ModifiedBy: analyst.upn,
          Classification: verdict[0],
          ClassificationReason: verdict[1],
          ClassificationComment: verdict[2],
          Comments: [
            {
              message: verdict[2],
              author: { name: analyst.displayName, email: analyst.email },
              createdTimeUtc: closed,
            },
          ],
          AdditionalData: {
            ...(incident.AdditionalData as Record<string, unknown>),
            commentsCount: 1,
          },
        }),
      })
    }
    if (a.noise && created >= this.shiftStart - 3 * HOUR) {
      this.truth.push({
        id: `rule-noise:${rule.id}:${incidentNumber}`,
        kind: 'rule-noise',
        title: `${rule.name} (incident ${incidentNumber})`,
        explanation: a.noise,
        pointers: [{ table: 'SecurityIncident', column: 'IncidentNumber', value: incidentNumber }],
        at: a.startTime,
      })
    }
  }

  private emitAlertRow(rule: Rule, a: RuleAlert, alertId: string, t: number): Row {
    return this.inject('SecurityAlert', t, {
      AlertName: rule.name,
      AlertSeverity: rule.severity,
      AlertType: rule.id,
      CompromisedEntity: a.compromisedEntity,
      Description: a.description ?? rule.description,
      DisplayName: rule.name,
      // Sentinel stores Entities and ExtendedProperties as JSON text; analysts open them with todynamic().
      Entities: JSON.stringify(
        a.entities.map((e, i) =>
          Object.fromEntries([
            ['$id', String(i + 2)],
            ...Object.entries(e).filter(([k]) => k !== '$id'),
          ]),
        ),
      ),
      // A provider alert (Identity Protection and the like) carries the provider's own fields, not a scheduled rule's.
      ExtendedProperties: JSON.stringify(
        a.provider
          ? {
              State: 'Active',
              'Detection Source': a.provider.productName,
              'Detection Timing Type': 'realtime',
              'Risk Level': rule.severity === 'High' ? 'high' : 'medium',
              'Request Id': alertId,
              ...(a.extended ?? {}),
            }
          : {
              Query: rule.query,
              'Query Period': rule.queryPeriod ?? '01:00:00',
              'Trigger Operator': 'GreaterThan',
              'Trigger Threshold': '0',
              'Search Query Results Overall Count': String(a.count ?? 1),
              'Analytic Rule Ids': `["${rule.ruleGuid}"]`,
              'Alert generation status': 'Full alert created',
              'Data Sources': `["${a.table}"]`,
              ...(a.extended ?? {}),
            },
      ),
      ProductName: a.provider?.productName ?? 'Azure Sentinel',
      ProviderName: a.provider?.providerName ?? 'ASI Scheduled Alerts',
      RemediationSteps: '',
      StartTime: a.startTime,
      EndTime: a.endTime,
      ProcessingEndTime: t,
      Status: 'New',
      SystemAlertId: alertId,
      Tactics: rule.tactics.join(', '),
      Techniques: rule.techniques.join(', '),
      VendorName: a.provider?.vendorName ?? 'Microsoft',
      VendorOriginalId: alertId,
      IsIncident: false,
      ConfidenceLevel: 'Unknown',
      ConfidenceScore: null,
    })
  }

  /** Add an alert to an existing incident: a new modification row now, and the later rows get the alert too. */
  private groupAlert(open: OpenIncident, alertId: string, a: RuleAlert, t: number): void {
    open.alertIds.push(alertId)
    const at = t + 2000
    const lastActivity = Math.max(open.base.LastActivityTime as number, a.endTime)
    const alertIds = [...open.alertIds]
    const withCount = (data: Value): Value => ({
      ...(data as Record<string, Value>),
      alertsCount: alertIds.length,
    })
    // Rows that describe a later state must include this alert as well.
    for (const r of open.rows) {
      if (r.at <= at) continue
      r.row.AlertIds = [...alertIds]
      r.row.LastActivityTime = lastActivity
      r.row.AdditionalData = withCount(r.row.AdditionalData)
    }
    open.base.AlertIds = alertIds
    open.base.LastActivityTime = lastActivity
    open.base.AdditionalData = withCount(open.base.AdditionalData)
    const mine = this.incidentChanges.get(open.incidentNumber)
    if (mine && Number(mine.TimeGenerated) > at) {
      // the analyst's later state must carry this alert too
      mine.AlertIds = [...alertIds]
      mine.LastActivityTime = lastActivity
      mine.AdditionalData = withCount(mine.AdditionalData)
    }
    const active = open.pickedAt !== null && at >= open.pickedAt
    // Build on what the analyst did (owner, status, severity, comments), not on
    // the state the generator last wrote.
    const state =
      mine && Number(mine.TimeGenerated) <= at
        ? {
            ...mine,
            AdditionalData: withCount(mine.AdditionalData),
          }
        : {
            ...open.base,
            Status: active ? 'Active' : 'New',
            Owner: active ? open.owner : open.base.Owner,
          }
    const row = this.inject('SecurityIncident', at, {
      ...state,
      AlertIds: [...alertIds],
      LastActivityTime: lastActivity,
      LastModifiedTime: at,
      ModifiedBy: 'Incident creation',
    })
    open.rows.push({ at, row })
  }
}

export interface TimingRule {
  table: string
  where: Record<string, string>
  timing: Partial<SourceTiming>
}

export interface Outage {
  table: string
  /** True event time window, UTC ms. */
  from: number
  to: number
  /** Only rows with these column values, for instance one host. */
  where?: Record<string, string>
}

/** Sentinel's default grouping window for alerts of one rule on one entity. */
const INCIDENT_GROUP_WINDOW = 5 * HOUR

interface OpenIncident {
  incidentNumber: number
  created: number
  closedAt: number | null
  pickedAt: number | null
  owner: Value | null
  alertIds: string[]
  /** The incident as created; later rows are derived from it. */
  base: Row
  rows: { at: number; row: Row }[]
  /** Rule and entity: where the next alert of the same kind would be grouped. */
  groupKey: string
}

function asIds(v: Value | undefined): string[] {
  return Array.isArray(v) ? v.map(String) : []
}

export { SCHEMA_BY_NAME }
