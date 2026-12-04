// Entra ID interactive sign-ins. ResultType is a string, like in Sentinel.
// Codes used here are the ones an analyst sees every day.
import type { HourCtx, Source } from '../context'
import { officeActivity } from '../time'
import { USER_AGENTS } from '../names'
import type { Employee } from '../world'
import type { Row } from '../types'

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
}

const NL_CITIES: Record<string, [string, number, number]> = {
  'HQ Utrecht': ['Utrecht', 52.0908, 5.1222],
  Groningen: ['Groningen', 53.2194, 6.5665],
  Rotterdam: ['Rotterdam', 51.9225, 4.4792],
  Thuis: ['Amersfoort', 52.1561, 5.3878],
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
      deviceId: managed ? (o.deviceId ?? (ws ? entraDeviceId(ws.deviceId) : r.uuid())) : '',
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
            (o.networkType === undefined && o.ip.startsWith('198.51.100.1'))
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
      ctx.emit(
        'SigninLogs',
        t,
        signinRow(ctx, e, {
          ip: ctx.world.ip.foreignIp(r),
          resultType: '0',
          mfaPassed: true,
          at: t,
          location: place,
          networkType: null,
          deviceId: null,
          risk: r.chance(0.5) ? 'low' : 'none',
          riskEventTypes: r.chance(0.5) ? ['unfamiliarFeatures'] : [],
        }),
      )
    }
  },
}
