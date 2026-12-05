// The SOC mailbox for a shift: handover from the night, internal notices,
// user reports forwarded by the servicedesk, and external CERT traffic.
// Every mail carries full headers. The phishing itself comes with a shift
// (MP6); this file only produces the background.
import { Rng, type World, MINUTE, HOUR, iso } from '../engine/generator'
import type { Mail, MailKind } from './model'
import { shiftPart, type Roster } from './colleagues'
import type { IncidentView } from './incidents'
import { localClock } from '../engine/clock'

/**
 * What the outgoing analyst says about an incident older than their own shift:
 * nobody picked it up, and an honest handover says so instead of listing it as new.
 */
export function backlog(created: number, shiftStart: number): string {
  const hours = (shiftStart - created) / HOUR
  if (hours < 8) return ''
  if (hours < 24)
    return `, ligt er al sinds ${localClock(created, false)}; niemand is eraan toegekomen`
  const days = Math.floor(hours / 24)
  return `, ligt er al ${days} ${days === 1 ? 'dag' : 'dagen'}; niemand is eraan toegekomen`
}

const SOC = 'soc@noordkabel.example'

function rfcDate(ms: number): string {
  return new Date(ms).toUTCString().replace('GMT', '+0000')
}

export interface HeaderInput {
  from: string
  to: string[]
  cc?: string[]
  subject: string
  at: number
  messageId: string
  returnPath?: string
  senderIp: string
  senderHost: string
  spf?: 'pass' | 'fail' | 'softfail' | 'none'
  dkim?: 'pass' | 'fail' | 'none'
  dmarc?: 'pass' | 'fail' | 'none' | 'bestguesspass'
  internal?: boolean
  inReplyTo?: string
  contentType?: string
}

export function buildHeaders(h: HeaderInput): string {
  const domain = h.from.split('@')[1] ?? 'example'
  const lines: string[] = []
  const t0 = h.at - 2 * 60_000
  if (h.internal) {
    lines.push(
      `Received: from MX1-UTR.nk.example (10.20.8.21) by MBX3-UTR.nk.example (10.20.8.42) with Microsoft SMTP Server (TLS1.2) id 15.2.1544.9; ${rfcDate(h.at)}`,
      `Received: from ${h.senderHost} (${h.senderIp}) by MX1-UTR.nk.example (10.20.8.21) with Microsoft SMTP Server id 15.2.1544.9; ${rfcDate(t0 + 60_000)}`,
    )
  } else {
    lines.push(
      `Received: from MX1-UTR.nk.example (10.20.8.21) by MBX3-UTR.nk.example (10.20.8.42) with Microsoft SMTP Server (TLS1.2) id 15.2.1544.9; ${rfcDate(h.at)}`,
      `Received: from mx-01.nk.example (10.30.1.25) by MX1-UTR.nk.example (10.20.8.21) with ESMTPS id 4R2k1x3Vz; ${rfcDate(t0 + 90_000)}`,
      `Received: from ${h.senderHost} (${h.senderHost} [${h.senderIp}]) by mx-01.nk.example (Postfix) with ESMTPS id 9F3C2A11B for <${h.to[0]}>; ${rfcDate(t0)}`,
    )
  }
  const spf = h.spf ?? 'pass'
  const dkim = h.dkim ?? 'pass'
  const dmarc = h.dmarc ?? 'pass'
  lines.push(
    `Authentication-Results: mx-01.nk.example; spf=${spf} (sender IP is ${h.senderIp}) smtp.mailfrom=${h.returnPath ?? h.from}; dkim=${dkim} (signature verified) header.d=${domain}; dmarc=${dmarc} action=none header.from=${domain}; compauth=${dmarc === 'pass' || dmarc === 'bestguesspass' || h.internal ? 'pass' : 'fail'} reason=${h.internal || dmarc === 'bestguesspass' ? '109' : dmarc === 'pass' ? '100' : '001'}`,
    `Return-Path: <${h.returnPath ?? h.from}>`,
    `From: ${h.from}`,
    `To: ${h.to.join(', ')}`,
  )
  if (h.cc && h.cc.length) lines.push(`Cc: ${h.cc.join(', ')}`)
  // Date is the sender's clock at sending: before the first Received hop, never after delivery
  const sent = h.internal ? t0 + 55_000 : t0 - 20_000
  lines.push(`Subject: ${h.subject}`, `Date: ${rfcDate(sent)}`, `Message-ID: <${h.messageId}>`)
  if (h.inReplyTo) lines.push(`In-Reply-To: <${h.inReplyTo}>`, `References: <${h.inReplyTo}>`)
  lines.push(
    `MIME-Version: 1.0`,
    `Content-Type: ${h.contentType ?? 'text/plain; charset="utf-8"'}`,
    `X-MS-Exchange-Organization-SCL: ${h.internal ? '-1' : dmarc === 'pass' || dmarc === 'bestguesspass' ? '1' : '5'}`,
    `X-MS-Exchange-Organization-AuthAs: ${h.internal ? 'Internal' : 'Anonymous'}`,
    `X-Originating-IP: [${h.senderIp}]`,
  )
  return lines.join('\n')
}

