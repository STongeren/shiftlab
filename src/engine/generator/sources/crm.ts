// Customer-facing systems of the telco: CRM audit, SIM changes, portal logins,
// servicedesk tickets. One customer contact fans out to the tables that would
// really see it: a store SIM swap writes CrmAudit_CL and, minutes later, SimChange_CL.
import type { HourCtx, Source } from '../context'
import { SERVICEDESK_SUMMARIES } from '../names'
import { MINUTE, customerActivity } from '../time'
import type { Agent, Customer } from '../world'

export const CRM_ACTIONS: readonly [string, number][] = [
  ['ViewCustomer', 40],
  ['ViewInvoice', 15],
  ['AddNote', 12],
  ['UpdateAddress', 5],
  ['ChangePlan', 6],
  ['UpdateContact', 4],
  ['ResetPortalPassword', 3],
  ['OrderDevice', 3],
  ['CancelSubscription', 1.5],
  ['SimSwap', 0.25],
  ['ActivateEsim', 0.3],
  ['SetCallForwarding', 0.5],
]

export const VERIFICATION: Record<string, readonly [string, number][]> = {
  store: [
    ['IDDocument', 85],
    ['PortalLogin', 10],
    ['None', 5],
  ],
  dealer: [
    ['IDDocument', 80],
    ['SecurityQuestions', 15],
    ['None', 5],
  ],
  phone: [
    ['SecurityQuestions', 55],
    ['SMSCode', 35],
    ['None', 10],
  ],
  portal: [['PortalLogin', 100]],
}

/**
 * The workstation an agent sits at on a given day. Fixed for the day: an analyst
 * who sees the same agent on two IPs a minute apart would rightly suspect a
 * shared login. Call-centre agents flex-desk, so the desk changes per day.
 */
