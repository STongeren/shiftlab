// Read incidents and alerts the way the portal does: the latest SecurityIncident
// row per IncidentNumber that is visible at simulation time, plus the alerts and
// the rule behind each alert. Player changes are new rows, never edits.
import { ALL_RULES, type Dataset, type Row, type Rule, HOUR, MINUTE } from '../engine/generator'
import type { Player } from './model'

export interface IncidentComment {
  at: number
  author: string
  text: string
}

export interface IncidentView {
  number: number
  id: string
  title: string
  description: string
  severity: string
  status: string
  owner: string
  ownerUpn: string
  alertIds: string[]
  alertCount: number
  tactics: string[]
  techniques: string[]
  first: number
  last: number
  created: number
  modified: number
  closed: number | null
  classification: string
  reason: string
  comment: string
  comments: IncidentComment[]
  labels: string[]
  ruleIds: string[]
  row: Row
}

export interface Entity {
  type: string
  label: string
  value: string
  raw: Record<string, unknown>
}

const RULE_BY_GUID = new Map<string, Rule>(ALL_RULES.map((r) => [r.ruleGuid, r]))
const RULE_BY_NAME = new Map<string, Rule>(ALL_RULES.map((r) => [r.name, r]))

/** What the trainee should be able to read about a rule: how it fires. */
export const RULE_NOTES: Record<string, { threshold: string; schedule: string }> = {
  'NK-001': {
    threshold: 'Elke geslaagde aanmelding (ResultType 0) met een Location buiten de EU-lijst.',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur. Alerts per gebruiker gegroepeerd.',
  },
  'NK-002': {
    threshold:
      '5 of meer mislukte wachtwoorden (50126) van hetzelfde IP in 90 minuten, daarna een geslaagde aanmelding van datzelfde IP.',
    schedule: 'Elke 5 minuten, terugkijkend 90 minuten.',
  },
  'NK-003': {
    threshold:
      '20 of meer 4625-gebeurtenissen van een bron-IP in 1 uur, loopback en lege IPs uitgesloten.',
    schedule: 'Elke 10 minuten, terugkijkend 1 uur.',
  },
  'NK-004': {
    threshold: 'Elke 7045 (nieuwe service) op een computer die niet met WS- begint.',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur.',
  },
  'NK-005': {
    threshold: 'Elke 4688 op een dc-* host met een proces buiten de lijst van 18 bekende namen.',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur.',
  },
  'NK-006': {
    threshold: 'Elke SimSwap via winkel of dealer voor 09:00, na 18:00 of op zondag (lokale tijd).',
    schedule: 'Elk uur, terugkijkend 1 uur.',
  },
  'NK-007': {
    threshold: '4 of meer SimSwaps door dezelfde AgentId in 1 uur; SYSTEM-PORTAL uitgesloten.',
    schedule: 'Elk uur, terugkijkend 1 uur.',
  },
  'NK-008': {
    threshold:
      'Elke mail met ThreatTypes Phish die toch met DeliveryAction Delivered is afgeleverd.',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur. Per ontvanger een alert.',
  },
  'NK-009': {
    threshold: '40 of meer NXDOMAIN-antwoorden (Name Error) voor een ClientIP in 1 uur.',
    schedule: 'Elke 15 minuten, terugkijkend 1 uur.',
  },
  'NK-010': {
    threshold:
      'Elke RDP-aanmelding (4624, LogonType 10) van een adm-* account tussen 22:00 en 06:00 of in het weekend.',
    schedule: 'Elke 15 minuten, terugkijkend 1 uur.',
  },
  'NK-011': {
    threshold: 'Elke 4740 (account vergrendeld).',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur.',
  },
  'NK-012': {
    threshold: 'Inkomende mail met het eigen domein als afzender en CompAuth fail.',
    schedule: 'Elke 5 minuten, terugkijkend 1 uur.',
  },
}

