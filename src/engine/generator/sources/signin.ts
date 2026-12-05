// Entra ID interactive sign-ins. ResultType is a string, like in Sentinel.
// Codes used here are the ones an analyst sees every day.
import type { HourCtx, Source } from '../context'
import { officeActivity } from '../time'
import { USER_AGENTS } from '../names'
import type { Employee } from '../world'
import type { Row } from '../types'
import { fnv1a } from '../rng'
import { TENANT_ID } from './office'

export const APPS: readonly [{ name: string; id: string; resource: string }, number][] = [
  [
    {
      name: 'Microsoft Teams',
      id: '1fec8e78-bce4-4aaf-ab1b-5451cc387264',
      resource: 'Microsoft Graph',
    },
    25,
  ],
  [
    {
      name: 'Office 365 Exchange Online',
      id: '00000002-0000-0ff1-ce00-000000000000',
      resource: 'Office 365 Exchange Online',
    },
    15,
  ],
  [
    {
      name: 'Microsoft Office',
      id: 'd3590ed6-52b3-4102-aeff-aad2292ab01c',
      resource: 'Microsoft Graph',
    },
    15,
  ],
  [
    {
      name: 'OfficeHome',
      id: '4765445b-32c6-49b0-83e6-1d93765276ca',
      resource: 'Office 365 SharePoint Online',
    },
    10,
  ],
  [
    {
      name: 'Windows Sign In',
      id: '38aa3b87-a06d-4817-b275-7a316988d93b',
      resource: 'Microsoft Graph',
    },
    12,
  ],
  [
    {
      name: 'Microsoft 365 SharePoint Online',
      id: '00000003-0000-0ff1-ce00-000000000000',
      resource: 'Office 365 SharePoint Online',
    },
    8,
  ],
  [
    {
      name: 'Microsoft Authentication Broker',
      id: '29d9ed98-a469-4536-ade2-f981bc1d605e',
      resource: 'Device Registration Service',
    },
    5,
  ],
  [
    {
      name: 'Outlook Mobile',
      id: '27922004-5251-4030-b22d-91ecd9a37ea4',
      resource: 'Office 365 Exchange Online',
    },
    6,
  ],
  [
    {
      name: 'My Apps',
      id: '2793995e-0a7d-40d7-bd35-6968ba142197',
      resource: 'Windows Azure Active Directory',
    },
    2,
  ],
  [
    {
      name: 'Azure Portal',
      id: 'c44b4083-3bb0-49c1-b47d-974e53cbdf3c',
      resource: 'Windows Azure Service Management API',
    },
    1,
  ],
  [
    {
      name: 'Noordkabel CRM',
      id: 'a3d2f6c1-7b8e-4f1a-9c2d-5e6f7a8b9c0d',
      resource: 'Noordkabel CRM API',
    },
    12,
  ],
]

export const RESULT: Record<string, { description: string; failureReason: string }> = {
  '0': { description: '', failureReason: 'Other.' },
  '50126': {
    description: 'Error validating credentials due to invalid username or password.',
    failureReason: 'Error validating credentials due to invalid username or password.',
  },
  '50074': {
    description: 'Strong Authentication is required.',
    failureReason: 'Strong Authentication is required.',
  },
  '50076': {
    description:
      'Due to a configuration change made by your administrator, or because you moved to a new location, you must use multi-factor authentication to access',
    failureReason:
      'Due to a configuration change made by your administrator, or because you moved to a new location, you must use multi-factor authentication to access',
  },
  '50058': {
    description: 'Session information is not sufficient for single-sign-on.',
    failureReason: 'Session information is not sufficient for single-sign-on.',
  },
  '50140': {
    description:
      "This error occurred due to 'Keep me signed in' interrupt when the user was signing-in.",
    failureReason:
      "This error occurred due to 'Keep me signed in' interrupt when the user was signing-in.",
  },
  '50053': {
    description:
      'Account is locked because user tried to sign in too many times with an incorrect user ID or password.',
    failureReason:
      'Account is locked because user tried to sign in too many times with an incorrect user ID or password.',
  },
  '50057': {
    description: 'User account is disabled. The account has been disabled by an administrator.',
    failureReason: 'User account is disabled. The account has been disabled by an administrator.',
  },
  '50072': {
    description: 'User needs to enroll for second factor authentication (interactive).',
    failureReason: 'User needs to enroll for second factor authentication (interactive).',
  },
  '500121': {
    description: 'Authentication failed during strong authentication request.',
    failureReason: 'Authentication failed during strong authentication request.',
  },
  '53003': {
    description:
      'Access has been blocked by Conditional Access policies. The access policy does not allow token issuance.',
    failureReason:
      'Access has been blocked by Conditional Access policies. The access policy does not allow token issuance.',
  },
  '53000': {
    description:
      'Device is not in required device state: {state}. Conditional Access policy requires a compliant device, and the device is not compliant.',
    failureReason:
      'Device is not in required device state: compliant. Conditional Access policy requires a compliant device, and the device is not compliant.',
  },
  '50155': {
    description: 'Device authentication failed for this user.',
    failureReason: 'Device authentication failed for this user.',
  },
  '50097': {
    description: 'Device authentication is required.',
    failureReason: 'Device authentication is required.',
  },
  '50133': {
    description: 'Session is invalid due to expiration or recent password change.',
    failureReason: 'Session is invalid due to expiration or recent password change.',
  },
}

