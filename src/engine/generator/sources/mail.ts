// Defender for Office: EmailEvents, EmailUrlInfo, UrlClickEvents. Every mail
// gets a real-looking authentication verdict from mailauth.ts.
import type { HourCtx, Source } from '../context'
import { evaluateMailAuth } from '../mailauth'
import {
  MAIL_DOMAIN,
  MAIL_SUBJECTS_EXTERNAL,
  MAIL_SUBJECTS_INTERNAL,
  NEWSLETTER_DOMAINS,
  PARTNER_DOMAINS,
} from '../names'
import { officeActivity } from '../time'
import type { Row } from '../types'
import type { Employee } from '../world'

export interface MailOptions {
  direction?: 'Inbound' | 'Outbound' | 'Intra-org'
  from?: {
    address: string
    display: string
    mailFromDomain?: string
    ip?: string
    dkimDomain?: string | null
    dkimBroken?: boolean
  }
  to?: Employee
  /** Outbound only: the outside address it goes to. Default a random partner. */
  toAddress?: string
  subject?: string
  urls?: string[]
  attachments?: number
  threat?: {
    types: string
    names?: string
    methods: Record<string, string[]>
    confidence?: string
    action: 'Delivered' | 'Junked' | 'Blocked' | 'Replaced'
    location: string
  }
  bulk?: boolean
  networkMessageId?: string
}

function subjectOf(r: HourCtx['rng'], list: readonly string[]): string {
  return r.pick(list).replace('{n}', String(r.int(1000, 99999)))
}