export function deskIp(a: Agent, atMs: number): string {
  const day = Math.floor(atMs / 86_400_000)
  let h = 2166136261
  for (const ch of `${a.id}:${day}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const n = h >>> 0
  if (a.channel === 'store')
    return `10.40.${100 + Number(a.storeId!.slice(3)) - 100}.${10 + (n % 21)}`
  if (a.channel === 'dealer') return `10.41.${Number(a.dealerId!.slice(3)) - 200}.${10 + (n % 51)}`
  if (a.channel === 'portal') return '10.20.7.14'
  return `10.10.${30 + (n % 5)}.${2 + ((n >>> 8) % 249)}`
}

export function agentIp(ctx: HourCtx, a: Agent): string {
  return deskIp(a, ctx.hourStart)
}

export interface CrmOptions {
  agent: Agent
  customer: Customer
  action: string
  verification?: string
  override?: boolean
  overrideReason?: string
  caseId?: string
  ip?: string
}

export function emitCrm(ctx: HourCtx, t: number, o: CrmOptions): string {
  const caseId = o.caseId ?? `CASE-${ctx.rng.digits(7)}`
  ctx.emit('CrmAudit_CL', t, {
    AgentId: o.agent.id,
    AgentRole:
      o.agent.channel === 'portal'
        ? 'system'
        : o.agent.channel === 'phone'
          ? 'callcenter'
          : o.agent.channel,
    Channel: o.agent.channel,
    StoreId: o.agent.storeId ?? o.agent.dealerId ?? '',
    CustomerId: o.customer.id,
    Msisdn: o.customer.msisdn,
    Action: o.action,
    VerificationMethod: o.verification ?? ctx.rng.weighted(VERIFICATION[o.agent.channel]),
    Override: o.override ?? false,
    OverrideReason: o.overrideReason ?? '',
    CaseId: caseId,
    SourceIp: o.ip ?? agentIp(ctx, o.agent),
  })
  return caseId
}

export interface SimChangeOptions {
  customer: Customer
  agent: Agent
  type?: 'SimSwap' | 'EsimActivation' | 'NewActivation' | 'Deactivation'
  newIccid?: string
  status?: 'Completed' | 'Pending' | 'Failed'
}

export function emitSimChange(ctx: HourCtx, t: number, o: SimChangeOptions): void {
  const r = ctx.rng
  const status =
    o.status ??
    r.weighted([
      ['Completed', 94],
      ['Pending', 4],
      ['Failed', 2],
    ] as const)
  ctx.emit('SimChange_CL', t, {
    Msisdn: o.customer.msisdn,
    Imsi: o.customer.imsi,
    OldIccid: o.type === 'NewActivation' ? '' : o.customer.iccid,
    NewIccid: o.type === 'Deactivation' ? '' : (o.newIccid ?? `893199${r.digits(13)}`),
    ChangeType: o.type ?? 'SimSwap',
    Channel: o.agent.channel,
    AgentId: o.agent.id,
    ProvisioningStatus: status,
    ProvisioningTime: status === 'Completed' ? t + r.int(20_000, 4 * MINUTE) : null,
  })
}

export interface PortalLoginOptions {
  customer: Customer
  result?: 'Success' | 'WrongPassword' | 'MfaFailed' | 'Locked' | 'UnknownUser'
  ip?: string
  fingerprint?: string
  newDevice?: boolean
  mfa?: 'SMS' | 'App' | 'None'
}

export function emitPortalLogin(ctx: HourCtx, t: number, o: PortalLoginOptions): void {
  const r = ctx.rng
  ctx.emit('PortalLogin_CL', t, {
    CustomerId: o.customer.id,
    Msisdn: o.customer.msisdn,
    Result: o.result ?? 'Success',
    Ip: o.ip ?? ctx.world.ip.homeIp(r),
    DeviceFingerprint: o.fingerprint ?? `fp_${r.hex(16)}`,
    NewDevice: o.newDevice ?? r.chance(0.08),
    MfaMethod:
      o.mfa ??
      r.weighted([
        ['SMS', 60],
        ['App', 15],
        ['None', 25],
      ] as const),
  })
}

export interface TicketOptions {
  agent: Agent
  customer: Customer | null
  summary?: string
  outcome?: string
  transcript?: string
  channel?: string
}

export function emitTicket(ctx: HourCtx, t: number, o: TicketOptions): string {
  const r = ctx.rng
  const id = `SD-${r.digits(6)}`
  const summary = o.summary ?? r.weighted(SERVICEDESK_SUMMARIES)
  ctx.emit('ServiceDesk_CL', t, {
    TicketId: id,
    Channel: o.channel ?? (o.agent.channel === 'phone' ? 'phone' : o.agent.channel),
    CallerMsisdn: o.customer?.msisdn ?? '',
    Summary: summary,
    AgentId: o.agent.id,
    Outcome:
      o.outcome ??
      r.weighted([
        ['Resolved', 70],
        ['Callback', 12],
        ['Escalated', 8],
        ['Open', 10],
      ] as const),
    Transcript:
      o.transcript ??
      `Klant belt over: ${summary.toLowerCase()}. Gegevens geverifieerd. ${r.pick(['Uitleg gegeven.', 'Aanpassing doorgevoerd.', 'Doorgezet naar tweede lijn.', 'Klant belt terug na controle.', 'Verzoek verwerkt, klant akkoord.'])}`,
  })
  return id
}

export const crmSource: Source = {
  name: 'crm',
  run(ctx) {
    const r = ctx.rng
    const world = ctx.world
    const t0 = ctx.hourStart
    for (const channel of ['store', 'dealer', 'phone'] as const) {
      const act = customerActivity(t0, channel)
      if (act === 0) continue
      const agents = world.agents.filter((a) => a.channel === channel)
      const contacts = r.poisson(agents.length * (channel === 'phone' ? 5 : 2) * act * ctx.density)
      for (let i = 0; i < contacts; i++) {
        const agent = r.pick(agents)
        const customer = r.pick(world.customers)
        const t = t0 + r.int(0, 3599_000)
        const caseId = emitCrm(ctx, t, { agent, customer, action: 'ViewCustomer' })
        const steps = r.int(0, 3)
        let last = t
        for (let k = 0; k < steps; k++) {
          const action = r.weighted(CRM_ACTIONS)
          last += r.int(20_000, 4 * MINUTE)
          if (action === 'SimSwap' || action === 'ActivateEsim') {
            if (!agent.handlesSwaps) continue
            emitCrm(ctx, last, {
              agent,
              customer,
              action,
              caseId,
              verification: r.weighted(VERIFICATION[channel]),
            })
            emitSimChange(ctx, last + r.int(30_000, 3 * MINUTE), {
              customer,
              agent,
              type: action === 'SimSwap' ? 'SimSwap' : 'EsimActivation',
            })
            if (channel === 'phone')
              emitTicket(ctx, last + r.int(60_000, 5 * MINUTE), {
                agent,
                customer,
                summary: 'Nieuwe simkaart aanvragen, toestel kwijt',
                outcome: 'Resolved',
              })
          } else if (action === 'ResetPortalPassword') {
            emitCrm(ctx, last, { agent, customer, action, caseId })
            if (customer.portalAccount && r.chance(0.6))
              emitPortalLogin(ctx, last + r.int(2 * MINUTE, 20 * MINUTE), {
                customer,
                result: 'Success',
                newDevice: r.chance(0.3),
              })
          } else {
            emitCrm(ctx, last, {
              agent,
              customer,
              action,
              caseId,
              override: action === 'CancelSubscription' && r.chance(0.1),
              overrideReason:
                action === 'CancelSubscription' && r.chance(0.1) ? 'Coulance teamleider' : '',
            })
          }
        }
        if (channel === 'phone' && r.chance(0.5))
          emitTicket(ctx, last + r.int(30_000, 3 * MINUTE), { agent, customer })
      }
    }
    // Self-service portal: logins, with the usual wrong passwords and a few new devices.
    const portalAct = customerActivity(t0, 'portal')
    const portalLogins = r.poisson(world.customers.length * 0.012 * portalAct * ctx.density)
    const portalAgent = world.agents.find((a) => a.channel === 'portal')!
    for (let i = 0; i < portalLogins; i++) {
      const customer = r.pick(world.customers)
      if (!customer.portalAccount) continue
      const t = t0 + r.int(0, 3599_000)
      const outcome = r.weighted([
        ['Success', 88],
        ['WrongPassword', 9],
        ['MfaFailed', 1.5],
        ['Locked', 0.5],
        ['UnknownUser', 1],
      ] as const)
      const ip = world.ip.homeIp(r)
      const fp = `fp_${r.hex(16)}`
      if (outcome === 'WrongPassword') {
        const tries = r.weighted([
          [1, 60],
          [2, 28],
          [3, 12],
        ] as const)
        for (let k = 0; k < tries; k++)
          emitPortalLogin(ctx, t + k * r.int(5000, 30_000), {
            customer,
            result: 'WrongPassword',
            ip,
            fingerprint: fp,
          })
        if (r.chance(0.8))
          emitPortalLogin(ctx, t + tries * 20_000 + r.int(3000, 30_000), {
            customer,
            result: 'Success',
            ip,
            fingerprint: fp,
            newDevice: false,
          })
      } else {
        emitPortalLogin(ctx, t, { customer, result: outcome, ip, fingerprint: fp })
      }
      if (outcome === 'Success' && r.chance(0.25)) {
        const action = r.weighted([
          ['ViewInvoice', 60],
          ['UpdateAddress', 10],
          ['ChangePlan', 10],
          ['UpdateContact', 10],
          ['ActivateEsim', 2],
          ['OrderDevice', 5],
          ['SetCallForwarding', 3],
        ] as const)
        emitCrm(ctx, t + r.int(20_000, 10 * MINUTE), {
          agent: portalAgent,
          customer,
          action,
          verification: 'PortalLogin',
          ip: '10.20.7.14',
        })
        if (action === 'ActivateEsim')
          emitSimChange(ctx, t + r.int(11 * MINUTE, 14 * MINUTE), {
            customer,
            agent: portalAgent,
            type: 'EsimActivation',
          })
      }
    }
  },
}