const CA_POLICIES = [
  { id: 'c1f1b2a3-0000-4000-8000-000000000001', displayName: 'CA001 - Require MFA for all users' },
  {
    id: 'c1f1b2a3-0000-4000-8000-000000000002',
    displayName: 'CA002 - Block legacy authentication',
  },
  {
    id: 'c1f1b2a3-0000-4000-8000-000000000003',
    displayName: 'CA003 - Require compliant device for Office apps',
  },
  { id: 'c1f1b2a3-0000-4000-8000-000000000004', displayName: 'CA004 - Require MFA for admins' },
  { id: 'c1f1b2a3-0000-4000-8000-000000000005', displayName: 'CA005 - Block countries outside EU' },
]

const TRAVEL: readonly [
  { city: string; state: string; country: string; lat: number; lon: number },
  number,
][] = [
  [{ city: 'Antwerpen', state: 'Vlaanderen', country: 'BE', lat: 51.2194, lon: 4.4025 }, 25],
  [
    { city: 'Duesseldorf', state: 'Nordrhein-Westfalen', country: 'DE', lat: 51.2277, lon: 6.7735 },
    20,
  ],
  [{ city: 'Malaga', state: 'Andalucia', country: 'ES', lat: 36.7213, lon: -4.4214 }, 15],
  [{ city: 'Paris', state: 'Ile-de-France', country: 'FR', lat: 48.8566, lon: 2.3522 }, 10],
  [{ city: 'London', state: 'England', country: 'GB', lat: 51.5074, lon: -0.1278 }, 10],
  [{ city: 'Istanbul', state: 'Istanbul', country: 'TR', lat: 41.0082, lon: 28.9784 }, 6],
  [{ city: 'Marrakesh', state: 'Marrakesh-Safi', country: 'MA', lat: 31.6295, lon: -7.9811 }, 4],
  [{ city: 'New York', state: 'New York', country: 'US', lat: 40.7128, lon: -74.006 }, 5],
  [{ city: 'Paramaribo', state: 'Paramaribo', country: 'SR', lat: 5.852, lon: -55.2038 }, 3],
  [{ city: 'Willemstad', state: 'Curacao', country: 'CW', lat: 12.1224, lon: -68.8824 }, 2],
]

const BROWSERS = [
  ['Edge 131.0.0', 55],
  ['Chrome 131.0.0', 25],
  ['Mobile Safari 18.1', 10],
  ['Chrome Mobile 131.0.0', 10],
] as const

export interface SigninOptions {
  ip: string
  location?: { city: string; state: string; country: string; lat: number; lon: number }
  networkType?: 'namedNetwork' | 'trustedNamedLocation' | null
  app?: (typeof APPS)[number][0]
  resultType?: string
  mfaPassed?: boolean
  userAgent?: string
  deviceId?: string | null
  risk?: 'none' | 'low' | 'medium' | 'high'
  riskEventTypes?: string[]
  clientApp?: string
  correlationId?: string
  /** Event time, used inside AuthenticationDetails. */
  at?: number
  /** Force the MFA method (one of the employee's), e.g. SMS for a swapped line. */
  mfaMethod?: string
  /** The phone the MFA code went to; its last digits show in MfaDetail. */
  mfaPhone?: string
  /** Entra session id. By default one per person per day, so token refreshes tie back to the sign-in. */
  sessionId?: string
}