/** Emit one mail with its URL rows. Returns the EmailEvents row. */
export function emitMail(ctx: HourCtx, t: number, o: MailOptions): Row {
  const r = ctx.rng
  const world = ctx.world
  const to = o.to ?? r.pick(world.employees)
  const direction = o.direction ?? 'Inbound'
  let fromAddress: string
  let fromDisplay: string
  let mailFromDomain: string
  let senderIp: string
  let dkimDomain: string | null
  if (o.from) {
    fromAddress = o.from.address
    fromDisplay = o.from.display
    mailFromDomain = o.from.mailFromDomain ?? fromAddress.split('@')[1]
    senderIp = o.from.ip ?? world.ip.foreignIp(r)
    dkimDomain = o.from.dkimDomain === undefined ? fromAddress.split('@')[1] : o.from.dkimDomain
  } else if (direction === 'Intra-org' || direction === 'Outbound') {
    const e = r.pick(world.employees)
    fromAddress = e.email
    fromDisplay = e.displayName
    mailFromDomain = MAIL_DOMAIN
    senderIp = world.mailDomains.get(MAIL_DOMAIN)!.ips[0]
    dkimDomain = MAIL_DOMAIN
  } else {
    const dom = o.bulk ? r.pick(NEWSLETTER_DOMAINS) : r.pick(PARTNER_DOMAINS)
    const pol = world.mailDomains.get(dom)!
    const local = o.bulk
      ? r.pick(['nieuwsbrief', 'info', 'noreply', 'news'])
      : r.pick([
          'info',
          'facturatie',
          'planning',
          'sales',
          'support',
          'office',
          `${r.pick(['j', 'm', 'p', 'k'])}.${r.pick(['devries', 'jansen', 'bakker', 'smit'])}`,
        ])
    fromAddress = `${local}@${dom}`
    fromDisplay = o.bulk ? dom.split('.')[1] : dom.split('.')[0].replace(/-/g, ' ')
    mailFromDomain = o.bulk ? `bounce.${dom}` : dom
    senderIp = r.chance(0.93) ? r.pick(pol.ips) : world.ip.foreignIp(r)
    dkimDomain = pol.dkim && r.chance(0.95) ? dom : null
  }
  const fromDomain = fromAddress.split('@')[1]
  const auth = evaluateMailAuth({
    mailFromPolicy:
      world.mailDomains.get(mailFromDomain) ??
      (mailFromDomain.startsWith('bounce.')
        ? world.mailDomains.get(mailFromDomain.slice(7))
        : undefined),
    mailFromDomain,
    fromPolicy: world.mailDomains.get(fromDomain),
    fromDomain,
    senderIp,
    dkimDomain,
    dkimBroken: o.from?.dkimBroken,
    dkimPolicy: dkimDomain ? world.mailDomains.get(dkimDomain) : undefined,
  })
  const urls =
    o.urls ??
    (direction === 'Inbound'
      ? o.bulk
        ? [
            `https://${fromDomain}/c/${r.hex(12)}`,
            `https://${fromDomain}/u/${r.hex(8)}`,
            `https://www.${fromDomain.split('.').slice(-2).join('.')}/`,
          ]
        : r.chance(0.35)
          ? [
              `https://${fromDomain}/${r.pick(['portal', 'documenten', 'factuur', 'planning'])}/${r.hex(6)}`,
            ]
          : []
      : r.chance(0.2)
        ? ['https://noordkabel.sharepoint.com/sites/Projecten/Gedeelde%20documenten/Planning.xlsx']
        : [])
  const nmid = o.networkMessageId ?? r.uuid()
  const threat = o.threat
  const spamish =
    !threat &&
    direction === 'Inbound' &&
    !o.bulk &&
    (auth.CompAuth === 'fail' || auth.SPF === 'fail') &&
    r.chance(0.5)
  const action = threat?.action ?? (spamish ? 'Junked' : 'Delivered')
  const row: Row = {
    Timestamp: t,
    NetworkMessageId: nmid,
    InternetMessageId: `<${r.hex(16)}.${r.int(1000, 9999)}@${direction === 'Inbound' ? (o.from ? fromDomain : mailFromDomain) : 'AM9PR0' + r.int(1, 9) + 'MB' + r.int(1000, 9999) + '.eurprd0' + r.int(1, 9) + '.prod.outlook.com'}>`,
    SenderMailFromAddress: `${fromAddress.split('@')[0]}@${mailFromDomain}`,
    SenderFromAddress: fromAddress,
    SenderDisplayName: fromDisplay,
    SenderMailFromDomain: mailFromDomain,
    SenderFromDomain: fromDomain,
    SenderIPv4: senderIp,
    RecipientEmailAddress:
      direction === 'Outbound'
        ? (o.toAddress ??
          `${r.pick(['info', 'klant', 'service', 'm.jansen', 'p.bakker'])}@${r.pick(PARTNER_DOMAINS)}`)
        : to.email,
    RecipientObjectId: direction === 'Outbound' ? '' : to.objectId,
    Subject:
      o.subject ??
      (direction === 'Inbound'
        ? subjectOf(r, MAIL_SUBJECTS_EXTERNAL)
        : subjectOf(r, MAIL_SUBJECTS_INTERNAL)),
    EmailDirection: direction,
    DeliveryAction: action,
    DeliveryLocation: threat?.location ?? (action === 'Junked' ? 'Junk folder' : 'Inbox/folder'),
    ThreatTypes: threat?.types ?? (spamish ? 'Spam' : ''),
    ThreatNames: threat?.names ?? '',
    DetectionMethods: threat
      ? JSON.stringify(threat.methods)
      : spamish
        ? JSON.stringify({
            Spam: [auth.SPF === 'fail' ? 'Spoof external domain' : 'General filter'],
          })
        : o.bulk
          ? JSON.stringify({ Spam: ['Bulk'] })
          : '',
    ConfidenceLevel: threat?.confidence ?? (spamish ? JSON.stringify({ Spam: 'Normal' }) : ''),
    EmailAction:
      action === 'Junked'
        ? 'Move message to Junk Email folder'
        : action === 'Blocked'
          ? 'Quarantine message'
          : action === 'Replaced'
            ? 'Replace attachment'
            : '',
    EmailActionPolicy:
      action === 'Junked' || action === 'Replaced'
        ? 'Anti-spam policy'
        : action === 'Blocked'
          ? 'Anti-phishing policy'
          : '',
    Connectors: direction === 'Inbound' ? 'Inbound from MX-01' : '',
    AuthenticationDetails: {
      SPF: auth.SPF,
      DKIM: auth.DKIM,
      DMARC: auth.DMARC,
      CompAuth: auth.CompAuth,
    },
    AttachmentCount: o.attachments ?? (r.chance(0.3) ? r.int(1, 2) : 0),
    UrlCount: urls.length,
    OrgLevelAction:
      action === 'Junked'
        ? 'Move message to Junk Email folder'
        : action === 'Blocked'
          ? 'Quarantine message'
          : '',
    OrgLevelPolicy:
      action === 'Junked' ? 'Anti-spam policy' : action === 'Blocked' ? 'Anti-phishing policy' : '',
    UserLevelAction: '',
    UserLevelPolicy: '',
    // Sentinel keeps the row as it was streamed: what happens later is in EmailPostDeliveryEvents.
    // "Not available in the Streaming API" (Microsoft Learn), and Sentinel's connector streams: empty here.
    LatestDeliveryLocation: '',
    LatestDeliveryAction: '',
    ReportId: r.uuid(),
  }
  ctx.emit('EmailEvents', t, row)
  lastUrls = urls
  for (const url of urls) {
    let host = url
    try {
      host = new URL(url).hostname
    } catch {
      /* keep */
    }
    ctx.emit('EmailUrlInfo', t, {
      Timestamp: t,
      NetworkMessageId: nmid,
      Url: url,
      UrlDomain: host,
      UrlLocation: 'Body',
      ReportId: r.uuid(),
    })
  }
  return row
}