export function ruleByGuid(guid: string): Rule | undefined {
  return RULE_BY_GUID.get(guid)
}

export function ruleForAlert(alert: Row): Rule | undefined {
  return RULE_BY_NAME.get(String(alert.AlertName ?? ''))
}

export function ruleGuidFromResourceId(id: string): string {
  const i = id.lastIndexOf('/')
  return i >= 0 ? id.slice(i + 1) : id
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)) : []
}

function toView(row: Row): IncidentView {
  const owner = (row.Owner ?? {}) as Record<string, unknown>
  const add = (row.AdditionalData ?? {}) as Record<string, unknown>
  const comments = Array.isArray(row.Comments)
    ? (row.Comments as Record<string, unknown>[]).map((c) => ({
        at: Number(c.createdTimeUtc ?? 0),
        author: String(((c.author ?? {}) as Record<string, unknown>).name ?? ''),
        text: String(c.message ?? ''),
      }))
    : []
  const alertIds = asStringArray(row.AlertIds)
  return {
    number: Number(row.IncidentNumber),
    id: String(row.IncidentName ?? ''),
    title: String(row.Title ?? ''),
    description: String(row.Description ?? ''),
    severity: String(row.Severity ?? ''),
    status: String(row.Status ?? ''),
    owner: owner.assignedTo ? String(owner.assignedTo) : '',
    ownerUpn: owner.userPrincipalName ? String(owner.userPrincipalName) : '',
    alertIds,
    alertCount: Number(add.alertsCount ?? alertIds.length),
    tactics: asStringArray(add.tactics),
    techniques: asStringArray(add.techniques),
    first: Number(row.FirstActivityTime ?? 0),
    last: Number(row.LastActivityTime ?? 0),
    created: Number(row.CreatedTime ?? 0),
    modified: Number(row.LastModifiedTime ?? 0),
    closed: typeof row.ClosedTime === 'number' ? row.ClosedTime : null,
    classification: String(row.Classification ?? ''),
    reason: String(row.ClassificationReason ?? ''),
    comment: String(row.ClassificationComment ?? ''),
    comments,
    labels: Array.isArray(row.Labels)
      ? (row.Labels as Record<string, unknown>[]).map((l) =>
          typeof l === 'string' ? l : String(l.labelName ?? ''),
        )
      : [],
    ruleIds: asStringArray(row.RelatedAnalyticRuleIds).map(ruleGuidFromResourceId),
    row,
  }
}

// Per dataset, so a new shift never sees the last one's queue, and an ended shift's data can go.
const cache = new WeakMap<Dataset, { key: string; value: IncidentView[] }>()

/** Latest state of every incident visible at `now`, newest first. Cached per table length and 5 s of sim time. */
export function currentIncidents(ds: Dataset, now: number): IncidentView[] {
  const table = ds.table('SecurityIncident')
  const key = `${table.length}:${Math.floor(now / 5000)}`
  const hit = cache.get(ds)
  if (hit && hit.key === key) return hit.value
  const latest = new Map<number, Row>()
  for (const r of table.window(ds.rangeStart, now + 1, now)) {
    const n = Number(r.IncidentNumber)
    const prev = latest.get(n)
    if (!prev || Number(prev.LastModifiedTime) <= Number(r.LastModifiedTime)) latest.set(n, r)
  }
  const value = [...latest.values()].map(toView).sort((a, b) => b.created - a.created)
  cache.set(ds, { key, value })
  return value
}

/** The focused incident if it is still open, for forms that should start on it. */
export function focusedOpen(
  focus: number | null,
  incidents: Pick<IncidentView, 'number' | 'status'>[],
): number | '' {
  if (focus === null) return ''
  return incidents.some((i) => i.number === focus && i.status !== 'Closed') ? focus : ''
}

export function incidentByNumber(ds: Dataset, now: number, n: number): IncidentView | undefined {
  return currentIncidents(ds, now).find((i) => i.number === n)
}

