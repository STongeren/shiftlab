// Small deterministic helpers shared by the sources.
import { fnv1a, type Rng } from './rng'
import type { Employee, World } from './world'

/** Domain SID of the fictional forest, derived from the seed. */
export function domainSid(world: World): string {
  const a = fnv1a(`${world.seed}:sid:a`) % 2147483647
  const b = fnv1a(`${world.seed}:sid:b`) % 2147483647
  const c = fnv1a(`${world.seed}:sid:c`) % 2147483647
  return `S-1-5-21-${a}-${b}-${c}`
}

export function userSid(world: World, e: Employee): string {
  const index = Number(e.id.slice(1))
  return `${domainSid(world)}-${1100 + index}`
}

export function adminSid(world: World, e: Employee): string {
  const index = Number(e.id.slice(1))
  return `${domainSid(world)}-${50000 + index}`
}

/** Deterministic hash-shaped strings for a file name. Not real hashes, stable per name. */
const hashCache = new Map<string, string>()
export function fakeHash(name: string, length: 40 | 64 | 32): string {
  const key = `${length}:${name}`
  const hit = hashCache.get(key)
  if (hit) return hit
  let out = ''
  let i = 0
  while (out.length < length) out += fnv1a(`${name}:${i++}`).toString(16).padStart(8, '0')
  const v = out.slice(0, length)
  if (hashCache.size > 20000) hashCache.clear()
  hashCache.set(key, v)
  return v
}

export function hexId(n: number, width = 0): string {
  return `0x${n.toString(16).padStart(width, '0')}`
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}
export function escapeXml(s: string): string {
  return /[&<>"]/.test(s) ? s.replace(/[&<>"]/g, (c) => XML_ESCAPES[c]) : s
}

/** Sentinel Event.EventData for a Windows event: the raw EventData block. */
export function eventDataXml(fields: Record<string, string | number>): string {
  const inner = Object.entries(fields)
    .map(([k, v]) => `<Data Name="${k}">${escapeXml(String(v))}</Data>`)
    .join('')
  return `<DataItem type="System.XmlData" time="" sourceHealthServiceId=""><EventData xmlns="http://schemas.microsoft.com/win/2004/08/events/event">${inner}</EventData></DataItem>`
}

export const NETBIOS = 'NK'

export function fileNameOf(path: string): string {
  const i = path.lastIndexOf('\\')
  return i >= 0 ? path.slice(i + 1) : path
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf('\\')
  return i >= 0 ? path.slice(0, i) : ''
}

const SHORT: [RegExp, string[]][] = [
  [/\bmedewerker\b/g, ['mdw', 'medew.', 'mw']],
  [/\bwachtwoord\b/g, ['ww', 'pw', 'wachtwrd']],
  [/\btelefoon\b/g, ['tel', 'tel.']],
  [/\bnummer\b/g, ['nr', 'nr.', 'no.']],
  [/\bgeverifieerd\b/g, ['geverif.', 'verified', 'gecheckt']],
  [/\bBeller\b/g, ['Caller', 'Beller', 'bller']],
  [/\bbeller\b/g, ['caller', 'bellr']],
  [/\bsimkaart\b/g, ['sim', 'simkrt', 'SIM']],
  [/\bgeslaagd\b/g, ['ok', 'OK', 'gelukt']],
  [/\bingesteld\b/g, ['gezet', 'ingesteld', 'set']],
  [/\bverificatie\b/gi, ['verif', 'ID-check', 'verificatie']],
  [/\bbij de eerste aanmelding\b/g, ['bij 1e login', 'at first logon', 'bij eerste login']],
  [/\bbeveiligingsvragen\b/g, ['beveiligingsvr.', 'secu-vragen', 'security questions']],
]

/**
 * A note as an agent types it during a call: abbreviations, half English, a
 * typo, a missing full stop. The same text gives another note on another seed.
 * Names, numbers and ticket ids are left alone, so a search on them still works.
 */
export function scribble(rng: Rng, text: string): string {
  let out = text
  for (const [re, alts] of SHORT)
    out = out.replace(re, (m) => (rng.chance(0.6) ? rng.pick(alts) : m))
  // one typo in a plain lowercase word of six letters or more
  const words = [...out.matchAll(/\b[a-z]{6,}\b/g)]
  if (words.length && rng.chance(0.8)) {
    const w = rng.pick(words)
    const i = rng.int(1, w[0].length - 2)
    const typo = w[0].slice(0, i) + w[0][i + 1] + w[0][i] + w[0].slice(i + 2)
    out = out.slice(0, w.index) + typo + out.slice(w.index! + w[0].length)
  }
  if (rng.chance(0.5)) out = out.replace(/\.\s+/g, (m) => (rng.chance(0.4) ? ', ' : m))
  if (rng.chance(0.4)) out = out.replace(/\.$/, '')
  if (rng.chance(0.3)) out = out.charAt(0).toLowerCase() + out.slice(1)
  return out
}
