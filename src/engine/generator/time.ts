// Time: everything is stored in UTC milliseconds. Activity follows the Amsterdam
// clock. Every source has a clock skew and an ingestion delay, see docs/TIJD.md.
import type { Rng } from './rng'

export const HOUR = 3600_000
export const MINUTE = 60_000
export const DAY = 24 * HOUR
export const TIMEZONE = 'Europe/Amsterdam'

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE,
  hour: 'numeric',
  weekday: 'short',
  hour12: false,
})
const localCache = new Map<number, { hour: number; weekday: number }>()
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Local hour (0-23) and weekday (0 = Sunday) in Amsterdam, cached per hour bucket. */
export function localParts(ms: number): { hour: number; weekday: number } {
  const bucket = Math.floor(ms / HOUR)
  let v = localCache.get(bucket)
  if (!v) {
    const parts = fmt.formatToParts(bucket * HOUR)
    const hour = Number(parts.find((p) => p.type === 'hour')!.value) % 24
    const wd = parts.find((p) => p.type === 'weekday')!.value
    v = { hour, weekday: WEEKDAYS.indexOf(wd) }
    localCache.set(bucket, v)
  }
  return v
}

/** Office activity, 0 to about 1.3, by Amsterdam hour and weekday. */
export function officeActivity(ms: number): number {
  const { hour, weekday } = localParts(ms)
  const weekend = weekday === 0 || weekday === 6
  const curve = [
    0.04, 0.03, 0.03, 0.03, 0.04, 0.06, 0.15, 0.45, 0.8, 1.0, 1.0, 0.95, 0.7, 0.9, 0.95, 0.9, 0.7,
    0.4, 0.2, 0.12, 0.1, 0.08, 0.06, 0.05,
  ][hour]
  let v = curve
  if (weekend) v *= 0.15
  if (weekday === 1 && hour >= 8 && hour <= 11) v *= 1.3
  if (weekday === 5 && hour >= 15) v *= 0.7
  return v
}

/** Round-the-clock activity (SOC, NOC, servers): a floor plus a smaller office curve. */
export function opsActivity(ms: number): number {
  return 0.35 + 0.65 * officeActivity(ms)
}

/** Customer-facing activity (stores 9 to 18, phone 8 to 22, portal all day). */
export function customerActivity(
  ms: number,
  channel: 'store' | 'phone' | 'portal' | 'dealer',
): number {
  const { hour, weekday } = localParts(ms)
  const sunday = weekday === 0
  if (channel === 'store' || channel === 'dealer') {
    if (sunday || hour < 9 || hour >= 18) return 0
    return hour === 12 || hour === 13 ? 1.0 : hour >= 16 ? 0.9 : 0.7
  }
  if (channel === 'phone') {
    if (hour < 8 || hour >= 22) return 0
    return hour >= 9 && hour <= 11 ? 1.0 : hour >= 18 ? 0.5 : 0.8
  }
  return hour >= 7 && hour <= 23 ? (hour >= 18 && hour <= 21 ? 1.0 : 0.6) : 0.1
}

export interface SourceTiming {
  /** Fixed clock offset of the source in ms (positive = clock runs ahead). */
  skewMs: number
  /** Ingestion delay: mean and spread in ms. */
  delayMeanMs: number
  delaySdMs: number
}

/** Default timing per table. Deliberately not all equal: real estates never are. */
export const DEFAULT_TIMING: Record<string, SourceTiming> = {
  SecurityEvent: { skewMs: 0, delayMeanMs: 45_000, delaySdMs: 15_000 },
  Event: { skewMs: 0, delayMeanMs: 50_000, delaySdMs: 15_000 },
  SigninLogs: { skewMs: 0, delayMeanMs: 3 * MINUTE, delaySdMs: 60_000 },
  AADNonInteractiveUserSignInLogs: { skewMs: 0, delayMeanMs: 5 * MINUTE, delaySdMs: 90_000 },
  // Offline detections: TimeGenerated is when the detection is written, not when it happened.
  AADUserRiskEvents: { skewMs: 0, delayMeanMs: 4 * MINUTE, delaySdMs: 60_000 },
  EmailEvents: { skewMs: 0, delayMeanMs: 4 * MINUTE, delaySdMs: 90_000 },
  EmailUrlInfo: { skewMs: 0, delayMeanMs: 4 * MINUTE, delaySdMs: 90_000 },
  UrlClickEvents: { skewMs: 0, delayMeanMs: 5 * MINUTE, delaySdMs: 90_000 },
  EmailPostDeliveryEvents: { skewMs: 0, delayMeanMs: 5 * MINUTE, delaySdMs: 90_000 },
  // The unified audit log is slow: half an hour is normal, more happens.
  OfficeActivity: { skewMs: 0, delayMeanMs: 35 * MINUTE, delaySdMs: 12 * MINUTE },
  // Entra audit events usually land within minutes; Graph activity takes a little longer.
  AuditLogs: { skewMs: 0, delayMeanMs: 6 * MINUTE, delaySdMs: 2 * MINUTE },
  MicrosoftGraphActivityLogs: { skewMs: 0, delayMeanMs: 9 * MINUTE, delaySdMs: 3 * MINUTE },
  DnsEvents: { skewMs: -8_000, delayMeanMs: 2 * MINUTE, delaySdMs: 30_000 },
  CommonSecurityLog: { skewMs: 133_000, delayMeanMs: 90_000, delaySdMs: 30_000 },
  Syslog: { skewMs: 2_000, delayMeanMs: 60_000, delaySdMs: 20_000 },
  DeviceProcessEvents: { skewMs: 0, delayMeanMs: 2 * MINUTE, delaySdMs: 40_000 },
  DeviceNetworkEvents: { skewMs: 0, delayMeanMs: 2 * MINUTE, delaySdMs: 40_000 },
  DeviceLogonEvents: { skewMs: 0, delayMeanMs: 2 * MINUTE, delaySdMs: 40_000 },
  SecurityAlert: { skewMs: 0, delayMeanMs: 30_000, delaySdMs: 10_000 },
  SecurityIncident: { skewMs: 0, delayMeanMs: 30_000, delaySdMs: 10_000 },
  CrmAudit_CL: { skewMs: 0, delayMeanMs: 10 * MINUTE, delaySdMs: 3 * MINUTE },
  SimChange_CL: { skewMs: 41_000, delayMeanMs: 15 * MINUTE, delaySdMs: 5 * MINUTE },
  PortalLogin_CL: { skewMs: 0, delayMeanMs: 5 * MINUTE, delaySdMs: 60_000 },
  ServiceDesk_CL: { skewMs: 0, delayMeanMs: 10 * MINUTE, delaySdMs: 3 * MINUTE },
}

/** Apply skew and compute the ingestion time for an event that truly happened at `eventMs`. */
export function stamp(
  rng: Rng,
  timing: SourceTiming,
  eventMs: number,
): { TimeGenerated: number; _IngestionTime: number } {
  const TimeGenerated = Math.round(eventMs + timing.skewMs)
  const delay = Math.max(1000, rng.normal(timing.delayMeanMs, timing.delaySdMs))
  return { TimeGenerated, _IngestionTime: Math.round(eventMs + delay) }
}

export function iso(ms: number): string {
  return new Date(ms).toISOString()
}

/** Spread `count` event times uniformly over one hour bucket, sorted. */
export function timesInHour(rng: Rng, hourStart: number, count: number): number[] {
  const out: number[] = new Array(count)
  for (let i = 0; i < count; i++) out[i] = hourStart + Math.floor(rng.next() * HOUR)
  return out.sort((a, b) => a - b)
}