export function alertsOf(ds: Dataset, inc: IncidentView, now: number): Row[] {
  const table = ds.table('SecurityAlert')
  const ids = new Set(inc.alertIds)
  return table
    .window(ds.rangeStart, now + 1, now)
    .filter((r) => ids.has(String(r.SystemAlertId)))
    .sort((a, b) => Number(a.StartTime) - Number(b.StartTime))
}

export function parseEntities(alert: Row): Entity[] {
  const raw = alert.Entities
  let list: unknown
  try {
    list = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list.map((e) => {
    const o = e as Record<string, unknown>
    const type = String(o.Type ?? '')
    let value = ''
    let label = type
    switch (type) {
      case 'account':
        value = o.UPNSuffix ? `${o.Name}@${o.UPNSuffix}` : String(o.Name ?? '')
        label = 'Account'
        break
      case 'ip':
        value = String(o.Address ?? '')
        label = 'IP'
        break
      case 'host':
        value = o.DnsDomain ? `${o.HostName}.${o.DnsDomain}` : String(o.HostName ?? '')
        label = 'Host'
        break
      case 'mailbox':
        value = String(o.MailboxPrimaryAddress ?? '')
        label = 'Mailbox'
        break
      case 'url':
        value = String(o.Url ?? '')
        label = 'URL'
        break
      case 'mailmessage':
        value = String(o.Subject ?? o.NetworkMessageId ?? '')
        label = 'Mail'
        break
      case 'process': {
        const img = o.ImageFile as Record<string, unknown> | undefined
        value = String(o.CommandLine ?? img?.Name ?? o.ProcessId ?? '')
        label = 'Proces'
        break
      }
      case 'cloud-application':
        value = String(o.Name ?? o.AppId ?? '')
        label = 'App'
        break
      case 'file':
        value = String(o.Name ?? '')
        label = 'Bestand'
        break
      case 'registry-key':
        value = [o.Hive, o.Key].filter(Boolean).join('\\')
        label = 'Registersleutel'
        break
      default:
        // never a raw JSON blob in a chip: the type is enough when nothing else is known
        value = String(o.Name ?? o.Value ?? o.Address ?? o.Url ?? type)
    }
    return { type, label, value, raw: o }
  })
}

export function parseExtended(alert: Row): [string, string][] {
  const raw = alert.ExtendedProperties
  try {
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (o && typeof o === 'object' && !Array.isArray(o))
      return Object.entries(o as Record<string, unknown>).map(([k, v]) => [k, String(v)])
  } catch {
    // not JSON: show the text itself
  }
  return raw ? [['ExtendedProperties', String(raw)]] : []
}

/** Entities of an incident, deduplicated across its alerts. */
export function incidentEntities(ds: Dataset, inc: IncidentView, now: number): Entity[] {
  const seen = new Set<string>()
  const out: Entity[] = []
  for (const a of alertsOf(ds, inc, now))
    for (const e of parseEntities(a)) {
      const k = `${e.type}:${e.value}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(e)
    }
  return out
}

/** SOC service levels: time to pick up (New to Active) and time to resolve, per severity. */
export const SLA: Record<string, { triage: number; resolve: number }> = {
  High: { triage: 15 * MINUTE, resolve: 4 * HOUR },
  Medium: { triage: 30 * MINUTE, resolve: 8 * HOUR },
  Low: { triage: 60 * MINUTE, resolve: 24 * HOUR },
  Informational: { triage: 4 * HOUR, resolve: 72 * HOUR },
}

export interface SlaState {
  phase: 'triage' | 'resolve' | 'done'
  due: number
  left: number
  breached: boolean
}

export function slaOf(inc: IncidentView, now: number): SlaState {
  const s = SLA[inc.severity] ?? SLA.Low
  if (inc.status === 'Closed')
    return { phase: 'done', due: inc.closed ?? now, left: 0, breached: false }
  if (inc.status === 'New') {
    const due = inc.created + s.triage
    return { phase: 'triage', due, left: due - now, breached: due < now }
  }
  const due = inc.created + s.resolve
  return { phase: 'resolve', due, left: due - now, breached: due < now }
}

export const SEVERITY_ORDER: Record<string, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
  Informational: 3,
}

export interface IncidentPatch {
  status?: string
  severity?: string
  owner?: Player | null
  classification?: string
  reason?: string
  comment?: string
  addComment?: string
  labels?: string[]
}

/** Write a new SecurityIncident row, the way the portal does on every change. */
export function patchIncident(
  ds: Dataset,
  inc: IncidentView,
  now: number,
  patch: IncidentPatch,
  by: Player,
): Row {
  const base = { ...inc.row }
  // With the clock paused, assign and close share a millisecond. The queue and
  // arg_max both take the row written last on a tie, so the close wins.
  const row: Row = {
    ...base,
    TimeGenerated: now,
    _IngestionTime: now,
    LastModifiedTime: now,
    ModifiedBy: by.upn,
  }
  if (patch.status) row.Status = patch.status
  if (patch.severity) row.Severity = patch.severity
  if (patch.owner !== undefined)
    row.Owner = patch.owner
      ? {
          objectId: patch.owner.objectId,
          email: patch.owner.email,
          assignedTo: patch.owner.name,
          userPrincipalName: patch.owner.upn,
        }
      : { objectId: null, email: null, assignedTo: null, userPrincipalName: null }
  if (patch.classification !== undefined) row.Classification = patch.classification
  if (patch.reason !== undefined) row.ClassificationReason = patch.reason
  if (patch.comment !== undefined) row.ClassificationComment = patch.comment
  if (patch.labels) row.Labels = patch.labels.map((l) => ({ labelName: l, labelType: 'User' }))
  if (patch.status === 'Closed') row.ClosedTime = now
  if (patch.addComment) {
    const existing = Array.isArray(base.Comments) ? (base.Comments as Row[]) : []
    row.Comments = [
      ...existing,
      {
        message: patch.addComment,
        author: {
          name: by.name,
          email: by.email,
          userPrincipalName: by.upn,
          objectId: by.objectId,
        },
        createdTimeUtc: now,
      },
    ]
    const add = { ...((base.AdditionalData as Record<string, unknown>) ?? {}) }
    add.commentsCount = Number(add.commentsCount ?? 0) + 1
    row.AdditionalData = add as Row
  }
  return ds.injectRaw('SecurityIncident', row)
}

/** Sentinel's classification reasons per classification. */
export const CLASSIFICATION_REASONS: Record<string, { value: string; label: string }[]> = {
  TruePositive: [{ value: 'SuspiciousActivity', label: 'Suspicious activity' }],
  BenignPositive: [{ value: 'SuspiciousButExpected', label: 'Suspicious but expected' }],
  FalsePositive: [
    { value: 'IncorrectAlertLogic', label: 'Incorrect alert logic' },
    { value: 'InaccurateData', label: 'Inaccurate data' },
  ],
}

/** All alerts that name an entity value, for entity pages. */
export function alertsMentioning(ds: Dataset, value: string, now: number): Row[] {
  const needle = value.toLowerCase()
  return ds
    .table('SecurityAlert')
    .window(ds.rangeStart, now + 1, now)
    .filter(
      (r) =>
        String(r.Entities ?? '')
          .toLowerCase()
          .includes(needle) || String(r.CompromisedEntity ?? '').toLowerCase() === needle,
    )
}

/** Incidents that contain an alert id. */
export function incidentsForAlerts(
  ds: Dataset,
  alertIds: Set<string>,
  now: number,
): IncidentView[] {
  return currentIncidents(ds, now).filter((i) => i.alertIds.some((a) => alertIds.has(a)))
}
