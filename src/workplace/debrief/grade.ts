// Glue between the store and the grader, plus the local storage for
// "vorige keer" and the (off by default) dossier. See docs/PRIVACY.md.
import { deriveState } from '../../engine/state'
import { grade, summarize, type Grade, type RunSummary } from '../../engine/grader'
import { currentIncidents, incidentEntities } from '../incidents'
import { localClock } from '../../engine/clock'
import type { WorkplaceState } from '../store'

export function fieldsOf(st: WorkplaceState): Record<string, string> {
  const out: Record<string, string> = {}
  const t = st.ticket
  for (const k of ['who', 'what', 'when', 'where', 'impact', 'nextStep'] as const)
    out[`ticket.${k}`] = t[k]
  const h = st.handover
  for (const k of ['open', 'done', 'pending', 'first'] as const) out[`handover.${k}`] = h[k]
  const esc = [...st.journal].reverse().find((a) => a.kind === 'chat.escalate')
  const action = esc?.detail?.action as { text?: string } | undefined
  out.escalation = action?.text ?? (typeof esc?.detail?.text === 'string' ? esc.detail.text : '')
  for (const [form, v] of Object.entries(st.notifications))
    for (const [k, val] of Object.entries(v as Record<string, unknown>))
      out[`notify.${form}.${k}`] = typeof val === 'string' ? val : val === null ? '' : String(val)
  return out
}

export function gradeFromStore(st: WorkplaceState): Grade | null {
  const s = st.session
  if (!s || !s.run) return null
  const now = st.clock.now
  const incidents = currentIncidents(s.dataset, now).map((i) => ({
    number: i.number,
    title: i.title,
    severity: i.severity,
    createdTime: i.created,
    ownedBefore: !!i.ownerUpn && i.ownerUpn !== s.player.upn,
  }))
  const g = grade({
    shift: s.run.shift,
    level: s.run.level,
    shiftStart: s.options.shiftStart,
    shiftEnd: s.dataset.shiftEnd,
    now,
    journal: st.journal,
    state: deriveState(st.journal),
    fields: fieldsOf(st),
    notifications: {
      cbwEarly: {
        submittedAt: st.notifications.cbwEarly.submittedAt,
        awareAt: st.notifications.cbwEarly.awareAt,
      },
      cbw72: { submittedAt: st.notifications.cbw72.submittedAt },
      avg: { submittedAt: st.notifications.avg.submittedAt, awareAt: st.notifications.avg.awareAt },
    },
    incidents,
    flags: [...s.run.flags],
  })
  const facts: IncidentFact[] = currentIncidents(s.dataset, now).map((i) => ({
    number: i.number,
    title: i.title,
    first: i.first,
    accounts: incidentEntities(s.dataset, i, now)
      .filter((e) => e.type === 'account')
      .map((e) => e.value),
  }))
  return { ...g, fields: g.fields.map((f) => ({ ...f, senior: withRunFacts(f.senior, facts) })) }
}

/** What the debrief knows about an incident of this run, to fill a senior example. */
export interface IncidentFact {
  number: number
  title: string
  first?: number
  accounts?: string[]
}

/**
 * A senior example names the facts of this run, and those differ per seed.
 * {nr:part of the title} becomes the incident number, {account:...} the first
 * account in it, {first:...} its first activity as "00:12 UTC (01:12 lokaal)".
 */
export function withRunFacts(text: string, incidents: IncidentFact[]): string {
  const byTitle = (part: string) =>
    [...incidents]
      .sort((a, b) => a.number - b.number)
      .find((i) => i.title.toLowerCase().includes(part.toLowerCase()))
  return text.replace(/\{(nr|account|first):([^}]+)\}/g, (_m, kind: string, part: string) => {
    const hit = byTitle(part)
    if (kind === 'nr') return hit ? String(hit.number) : '(nummer)'
    if (kind === 'account')
      return hit?.accounts?.[0]?.split('@')[0] ?? 'het account uit het incident'
    if (!hit?.first) return 'de eerste activiteit'
    const utc = new Date(hit.first).toISOString().slice(11, 16)
    return `${utc} UTC (${localClock(hit.first, false)} lokaal)`
  })
}

const store = () => (typeof localStorage === 'undefined' ? null : localStorage)

export function lastKey(shift: string, level: string): string {
  return `shiftlab.last.${shift}.${level}`
}

export function loadPrevious(shift: string, level: string): RunSummary | null {
  const raw = store()?.getItem(lastKey(shift, level))
  if (!raw) return null
  try {
    return JSON.parse(raw) as RunSummary
  } catch {
    return null
  }
}

export function saveLast(summary: RunSummary): void {
  store()?.setItem(lastKey(summary.shift, summary.level), JSON.stringify(summary))
}

export interface DossierEntry extends RunSummary {
  player: string
  note: string
}

export function dossierKey(player: string): string {
  return `shiftlab.dossier.${player.trim().toLowerCase()}`
}

export function loadDossier(player: string): DossierEntry[] {
  const raw = store()?.getItem(dossierKey(player))
  if (!raw) return []
  try {
    return JSON.parse(raw) as DossierEntry[]
  } catch {
    return []
  }
}

export function appendDossier(entry: DossierEntry): void {
  const list = loadDossier(entry.player)
  list.push(entry)
  store()?.setItem(dossierKey(entry.player), JSON.stringify(list))
}

export function clearDossier(player: string): void {
  store()?.removeItem(dossierKey(player))
}

export function summaryOf(st: WorkplaceState, g: Grade): RunSummary {
  const s = st.session!
  return summarize(g, {
    shift: s.run!.shift.meta.id,
    level: s.run!.level,
    seed: s.options.seed,
    at: Date.now(),
    resolution: st.resolution,
  })
}