const pad8 = (n: number) => n.toString(16).padStart(8, '0')

/** A stable uuid-shaped id from a label, without touching any random stream. */
export function stableId(label: string): string {
  const h =
    pad8(fnv1a(label)) +
    pad8(fnv1a(`${label}#2`)) +
    pad8(fnv1a(`${label}#3`)) +
    pad8(fnv1a(`${label}#4`))
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** Where one working day ends and the next starts: 04:00 UTC, 05:00 or 06:00 in Amsterdam, the quietest hour. */
const DAY_TURN = 4 * 3_600_000

/**
 * The session a person's devices hold on a given working day: the interactive
 * sign-in starts it, refreshes reuse it. The day turns in the early morning, not
 * at midnight UTC, so a night of work keeps one session.
 */
export function daySession(e: Employee, ms: number): string {
  return stableId(`session:${e.upn}:${Math.floor((ms - DAY_TURN) / 86_400_000)}`)
}

const NL_CITIES: Record<string, [string, number, number]> = {
  'HQ Utrecht': ['Utrecht', 52.0908, 5.1222],
  Groningen: ['Groningen', 53.2194, 6.5665],
  Rotterdam: ['Rotterdam', 51.9225, 4.4792],
  Thuis: ['Amersfoort', 52.1561, 5.3878],
}

/** An office egress address: the named location "Kantoren Noordkabel". Home lines share the range, not the addresses. */
function isOfficeIp(world: HourCtx['world'], ip: string): boolean {
  return Object.values(world.ip.egress).includes(ip)
}

export function signinRow(ctx: HourCtx, e: Employee, o: SigninOptions): Row {
  const r = ctx.rng
  const app = o.app ?? r.weighted(APPS)
  const resultType = o.resultType ?? '0'
  const res = RESULT[resultType] ?? { description: '', failureReason: 'Other.' }
  const browser = r.weighted(BROWSERS)
  const mobile = browser.includes('Mobile')
  const ws = ctx.world.hostByName.get(e.deviceName)
  const managed = o.deviceId === undefined ? !mobile && r.chance(0.92) : o.deviceId !== null
  const city =
    o.location ??
    (() => {
      const [c, lat, lon] = NL_CITIES[e.site]
      return {
        city: c,
        state:
          e.site === 'Groningen'
            ? 'Groningen'
            : e.site === 'Rotterdam'
              ? 'Zuid-Holland'
              : 'Utrecht',
        country: 'NL',
        lat,
        lon,
      }
    })()
  const mfa = resultType === '0' ? (o.mfaPassed ?? r.chance(0.3)) : false
  const picked = r.pick(e.mfaMethods)
  const method = o.mfaMethod ?? picked
  const correlationId = o.correlationId ?? r.uuid()
  const stepTime = new Date(o.at ?? ctx.hourStart).toISOString()
  const risk = o.risk ?? (r.chance(0.015) ? 'low' : 'none')
  const caResult =
    resultType === '53003' || resultType === '53000'
      ? 'failure'
      : resultType === '0'
        ? r.chance(0.85)
          ? 'success'
          : 'notApplied'
        : 'notApplied'
  const policies = CA_POLICIES.map((p) => ({
    id: p.id,
    displayName: p.displayName,
    enforcedGrantControls: p.displayName.includes('MFA')
      ? ['Mfa']
      : p.displayName.includes('compliant')
        ? ['CompliantDevice']
        : ['Block'],
    enforcedSessionControls: [],
    result:
      caResult === 'failure' &&
      p.displayName.includes(resultType === '53000' ? 'compliant' : 'countries')
        ? 'failure'
        : caResult === 'success' &&
            (p.displayName.includes('MFA for all') ||
              (p.displayName.includes('compliant') && managed))
          ? 'success'
          : 'notApplied',
  }))
  return {
    Id: r.uuid(),
    CorrelationId: correlationId,
    SessionId: o.sessionId ?? daySession(e, o.at ?? ctx.hourStart),
    UserPrincipalName: e.upn,
    UserDisplayName: e.displayName,
    UserId: e.objectId,
    AppDisplayName: app.name,
    AppId: app.id,
    ResourceDisplayName: app.resource,
    IPAddress: o.ip,
    Location: city.country,
    LocationDetails: {
      city: city.city,
      state: city.state,
      countryOrRegion: city.country,
      geoCoordinates: { latitude: city.lat, longitude: city.lon },
    },
    ResultType: resultType,
    ResultDescription: res.description,
    ResultSignature: 'None',
    Status: {
      errorCode: Number(resultType),
      failureReason: res.failureReason,
      additionalDetails:
        resultType === '0'
          ? mfa
            ? 'MFA requirement satisfied by claim in the token'
            : r.chance(0.5)
              ? 'MFA requirement satisfied by claim in the token'
              : ''
          : resultType === '50126'
            ? 'The user failed to enter the right credentials. It is expected to see some number of these errors in your logs due to users making mistakes.'
            : '',
    },
    DeviceDetail: {
      deviceId: managed ? (o.deviceId ?? deviceIdOf(ws, e)) : '',
      displayName: managed ? e.deviceName : '',
      operatingSystem: mobile
        ? browser.includes('Safari')
          ? 'Ios 18.1'
          : 'Android 15'
        : 'Windows10',
      browser,
      isCompliant: managed,
      isManaged: managed,
      trustType: managed ? 'Hybrid Azure AD joined' : '',
    },
    MfaDetail:
      mfa && o.mfaPassed !== false
        ? {
            authMethod:
              method === 'Microsoft Authenticator'
                ? 'Mobile app notification'
                : method === 'SMS'
                  ? 'Text message'
                  : method === 'FIDO2 security key'
                    ? 'FIDO2 security key'
                    : 'Phone call',
            authDetail:
              method === 'SMS' || method === 'Phone call'
                ? `+31 ******${o.mfaPhone ? o.mfaPhone.slice(-3) : r.digits(3)}`
                : '',
          }
        : {},
    AuthenticationDetails: [
      {
        authenticationStepDateTime: stepTime,
        authenticationMethod: 'Password',
        authenticationMethodDetail: 'Password in the cloud',
        succeeded: resultType !== '50126' && resultType !== '50053' && resultType !== '50057',
        authenticationStepResultDetail:
          resultType === '50126'
            ? 'Invalid username or password or Invalid on-premise username or password.'
            : 'Correct password',
        authenticationStepRequirement: 'Primary authentication',
      },
      ...(mfa
        ? [
            {
              authenticationStepDateTime: stepTime,
              authenticationMethod: method,
              authenticationMethodDetail: '',
              succeeded: true,
              authenticationStepResultDetail: 'MFA completed in Azure AD',
              authenticationStepRequirement: 'Multi-factor authentication',
            },
          ]
        : []),
      ...(resultType === '500121'
        ? [
            {
              authenticationStepDateTime: stepTime,
              authenticationMethod: method,
              authenticationMethodDetail: '',
              succeeded: false,
              authenticationStepResultDetail: 'MFA denied; user declined the authentication',
              authenticationStepRequirement: 'Multi-factor authentication',
            },
          ]
        : []),
    ],
    AuthenticationRequirement:
      mfa || resultType === '50074' || resultType === '500121'
        ? 'multiFactorAuthentication'
        : 'singleFactorAuthentication',
    ConditionalAccessStatus: caResult,
    ConditionalAccessPolicies: policies,
    RiskLevelDuringSignIn: risk,
    RiskLevelAggregated: risk === 'none' ? 'none' : risk,
    RiskState: risk === 'none' ? 'none' : 'atRisk',
    RiskDetail: 'none',
    RiskEventTypes_V2: o.riskEventTypes ?? (risk === 'none' ? [] : ['unfamiliarFeatures']),
    ClientAppUsed:
      o.clientApp ??
      (app.name === 'Windows Sign In' ||
      app.name === 'Microsoft Authentication Broker' ||
      r.chance(0.4)
        ? 'Mobile Apps and Desktop clients'
        : 'Browser'),
    UserAgent:
      o.userAgent ??
      (mobile
        ? USER_AGENTS[browser.includes('Safari') ? 2 : 3]
        : browser.startsWith('Edge')
          ? USER_AGENTS[0]
          : USER_AGENTS[1]),
    IsInteractive: true,
    NetworkLocationDetails:
      o.networkType === null
        ? []
        : o.networkType === 'trustedNamedLocation' ||
            (o.networkType === undefined && isOfficeIp(ctx.world, o.ip))
          ? [
              { networkType: 'trustedNamedLocation', networkNames: ['Kantoren Noordkabel'] },
              {
                networkType: 'namedNetwork',
                networkNames: [e.site === 'Thuis' ? 'HQ Utrecht' : e.site],
              },
            ]
          : [],
  }
}

/** Entra device id of a host, derived from its MDE device id. */
/**
 * The Entra device id of someone's own laptop: from the host when the estate
 * models it, otherwise derived from the device name, so it is the same on every
 * sign-in and in both sign-in tables. A new id per sign-in reads as a new device.
 */
function deviceIdOf(ws: { deviceId: string } | undefined, e: Employee): string {
  return ws ? entraDeviceId(ws.deviceId) : stableId(`device:${e.deviceName || e.upn}`)
}

export function entraDeviceId(deviceId: string): string {
  const h = deviceId.padEnd(32, '0')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export function employeeIp(ctx: HourCtx, e: Employee): string {
  const r = ctx.rng
  if (e.site === 'Thuis') return r.chance(0.7) ? e.homeIp : r.pick(ctx.world.ip.vpnPool)
  if (e.usesVpn && r.chance(0.25)) return e.homeIp
  return ctx.world.ip.egress[e.site]
}

export const signinSource: Source = {
  name: 'signin',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    const n = r.poisson(ctx.world.employees.length * 0.7 * act * ctx.density)
    for (let i = 0; i < n; i++) {
      const e = r.pick(ctx.world.employees)
      const t = ctx.hourStart + r.int(0, 3599_000)
      const ip = employeeIp(ctx, e)
      const outcome = r.weighted([
        ['0', 87.5],
        ['50126', 2.5],
        ['50074', 3],
        ['50058', 2.5],
        ['50140', 1.5],
        ['50076', 0.8],
        ['500121', 0.6],
        ['50133', 0.4],
        ['53000', 0.3],
        ['50155', 0.2],
        ['50072', 0.2],
        ['50097', 0.3],
        ['50057', 0.05],
        ['53003', 0.1],
      ] as const)
      if (outcome === '50126') {
        // Mistyped password: one to three failures then usually a success on the same correlation chain.
        const tries = r.weighted([
          [1, 65],
          [2, 28],
          [3, 7],
        ] as const)
        for (let k = 0; k < tries; k++)
          ctx.emit(
            'SigninLogs',
            t + k * r.int(4000, 25_000),
            signinRow(ctx, e, { ip, resultType: '50126', at: t + k * 10_000 }),
          )
        if (r.chance(0.85))
          ctx.emit(
            'SigninLogs',
            t + tries * 15_000 + r.int(2000, 20_000),
            signinRow(ctx, e, { ip, resultType: '0', at: t + tries * 15_000 }),
          )
      } else if (outcome === '50074' || outcome === '50076') {
        // MFA interrupt followed by the completed sign-in.
        const corr = r.uuid()
        ctx.emit(
          'SigninLogs',
          t,
          signinRow(ctx, e, { ip, resultType: outcome, correlationId: corr, at: t }),
        )
        ctx.emit(
          'SigninLogs',
          t + r.int(5000, 60_000),
          signinRow(ctx, e, {
            ip,
            resultType: '0',
            mfaPassed: true,
            correlationId: corr,
            at: t + 20_000,
          }),
        )
      } else {
        ctx.emit('SigninLogs', t, signinRow(ctx, e, { ip, resultType: outcome, at: t }))
      }
    }
    // Travel: a colleague abroad for work or holiday, a handful per week, mostly inside the EU.
    const abroad = r.poisson(0.12 * act * ctx.density + 0.01)
    for (let i = 0; i < abroad; i++) {
      const e = r.pick(ctx.world.employees)
      const place = r.weighted(TRAVEL)
      const t = ctx.hourStart + r.int(0, 3599_000)
      const ip = ctx.world.ip.foreignIp(r)
      const flagged = r.chance(0.5)
      ctx.emit(
        'SigninLogs',
        t,
        signinRow(ctx, e, {
          ip,
          resultType: '0',
          mfaPassed: true,
          at: t,
          location: place,
          networkType: null,
          deviceId: null,
          risk: flagged ? 'low' : 'none',
          riskEventTypes: flagged ? ['unfamiliarFeatures'] : [],
        }),
      )
      // a real-time detection is written next to the sign-in; nobody acts on a low one abroad
      if (flagged)
        ctx.emit(
          'AADUserRiskEvents',
          t + r.int(20_000, 90_000),
          riskEventRow(ctx, e, {
            type: 'unfamiliarFeatures',
            level: 'low',
            timing: 'realtime',
            ip,
            activityAt: t,
            detectedAt: t + r.int(10_000, 60_000),
            location: place,
          }),
        )
    }
  },
}

// ---------------------------------------------------------------------------
// Privacy VPN: a few colleagues run a consumer VPN at home, also when they open
// their mail. Identity Protection flags every such sign-in in real time as
// anonymizedIPAddress (medium), MFA passes, and that is the whole story. It is
// noise that looks like the start of an attack, and it is why an analyst checks
// the history of the IP and the person before calling it a takeover.
// Exits come from 203.0.113.2-19; attackers in the shifts use .20 and up.

const VPN_EXITS: readonly { ip: string; place: SigninOptions['location'] & object }[] = [
  {
    ip: '203.0.113.7',
    place: { city: 'Zurich', state: 'Zurich', country: 'CH', lat: 47.3769, lon: 8.5417 },
  },
  {
    ip: '203.0.113.12',
    place: { city: 'Stockholm', state: 'Stockholm', country: 'SE', lat: 59.3293, lon: 18.0686 },
  },
  {
    ip: '203.0.113.15',
    place: { city: 'Frankfurt am Main', state: 'Hessen', country: 'DE', lat: 50.1109, lon: 8.6821 },
  },
]

/** The people with the habit: fixed per world, so the same names come back all week. */
export function vpnHabitUsers(employees: readonly Employee[]): Employee[] {
  if (employees.length < 50) return []
  return [17, 211, 1303].map((i) => employees[i % employees.length])
}

export const privacyVpnSource: Source = {
  name: 'privacy-vpn',
  run(ctx) {
    const r = ctx.rng
    const local = new Date(ctx.hourStart).getUTCHours() + 1
    // at home: mornings before work, evenings, weekends; rarely in the night
    const rate = local >= 7 && local <= 23 ? 0.035 : 0.004
    for (const e of vpnHabitUsers(ctx.world.employees)) {
      if (!r.chance(rate * ctx.density)) continue
      const exit = VPN_EXITS[fnv1a(e.upn) % VPN_EXITS.length]
      const t = ctx.hourStart + r.int(0, 3599_000)
      ctx.emit(
        'SigninLogs',
        t,
        signinRow(ctx, e, {
          ip: exit.ip,
          resultType: '0',
          mfaPassed: true,
          at: t,
          location: exit.place,
          networkType: null,
          risk: 'medium',
          riskEventTypes: ['anonymizedIPAddress'],
        }),
      )
      ctx.emit(
        'AADUserRiskEvents',
        t + r.int(20_000, 90_000),
        riskEventRow(ctx, e, {
          type: 'anonymizedIPAddress',
          level: 'medium',
          timing: 'realtime',
          ip: exit.ip,
          activityAt: t,
          detectedAt: t + r.int(5_000, 40_000),
          location: exit.place,
        }),
      )
    }
  },
}

// ---------------------------------------------------------------------------
// Non-interactive sign-ins: the token refreshes of Outlook, Teams and OneDrive
// that run all day without anyone typing a password. In a real tenant there are
// ten or more for every interactive sign-in; here about one and a half, so a
// shift still loads in seconds. Every detail column is a JSON string.

export const NI_APPS: readonly [{ name: string; id: string; resource: string }, number][] = [
  [
    {
      name: 'Microsoft Office',
      id: 'd3590ed6-52b3-4102-aeff-aad2292ab01c',
      resource: 'Office 365 Exchange Online',
    },
    30,
  ],
  [
    {
      name: 'Microsoft Teams',
      id: '1fec8e78-bce4-4aaf-ab1b-5451cc387264',
      resource: 'Microsoft Graph',
    },
    28,
  ],
  [
    {
      name: 'OneDrive SyncEngine',
      id: 'ab9b8c07-8f02-4f72-87fa-80105867a763',
      resource: 'Office 365 SharePoint Online',
    },
    16,
  ],
  [
    {
      name: 'Outlook Mobile',
      id: '27922004-5251-4030-b22d-91ecd9a37ea4',
      resource: 'Office 365 Exchange Online',
    },
    10,
  ],
  [
    {
      name: 'Microsoft Authentication Broker',
      id: '29d9ed98-a469-4536-ade2-f981bc1d605e',
      resource: 'Windows Azure Active Directory',
    },
    8,
  ],
  [
    {
      name: 'One Outlook Web',
      id: '9199bf20-a13f-4107-85dc-02114787ef48',
      resource: 'Office 365 Exchange Online',
    },
    8,
  ],
]

const NI_RESULT: Record<string, string> = {
  '0': '',
  '50133': 'Session is invalid due to expiration or recent password change.',
  '70044':
    'The session has expired or is invalid due to sign-in frequency checks by conditional access.',
  '50173':
    'The provided grant has expired due to it being revoked, and a fresh auth token is needed.',
}

export interface NonInteractiveOptions {
  ip: string
  at: number
  app?: (typeof NI_APPS)[number][0]
  sessionId?: string
  resultType?: string
  location?: SigninOptions['location']
  /** No registered device: a replayed token from somewhere else. */
  noDevice?: boolean
  userAgent?: string
  tokenType?: 'refreshToken' | 'primaryRefreshToken' | 'none'
  correlationId?: string
}

function homeLocation(e: Employee) {
  const [c, lat, lon] = NL_CITIES[e.site]
  const state =
    e.site === 'Groningen' ? 'Groningen' : e.site === 'Rotterdam' ? 'Zuid-Holland' : 'Utrecht'
  return { city: c, state, country: 'NL', lat, lon }
}

export function nonInteractiveRow(ctx: HourCtx, e: Employee, o: NonInteractiveOptions): Row {
  const r = ctx.rng
  const app = o.app ?? r.weighted(NI_APPS)
  const resultType = o.resultType ?? '0'
  const place = o.location ?? homeLocation(e)
  const mobile = app.name === 'Outlook Mobile'
  const web = app.name === 'One Outlook Web'
  const ws = ctx.world.hostByName.get(e.deviceName)
  const managed = !o.noDevice && !mobile && !web
  const stepTime = new Date(o.at).toISOString()
  const reason = NI_RESULT[resultType] ?? ''
  const trusted = !o.noDevice && isOfficeIp(ctx.world, o.ip)
  return {
    Id: r.uuid(),
    CorrelationId: o.correlationId ?? r.uuid(),
    SessionId: o.sessionId ?? daySession(e, o.at),
    UserPrincipalName: e.upn,
    UserDisplayName: e.displayName,
    UserId: e.objectId,
    AppDisplayName: app.name,
    AppId: app.id,
    ResourceDisplayName: app.resource,
    IPAddress: o.ip,
    Location: place.country,
    LocationDetails: JSON.stringify({
      city: place.city,
      state: place.state,
      countryOrRegion: place.country,
      geoCoordinates: { latitude: place.lat, longitude: place.lon },
    }),
    ResultType: resultType,
    ResultDescription: reason,
    ResultSignature: 'None',
    Status: JSON.stringify(
      resultType === '0'
        ? { errorCode: 0, additionalDetails: 'MFA requirement satisfied by claim in the token' }
        : { errorCode: Number(resultType), failureReason: reason },
    ),
    DeviceDetail: JSON.stringify({
      deviceId: managed ? deviceIdOf(ws, e) : '',
      displayName: managed ? e.deviceName : '',
      operatingSystem: mobile ? 'Ios 18.1' : 'Windows10',
      browser: web ? 'Edge 131.0.0' : mobile ? 'Mobile Safari 18.1' : '',
      isCompliant: managed,
      isManaged: managed,
      trustType: managed ? 'Hybrid Azure AD joined' : '',
    }),
    MfaDetail: '{}',
    AuthenticationDetails: JSON.stringify([
      {
        authenticationStepDateTime: stepTime,
        authenticationMethod: 'Previously satisfied',
        authenticationMethodDetail: '',
        succeeded: resultType === '0',
        authenticationStepResultDetail:
          resultType === '0' ? 'First factor requirement satisfied by claim in the token' : reason,
        authenticationStepRequirement: 'Primary authentication',
      },
    ]),
    AuthenticationRequirement: 'singleFactorAuthentication',
    ConditionalAccessStatus: 'notApplied',
    ConditionalAccessPolicies: '[]',
    RiskLevelDuringSignIn: 'none',
    RiskLevelAggregated: 'none',
    RiskState: 'none',
    RiskDetail: 'none',
    RiskEventTypes_V2: '[]',
    ClientAppUsed: web ? 'Browser' : 'Mobile Apps and Desktop clients',
    UserAgent: o.userAgent ?? (web ? USER_AGENTS[0] : mobile ? USER_AGENTS[2] : ''),
    IsInteractive: false,
    NetworkLocationDetails: JSON.stringify(
      trusted
        ? [{ networkType: 'trustedNamedLocation', networkNames: ['Kantoren Noordkabel'] }]
        : [],
    ),
    IncomingTokenType:
      o.tokenType ??
      (managed && app.name !== 'Microsoft Authentication Broker'
        ? 'primaryRefreshToken'
        : 'refreshToken'),
    UniqueTokenIdentifier: r.hex(22),
    SignInEventTypes: '["nonInteractiveUser"]',
    ProcessingTimeInMs: String(r.int(18, 160)),
    TenantId: TENANT_ID,
  }
}

export const nonInteractiveSource: Source = {
  name: 'signin-ni',
  run(ctx) {
    const r = ctx.rng
    // phones and laptops left on keep refreshing at night, so there is a floor under the office curve
    const act = 0.08 + 0.92 * officeActivity(ctx.hourStart)
    const n = r.poisson(ctx.world.employees.length * 1.05 * act * ctx.density)
    for (let i = 0; i < n; i++) {
      const e = r.pick(ctx.world.employees)
      const t = ctx.hourStart + r.int(0, 3599_000)
      const resultType = r.weighted([
        ['0', 970],
        ['50133', 8],
        ['70044', 14],
        ['50173', 8],
      ] as const)
      ctx.emit(
        'AADNonInteractiveUserSignInLogs',
        t,
        nonInteractiveRow(ctx, e, { ip: employeeIp(ctx, e), at: t, resultType }),
      )
    }
  },
}

/** An Identity Protection detection for a user, as AADUserRiskEvents stores it. */
export function riskEventRow(
  ctx: HourCtx,
  e: Employee,
  o: {
    type: string
    level: 'low' | 'medium' | 'high'
    timing: 'realtime' | 'offline'
    ip: string
    activityAt: number
    detectedAt: number
    location?: SigninOptions['location']
    requestId?: string
    correlationId?: string
    additional?: { Key: string; Value: string }[]
  },
): Row {
  const r = ctx.rng
  const place = o.location ?? homeLocation(e)
  return {
    Id: r.hex(64),
    RequestId: o.requestId ?? r.uuid(),
    CorrelationId: o.correlationId ?? r.uuid(),
    UserId: e.objectId,
    UserPrincipalName: e.upn,
    UserDisplayName: e.displayName,
    RiskEventType: o.type,
    RiskLevel: o.level,
    RiskState: 'atRisk',
    RiskDetail: 'none',
    DetectionTimingType: o.timing,
    Source: 'IdentityProtection',
    Activity: 'signin',
    ActivityDateTime: o.activityAt,
    DetectedDateTime: o.detectedAt,
    LastUpdatedDateTime: o.detectedAt,
    IpAddress: o.ip,
    Location: {
      city: place.city,
      state: place.state,
      countryOrRegion: place.country,
      geoCoordinates: { latitude: place.lat, longitude: place.lon },
    },
    AdditionalInfo: o.additional ?? [],
    TokenIssuerType: 'AzureAD',
    OperationName: 'User Risk Detection',
    TenantId: TENANT_ID,
  }
}