/** Zero-hour auto purge or an admin's remediation of a delivered mail. */
export type PostDeliveryKind = 'Phish ZAP' | 'Malware ZAP' | 'Manual remediation'

/**
 * A message pulled back after delivery. Two traces, as Sentinel gets them over
 * the Streaming API: the action in EmailPostDeliveryEvents, and a new
 * EmailEvents record for the same message and recipient with the new location
 * (the stream sends one "whenever an email's verdict or delivery location
 * changes"). Counting EmailEvents rows per message then counts it twice;
 * arg_max(TimeGenerated, *) by NetworkMessageId, RecipientEmailAddress gives
 * the latest state.
 */
export function emitPostDelivery(
  ctx: HourCtx,
  t: number,
  mailRow: Row,
  kind: PostDeliveryKind,
  rng = ctx.rng,
): Row {
  const manual = kind === 'Manual remediation'
  const threat = kind === 'Malware ZAP' ? 'Malware' : 'Phish'
  const methods = manual
    ? ''
    : JSON.stringify(
        kind === 'Malware ZAP'
          ? { Malware: ['File detonation'] }
          : { Phish: ['URL detonation reputation'] },
      )
  const location = manual ? 'Deleted items' : 'Quarantine'
  const restream = t + rng.int(20_000, 90_000)
  ctx.emit('EmailEvents', restream, {
    ...mailRow,
    Timestamp: restream,
    DeliveryLocation: location,
    ThreatTypes: manual ? mailRow.ThreatTypes : threat,
    DetectionMethods: manual ? mailRow.DetectionMethods : methods,
    ConfidenceLevel: manual ? mailRow.ConfidenceLevel : JSON.stringify({ [threat]: 'High' }),
    ReportId: rng.uuid(),
  })
  return ctx.emit('EmailPostDeliveryEvents', t, {
    Timestamp: t,
    NetworkMessageId: mailRow.NetworkMessageId,
    InternetMessageId: mailRow.InternetMessageId,
    Action: manual ? 'Soft delete' : 'Moved to quarantine',
    ActionType: kind,
    ActionTrigger: manual ? 'AdminAction' : 'SpecialAction',
    ApproverUpn: '',
    ActionResult: 'Success',
    RecipientEmailAddress: mailRow.RecipientEmailAddress,
    DeliveryLocation: location,
    ThreatTypes: manual ? '' : threat,
    DetectionMethods: methods,
    ReportId: rng.uuid(),
    SenderFromAddress: mailRow.SenderFromAddress,
    EmailDirection: mailRow.EmailDirection,
    SourceLocation: manual ? '' : 'Inbox',
  })
}