let counter = 0
export function mailId(prefix = 'm'): string {
  counter++
  return `${prefix}-${Date.now().toString(36)}-${counter}`
}

export interface MailSeed {
  at: number
  kind: MailKind
  from: string
  fromName: string
  to?: string[]
  cc?: string[]
  subject: string
  body: string
  headers: Partial<HeaderInput>
  attachments?: { name: string; size: string }[]
}

export function makeMail(s: MailSeed): Mail {
  const id = mailId()
  const to = s.to ?? [SOC]
  return {
    id,
    at: s.at,
    folder: 'inbox',
    kind: s.kind,
    from: s.from,
    fromName: s.fromName,
    to,
    cc: s.cc ?? [],
    subject: s.subject,
    body: s.body,
    headers: buildHeaders({
      from: s.from,
      to,
      cc: s.cc,
      subject: s.subject,
      at: s.at,
      messageId: `${id}@${s.from.split('@')[1]}`,
      senderIp: '10.20.8.41',
      senderHost: 'MBX2-UTR.nk.example',
      internal: true,
      ...s.headers,
    }),
    read: false,
    attachments: s.attachments ?? [],
    inReplyTo: null,
  }
}

export function seedMailbox(
  world: World,
  roster: Roster,
  seed: string,
  shiftStart: number,
  openIncidents: IncidentView[],
): Mail[] {
  const rng = new Rng(`${seed}:mail`)
  const h = (x: number) => shiftStart + x * HOUR
  const pick = <T>(arr: T[]) => rng.pick(arr)
  const emp = (dept: string) => pick(world.employees.filter((e) => e.department === dept))
  const hr = emp('HR')
  const it = emp('IT')
  const reporter = emp('Sales')
  const reporter2 = emp('Finance')
  const outgoing = roster.outgoing
  const { previous } = shiftPart(shiftStart)
  const mood = {
    nachtdienst: 'Rustige nacht.',
    ochtenddienst: 'Rustige ochtend.',
    dagdienst: 'Rustige dag.',
    avonddienst: 'Rustige avond.',
  }[previous]
  const open = openIncidents
    .filter((i) => i.status !== 'Closed')
    .slice(0, 6)
    .map(
      (i) =>
        `- ${i.number} ${i.title} (${i.severity}, ${i.status}${i.owner ? `, ${i.owner}` : ''})${backlog(i.created, shiftStart)}`,
    )
    .join('\n')
  const date = iso(shiftStart).slice(0, 10)

  const mails: Mail[] = [
    makeMail({
      at: h(-0.6),
      kind: 'internal',
      from: outgoing.upn,
      fromName: outgoing.name,
      cc: [roster.lead.upn],
      subject: `Overdracht ${previous} ${date}`,
      body: `Hoi,

${mood} Wat open staat:
${open || '- niets'}

Verder: de DNS-tuning voor LNX-MON01 (monitoring op afgevoerde hostnamen) staat nog in het tuningticket (TUN-118). De regel "Excessive NXDOMAIN" gaat daar nog een paar keer op afgaan tot die exclusie erin zit.

Koffieautomaat op 2 doet het weer.

Groet,
${outgoing.name}`,
      headers: { senderHost: 'MBX2-UTR.nk.example', senderIp: '10.20.8.41' },
    }),
    makeMail({
      at: h(-14),
      kind: 'notice',
      from: hr.upn,
      fromName: hr.displayName,
      to: ['medewerkers@noordkabel.example'],
      subject: 'Parkeergarage Utrecht: nieuwe toegangspassen vanaf maandag',
      body: `Beste collega's,

Vanaf maandag werken de oude parkeerpassen niet meer. Haal je nieuwe pas op bij de receptie, neem je medewerkerspas mee.

Met vriendelijke groet,
${hr.displayName}
HR`,
      headers: { senderHost: 'MBX1-UTR.nk.example', senderIp: '10.20.8.40' },
    }),
    makeMail({
      at: h(-20),
      kind: 'notice',
      from: it.upn,
      fromName: it.displayName,
      to: ['medewerkers@noordkabel.example'],
      subject: 'Gepland onderhoud VPN-gateway Rotterdam, zaterdag 02:00-04:00',
      body: `Zaterdagnacht is de VPN-gateway in Rotterdam twee uur niet beschikbaar voor firmware-onderhoud. Thuiswerkers worden automatisch via Utrecht verbonden. Je merkt er normaal niets van, behalve dat je één keer opnieuw moet aanmelden.

Change: CHG-26-1176
Vragen: servicedesk, toestel 2000.

${it.displayName}
IT Infrastructuur`,
      headers: { senderHost: 'MBX1-UTR.nk.example', senderIp: '10.20.8.40' },
    }),
    makeMail({
      at: h(1.4),
      kind: 'user-report',
      from: roster.servicedesk[0].upn,
      fromName: roster.servicedesk[0].name,
      subject: `FW: Vreemde mail over factuur (ticket SD-${rng.int(40000, 49999)})`,
      body: `Hoi SOC,

Doorgestuurd op verzoek van ${reporter.displayName} (${reporter.department}). De melder vertrouwde het niet en heeft nergens op geklikt. Mail staat hieronder, originele headers in de bijlage.

Groet,
${roster.servicedesk[0].name}
Servicedesk

-----Oorspronkelijk bericht-----
Van: Facturatie <billing@invoice-portal-eu.example>
Verzonden: ${iso(h(0.9)).slice(0, 16).replace('T', ' ')}
Aan: ${reporter.email}
Onderwerp: Openstaande factuur 2026-11-0871

Geachte heer/mevrouw,

Uw factuur staat nog open. Bekijk de factuur via onderstaande link en voorkom een aanmaning.

https://invoice-portal-eu.example/view/2026-11-0871

Met vriendelijke groet,
Afdeling Facturatie`,
      attachments: [{ name: 'original.eml', size: '11 kB' }],
      headers: { senderHost: 'MBX3-UTR.nk.example', senderIp: '10.20.8.42' },
    }),
    makeMail({
      at: h(2.6),
      kind: 'external',
      from: 'csirt@partner-telecom.example',
      fromName: 'Partner Telecom CSIRT',
      cc: ['cert@noordkabel.example'],
      subject: 'TLP:AMBER - Credential phishing campaign targeting telecom staff (IOCs attached)',
      body: `Dear colleagues,

Since Monday we observe a credential phishing campaign aimed at employees of European telecom operators. Lure: an "invoice portal" or "HR document" page that mirrors the Microsoft sign-in dialog and relays the password and the MFA code in real time.

Indicators (also in the attached CSV):
- invoice-portal-eu.example
- hr-docs-secure.example
- 198.51.100.77
- 203.0.113.140

Recommended actions: block the domains on the proxy and mail gateway, hunt UrlClickEvents and SigninLogs for the last seven days, and reset credentials of anyone who entered them.

This message is TLP:AMBER. Share within your organisation on a need-to-know basis.

Kind regards,
Partner Telecom CSIRT
+31 20 000 0000 (24/7)`,
      attachments: [{ name: 'iocs-2026-12.csv', size: '2 kB' }],
      headers: {
        internal: false,
        senderHost: 'mail.partner-telecom.example',
        senderIp: '192.0.2.44',
        spf: 'pass',
        dkim: 'pass',
        dmarc: 'pass',
      },
    }),
    makeMail({
      at: h(3.9),
      kind: 'external',
      from: 'advisories@ncsc-nl.example',
      fromName: 'NCSC-NL Advisories',
      to: ['cert@noordkabel.example'],
      cc: [SOC],
      subject: 'NCSC-2026-0912 [1.00] [M/H] Vulnerabilities fixed in VPN gateway firmware',
      body: `Advisory NCSC-2026-0912, version 1.00
Likelihood: Medium. Damage: High.

The vendor has released firmware that fixes two vulnerabilities in the SSL VPN component. One allows an unauthenticated attacker to read session tokens from memory. Exploitation has not been observed, proof-of-concept code is public.

Affected: firmware versions before 11.2.4.
Action: update to 11.2.4 or later. Until then, restrict management access to the gateway.

This is a simulated advisory for training. The real NCSC publishes advisories at advisories.ncsc.nl.`,
      headers: {
        internal: false,
        senderHost: 'smtp.ncsc-nl.example',
        senderIp: '192.0.2.201',
        spf: 'pass',
        dkim: 'pass',
        dmarc: 'pass',
      },
    }),
    makeMail({
      at: h(5.3),
      kind: 'user-report',
      from: reporter2.upn,
      fromName: reporter2.displayName,
      subject: 'Is dit echt?',
      body: `Hoi,

Ik kreeg net een sms dat mijn "Noordkabel-account" verloopt en dat ik moet inloggen via een link. Ik heb niets gedaan. Moet ik hier iets mee?

Groet,
${reporter2.displayName}
${reporter2.department}`,
      headers: { senderHost: 'MBX1-UTR.nk.example', senderIp: '10.20.8.40' },
    }),
    makeMail({
      at: h(6.1),
      kind: 'external',
      from: 'abuse@hosting-provider.example',
      fromName: 'Abuse Desk',
      to: ['abuse@noordkabel.example'],
      cc: [SOC],
      subject: '[Ticket #88213] Port scanning from 203.0.113.9',
      body: `Hello,

Our intrusion detection logged repeated port scans from 203.0.113.9, which resolves to your network, against hosts in 198.51.100.0/24 between 02:10 and 02:35 UTC today. Logs attached.

Please investigate and reply within 48 hours.

Abuse Desk, Hosting Provider`,
      attachments: [{ name: 'scan-log.txt', size: '6 kB' }],
      headers: {
        internal: false,
        senderHost: 'mx.hosting-provider.example',
        senderIp: '198.51.100.2',
        spf: 'pass',
        dkim: 'none',
        dmarc: 'bestguesspass',
      },
    }),
  ]
  // The shift lead's mail is read: it was discussed at the stand-up.
  mails[0].read = false
  return mails.sort((a, b) => a.at - b.at)
}

export function composeSent(
  from: { name: string; email: string },
  to: string[],
  subject: string,
  body: string,
  at: number,
  inReplyTo: string | null,
): Mail {
  const id = mailId('s')
  return {
    id,
    at,
    folder: 'sent',
    kind: 'sent',
    from: from.email,
    fromName: from.name,
    to,
    cc: [],
    subject,
    body,
    headers: buildHeaders({
      from: from.email,
      to,
      subject,
      at,
      messageId: `${id}@noordkabel.example`,
      senderIp: '10.20.8.42',
      senderHost: 'MBX3-UTR.nk.example',
      internal: true,
      inReplyTo: inReplyTo ?? undefined,
    }),
    read: true,
    attachments: [],
    inReplyTo,
  }
}

export const MAIL_REPLY_DELAY = 6 * MINUTE
