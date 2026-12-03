// SPF, DKIM, DMARC and composite authentication, the way Defender for Office
// reports them in EmailEvents.AuthenticationDetails. Simplified on purpose,
// but every verdict follows the real rule: SPF checks the connecting IP against
// the MAIL FROM domain, DKIM checks the signature domain, DMARC needs one of
// the two to pass AND align with the visible From domain.
import type { MailDomainPolicy } from './world'

export type SpfResult = 'pass' | 'fail' | 'softfail' | 'neutral' | 'none' | 'temperror'
export type DkimResult = 'pass' | 'fail' | 'none'
export type DmarcResult = 'pass' | 'fail' | 'none' | 'bestguesspass'
export type CompAuthResult = 'pass' | 'fail' | 'softpass' | 'none'

export interface MailAuthInput {
  /** Policy of the MAIL FROM (envelope) domain, if it publishes one. */
  mailFromPolicy: MailDomainPolicy | undefined
  mailFromDomain: string
  /** Policy of the visible From domain, if it publishes one. */
  fromPolicy: MailDomainPolicy | undefined
  fromDomain: string
  senderIp: string
  /** Domain in the DKIM signature, null when the message is unsigned. */
  dkimDomain: string | null
  /** True when the signature does not verify (body changed, wrong key). */
  dkimBroken?: boolean
  /** Policy of the DKIM signing domain. */
  dkimPolicy?: MailDomainPolicy | undefined
}

export interface MailAuthResult {
  SPF: SpfResult
  DKIM: DkimResult
  DMARC: DmarcResult
  CompAuth: CompAuthResult
  /** Defender's compauth reason code, three digits. */
  Reason: string
}

function organizational(domain: string): string {
  const parts = domain.toLowerCase().split('.')
  return parts.length <= 2 ? domain.toLowerCase() : parts.slice(-2).join('.')
}

/** Relaxed alignment: organizational domains match. */
export function aligned(a: string, b: string): boolean {
  return organizational(a) === organizational(b)
}

export function evaluateMailAuth(input: MailAuthInput): MailAuthResult {
  const { mailFromPolicy, fromPolicy, senderIp, dkimDomain } = input

  let SPF: SpfResult
  if (!mailFromPolicy || !mailFromPolicy.spf) SPF = 'none'
  else if (mailFromPolicy.ips.includes(senderIp)) SPF = 'pass'
  else
    SPF =
      mailFromPolicy.dmarc === 'reject' || mailFromPolicy.dmarc === 'quarantine'
        ? 'fail'
        : 'softfail'

  let DKIM: DkimResult
  if (!dkimDomain) DKIM = 'none'
  else if (input.dkimBroken) DKIM = 'fail'
  else if (input.dkimPolicy && input.dkimPolicy.dkim) DKIM = 'pass'
  else DKIM = 'fail'

  const spfAligned = SPF === 'pass' && aligned(input.mailFromDomain, input.fromDomain)
  const dkimAligned =
    DKIM === 'pass' && dkimDomain !== null && aligned(dkimDomain, input.fromDomain)

  let DMARC: DmarcResult
  if (!fromPolicy || fromPolicy.dmarc === null)
    DMARC = spfAligned || dkimAligned ? 'bestguesspass' : 'none'
  else DMARC = spfAligned || dkimAligned ? 'pass' : 'fail'

  let CompAuth: CompAuthResult
  let Reason: string
  if (DMARC === 'pass') {
    CompAuth = 'pass'
    Reason = '100'
  } else if (DMARC === 'bestguesspass') {
    CompAuth = 'pass'
    Reason = '109'
  } else if (DMARC === 'fail') {
    CompAuth = 'fail'
    Reason = fromPolicy?.dmarc === 'reject' ? '000' : '001'
  } else if (SPF === 'pass' || DKIM === 'pass') {
    // Authenticated but not aligned and no DMARC policy: implicit authentication.
    CompAuth = 'softpass'
    Reason = '601'
  } else if (SPF === 'none' && DKIM === 'none') {
    CompAuth = 'none'
    Reason = '000'
  } else {
    CompAuth = 'fail'
    Reason = '001'
  }
  return { SPF, DKIM, DMARC, CompAuth, Reason }
}