let lastUrls: string[] = []

/** The links of the mail emitMail wrote last: what a recipient can click. */
export function urlsOfLastMail(): string[] {
  return lastUrls
}

export function emitClick(
  ctx: HourCtx,
  t: number,
  e: Employee,
  url: string,
  nmid: string,
  ip: string,
  action: 'ClickAllowed' | 'ClickBlocked' | 'UrlScanInProgress' = 'ClickAllowed',
  threatTypes = '',
): void {
  ctx.emit('UrlClickEvents', t, {
    Timestamp: t,
    Url: url,
    ActionType: action,
    AccountUpn: e.upn,
    Workload: 'Email',
    NetworkMessageId: nmid,
    ThreatTypes: threatTypes,
    DetectionMethods: threatTypes ? 'URL detonation reputation' : '',
    IPAddress: ip,
    IsClickedThrough: false,
    UrlChain: [url],
    ReportId: ctx.rng.uuid(),
  })
}

export const mailSource: Source = {
  name: 'mail',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    // Inbound external, intra-org and outbound. Spam arrives round the clock.
    const inbound = r.poisson((250 * act + 40) * ctx.density)
    for (let i = 0; i < inbound; i++) {
      const t = ctx.hourStart + r.int(0, 3599_000)
      const bulk = r.chance(0.3)
      const row = emitMail(ctx, t, { direction: 'Inbound', bulk })
      // People click the links in delivered mail: a newsletter now and then, a supplier's portal more often.
      // Safe Links logs every click, so a gap in UrlClickEvents shows on a working day.
      const links = urlsOfLastMail()
      if (links.length && row.DeliveryAction === 'Delivered' && r.chance(bulk ? 0.06 : 0.3)) {
        const e = ctx.world.employeeByUpn.get(row.RecipientEmailAddress as string)
        if (e)
          emitClick(
            ctx,
            t + r.int(30_000, 2 * 3600_000),
            e,
            bulk ? links[0] : r.pick(links),
            row.NetworkMessageId as string,
            e.site === 'Thuis' ? e.homeIp : ctx.world.ip.egress[e.site],
          )
      }
    }
    const intra = r.poisson(600 * act * ctx.density)
    for (let i = 0; i < intra; i++)
      emitMail(ctx, ctx.hourStart + r.int(0, 3599_000), { direction: 'Intra-org' })
    const outbound = r.poisson(150 * act * ctx.density)
    for (let i = 0; i < outbound; i++)
      emitMail(ctx, ctx.hourStart + r.int(0, 3599_000), { direction: 'Outbound' })
    // Now and then the filter misses one: a phish reaches the inbox, Defender flags it a little later.
    if (r.chance(0.035 * ctx.density)) {
      const dom = r.pick([
        'mijn-noordkabel-account.example',
        'office365-verify.example',
        'docs-share-nl.example',
        'hr-portaal-update.example',
      ])
      const to = r.pick(ctx.world.employees)
      const nmid = r.uuid()
      const url = `https://${dom}/${r.pick(['login', 'signin', 'document', 'verify'])}?id=${r.hex(12)}`
      const t = ctx.hourStart + r.int(0, 3599_000)
      const missed = emitMail(ctx, t, {
        direction: 'Inbound',
        to,
        networkMessageId: nmid,
        urls: [url],
        attachments: 0,
        from: {
          address: `${r.pick(['no-reply', 'support', 'hr', 'it-servicedesk'])}@${dom}`,
          display: r.pick(['Microsoft 365', 'Noordkabel IT', 'Noordkabel HR', 'SharePoint Online']),
          ip: ctx.world.ip.foreignIp(r),
          dkimDomain: dom,
        },
        subject: r.pick([
          'Je wachtwoord verloopt vandaag',
          'Nieuw document gedeeld: Salarisoverzicht',
          'Actie vereist: bevestig je account',
          'Gemiste Teams-oproep van HR',
        ]),
        threat: {
          types: 'Phish',
          names: '',
          methods: { Phish: ['URL detonation reputation'] },
          confidence: JSON.stringify({ Phish: 'Normal' }),
          action: 'Delivered',
          location: 'Inbox/folder',
        },
      })
      // Defender usually catches up within the hour and pulls it back (ZAP).
      // A forked stream, so the rows after this one stay what they were.
      const z = r.fork('zap')
      if (z.chance(0.75)) emitPostDelivery(ctx, t + z.int(8, 70) * 60_000, missed, 'Phish ZAP', z)
      if (r.chance(0.3))
        emitClick(
          ctx,
          t + r.int(3 * 60_000, 50 * 60_000),
          to,
          url,
          nmid,
          to.site === 'Thuis' ? to.homeIp : ctx.world.ip.egress[to.site],
          'ClickBlocked',
          'Phish',
        )
    }
    // Ordinary caught spam and phish: blocked or junked, never delivered, a handful per hour.
    const caught = r.poisson((6 + 4 * act) * ctx.density)
    for (let i = 0; i < caught; i++) {
      const phish = r.chance(0.3)
      const dom = r.pick([
        'secure-mailbox-update.example',
        'tekendocs-review.example',
        'parcel-track-nl.example',
        'invoice-portal-eu.example',
        'mail-quota-admin.example',
        'bestpricesdeals.example',
        'crypto-gains-now.example',
      ])
      emitMail(ctx, ctx.hourStart + r.int(0, 3599_000), {
        direction: 'Inbound',
        from: {
          address: `${r.pick(['support', 'noreply', 'admin', 'billing', 'security'])}@${dom}`,
          display: phish
            ? r.pick([
                'Microsoft 365',
                'IT Servicedesk',
                'TekenPortaal',
                'PakketDienst',
                'Noordkabel HR',
              ])
            : r.pick(['Deals', 'Promo', 'Winactie']),
          ip: ctx.world.ip.foreignIp(r),
          dkimDomain: r.chance(0.4) ? dom : null,
        },
        subject: phish
          ? r.pick([
              'Your mailbox is almost full',
              'Action required: verify your account',
              'Document shared with you',
              'Pakket kon niet bezorgd worden',
              'Salarisstrook december beschikbaar',
            ])
          : r.pick([
              'Limited time offer',
              'You have been selected',
              'Beste deals van de week',
              'Earn 300% in 7 days',
            ]),
        urls: [
          `https://${dom}/${r.pick(['login', 'verify', 'track', 'doc', 'offer'])}/${r.hex(10)}`,
        ],
        threat: phish
          ? {
              types: 'Phish',
              names: '',
              methods: {
                Phish: [
                  r.pick([
                    'Spoof external domain',
                    'URL malicious reputation',
                    'Mixed analysis detection',
                    'Impersonation brand',
                  ]),
                ],
              },
              confidence: JSON.stringify({ Phish: 'High' }),
              action: 'Blocked',
              location: 'Quarantine',
            }
          : {
              types: 'Spam',
              methods: {
                Spam: [
                  r.pick(['URL malicious reputation', 'General filter', 'Fingerprint matching']),
                ],
              },
              confidence: JSON.stringify({ Spam: 'High' }),
              action: 'Junked',
              location: 'Junk folder',
            },
      })
    }
  },
}
