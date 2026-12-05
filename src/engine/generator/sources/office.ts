// Microsoft 365 unified audit log, as the Office 365 connector puts it in
// OfficeActivity: SharePoint file work, mailbox access and the inbox rules
// people make themselves. The log is slow (see time.ts) and the shapes differ
// per workload: Exchange gives ClientIP with a port, SharePoint without.
import type { HourCtx, Source } from '../context'
import type { Rng } from '../rng'
import { officeActivity } from '../time'
import type { Row } from '../types'
import type { Employee } from '../world'

export const TENANT_ID = '4f1c8e2a-6b7d-4a90-9c3e-2d5b7f8a1c06'
const TENANT = 'noordkabel.onmicrosoft.com'

const SITES = [
  ['Projecten', ['Planning', 'Uitrol glasvezel', 'Opleveringen']],
  ['Finance', ['Facturen', 'Betaalrun', 'Budget 2027']],
  ['Klantenservice', ['Scripts', 'Werkinstructies']],
  ['Netwerkbeheer', ['Changes', 'Schema', 'Storingen']],
  ['HR', ['Beleid', 'Formulieren']],
  ['Marketing', ['Campagnes', 'Huisstijl']],
] as const

const FILES = [
  'Planning week {n}.xlsx',
  'Overzicht {n}.xlsx',
  'Notulen overleg {n}.docx',
  'Werkinstructie {n}.docx',
  'Presentatie Q{q}.pptx',
  'Export {n}.csv',
  'Offerte {n}.pdf',
]

export const OWA_UA =
  'Client=OWA;Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0;'

/** Where an employee's traffic leaves: the site's egress, or the home line. */
export function clientIpOf(world: HourCtx['world'], e: Employee): string {
  return e.site === 'Thuis' ? e.homeIp : world.ip.egress[e.site]
}

function server(r: Rng): string {
  return `AM${r.int(0, 9)}PR0${r.int(1, 9)}MB${r.int(1000, 9999)} (15.20.${r.int(7000, 8299)}.${r.int(0, 30).toString().padStart(3, '0')})`
}

/** The columns every audit row shares, for an event the helpers here do not cover. */
export function baseRow(r: Rng, e: Employee): Row {
  return {
    UserId: e.upn,
    UserKey: e.objectId,
    UserType: 'Regular',
    OrganizationId: TENANT_ID,
    OfficeId: r.uuid(),
    ExternalAccess: 'false',
    ResultStatus: 'Succeeded',
    Site_Url: '',
    SourceFileName: '',
    SourceRelativeUrl: '',
    ItemType: '',
    SessionId: '',
    Parameters: '',
    OperationProperties: '',
    ClientInfoString: '',
    OriginatingServer: '',
  }
}

export interface InboxRuleOptions {
  name: string
  /** Rule conditions and actions, in the order Exchange lists them. */
  params: [string, string][]
  ip: string
  port?: number
  /** OWA logs New-InboxRule as an admin cmdlet; Outlook on the desktop logs UpdateInboxRules. */
  client?: 'owa' | 'outlook'
  sessionId?: string
}

/** One inbox rule, the way the audit log records who made it and how. */
export function emitInboxRule(ctx: HourCtx, t: number, e: Employee, o: InboxRuleOptions): Row {
  const r = ctx.rng
  const owa = (o.client ?? 'owa') === 'owa'
  const params = [
    { Name: 'Name', Value: o.name },
    ...o.params.map(([Name, Value]) => ({ Name, Value })),
  ]
  return ctx.emit('OfficeActivity', t, {
    ...baseRow(r, e),
    RecordType: owa ? 'ExchangeAdmin' : 'ExchangeItem',
    Operation: owa ? 'New-InboxRule' : 'UpdateInboxRules',
    OfficeWorkload: 'Exchange',
    ResultStatus: 'True',
    ClientIP: `${o.ip}:${o.port ?? r.int(1025, 65000)}`,
    OfficeObjectId: `EURPR05A004.PROD.OUTLOOK.COM/Microsoft Exchange Hosted Organizations/${TENANT}/${e.samAccountName}\\${o.name}`,
    // OWA runs the cmdlet: Parameters. Outlook writes the rule into the mailbox: OperationProperties.
    Parameters: owa ? JSON.stringify(params) : '',
    OperationProperties: owa
      ? ''
      : JSON.stringify([
          { Name: 'RuleName', Value: o.name },
          {
            Name: 'RuleCondition',
            Value: o.params
              .filter(
                ([k]) =>
                  !/^(MoveToFolder|DeleteMessage|MarkAsRead|StopProcessingRules|ForwardTo|RedirectTo)$/.test(
                    k,
                  ),
              )
              .map(([k, v]) => `${k} ${v}`)
              .join(' AND '),
          },
          {
            Name: 'RuleActions',
            Value: o.params
              .filter(([k]) =>
                /^(MoveToFolder|DeleteMessage|MarkAsRead|ForwardTo|RedirectTo)$/.test(k),
              )
              .map(([k, v]) => `${k}: ${v}`)
              .join('; '),
          },
          { Name: 'RuleOperation', Value: 'AddMailboxRule' },
        ]),
    ClientInfoString: owa ? OWA_UA : 'Client=MSExchangeRPC',
    OriginatingServer: server(r),
    SessionId: o.sessionId ?? r.uuid(),
  })
}

/** Mail read by a client: a sync batch, or a bind on one message. */
export function emitMailAccess(
  ctx: HourCtx,
  t: number,
  e: Employee,
  ip: string,
  client: 'owa' | 'outlook' | 'mobile',
  sessionId?: string,
): Row {
  const r = ctx.rng
  return ctx.emit('OfficeActivity', t, {
    ...baseRow(r, e),
    RecordType: 'ExchangeItemAggregated',
    Operation: 'MailItemsAccessed',
    OfficeWorkload: 'Exchange',
    ClientIP: client === 'outlook' ? ip : `${ip}:${r.int(1025, 65000)}`,
    OfficeObjectId: '',
    Parameters: JSON.stringify([
      { Name: 'MailAccessType', Value: client === 'outlook' ? 'Sync' : 'Bind' },
      { Name: 'IsThrottled', Value: 'False' },
    ]),
    ClientInfoString:
      client === 'owa'
        ? OWA_UA
        : client === 'mobile'
          ? 'Client=REST;Client=RESTSystem;;Outlook-iOS/2.0'
          : 'Client=MSExchangeRPC',
    OriginatingServer: server(r),
    SessionId: sessionId ?? r.uuid(),
  })
}

/** A message sent from the mailbox, as the mailbox audit sees it. */
export function emitSend(
  ctx: HourCtx,
  t: number,
  e: Employee,
  ip: string,
  subject: string,
  sessionId?: string,
): Row {
  const r = ctx.rng
  return ctx.emit('OfficeActivity', t, {
    ...baseRow(r, e),
    RecordType: 'ExchangeItem',
    Operation: 'Send',
    OfficeWorkload: 'Exchange',
    ClientIP: `${ip}:${r.int(1025, 65000)}`,
    OfficeObjectId: '',
    Parameters: JSON.stringify([{ Name: 'Subject', Value: subject }]),
    ClientInfoString: OWA_UA,
    OriginatingServer: server(r),
    SessionId: sessionId ?? r.uuid(),
  })
}

function fileName(r: Rng): string {
  return r
    .pick(FILES)
    .replace('{n}', String(r.int(1, 52)))
    .replace('{q}', String(r.int(1, 4)))
}

const LEGIT_RULES: { name: string; params: (r: Rng) => [string, string][] }[] = [
  {
    name: 'Nieuwsbrieven',
    params: (r) => [
      ['From', r.pick(['nieuwsbrief@vakblad-telecom.example', 'news@netwerkdag.example'])],
      ['MoveToFolder', 'Nieuwsbrieven'],
      ['StopProcessingRules', 'True'],
    ],
  },
  {
    name: 'Meldingen monitoring',
    params: () => [
      ['SubjectContainsWords', 'ALERT;RECOVERY'],
      ['MoveToFolder', 'Monitoring'],
    ],
  },
  {
    name: 'Teams-meldingen',
    params: () => [
      ['From', 'noreply@email.teams.example'],
      ['MoveToFolder', 'Teams'],
    ],
  },
  {
    name: 'Project glas',
    params: () => [
      ['SubjectOrBodyContainsWords', 'glasvezel;uitrol'],
      ['MoveToFolder', 'Projecten\\Glas'],
    ],
  },
]

export const officeSource: Source = {
  name: 'office',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    const working = ctx.world.employees
    // SharePoint and OneDrive: the bulk of the audit log on a working day.
    const files = r.poisson(70 * act * ctx.density)
    for (let i = 0; i < files; i++) {
      const e = r.pick(working)
      const [site, folders] = r.pick(SITES)
      const name = fileName(r)
      const folder = `Gedeelde documenten/${r.pick(folders)}`
      const url = `https://noordkabel.sharepoint.com/sites/${site}/`
      ctx.emit('OfficeActivity', ctx.hourStart + r.int(0, 3599_000), {
        ...baseRow(r, e),
        RecordType: 'SharePointFileOperation',
        Operation: r.pick([
          'FileAccessed',
          'FileAccessed',
          'FileAccessed',
          'FileModified',
          'FileUploaded',
          'FileDownloaded',
        ]),
        OfficeWorkload: 'SharePoint',
        ClientIP: clientIpOf(ctx.world, e),
        OfficeObjectId: `${url}${folder}/${name}`,
        Site_Url: url,
        SourceFileName: name,
        SourceRelativeUrl: folder,
        ItemType: 'File',
      })
    }
    // Mailbox access by the clients people use; Outlook syncs, OWA and phones bind.
    const reads = r.poisson(40 * act * ctx.density)
    for (let i = 0; i < reads; i++) {
      const e = r.pick(working)
      const client = r.pick(['outlook', 'outlook', 'owa', 'mobile'] as const)
      emitMailAccess(ctx, ctx.hourStart + r.int(0, 3599_000), e, clientIpOf(ctx.world, e), client)
    }
    // Sent mail, seen from the mailbox audit.
    const sent = r.poisson(15 * act * ctx.density)
    for (let i = 0; i < sent; i++) {
      const e = r.pick(working)
      ctx.emit('OfficeActivity', ctx.hourStart + r.int(0, 3599_000), {
        ...baseRow(r, e),
        RecordType: 'ExchangeItem',
        Operation: 'Send',
        OfficeWorkload: 'Exchange',
        ClientIP: clientIpOf(ctx.world, e),
        Parameters: JSON.stringify([
          {
            Name: 'Subject',
            Value: r.pick(['Re: planning', 'Overleg', 'Vraag', 'FW: offerte', 'Stukken']),
          },
        ]),
        ClientInfoString: 'Client=MSExchangeRPC',
        OriginatingServer: server(r),
      })
    }
    // Now and then someone tidies the inbox with a rule.
    if (r.chance(0.6 * act * ctx.density)) {
      const e = r.pick(working)
      const rule = r.pick(LEGIT_RULES)
      emitInboxRule(ctx, ctx.hourStart + r.int(0, 3599_000), e, {
        name: rule.name,
        params: rule.params(r),
        ip: clientIpOf(ctx.world, e),
        client: r.chance(0.6) ? 'outlook' : 'owa',
      })
    }
  },
}
