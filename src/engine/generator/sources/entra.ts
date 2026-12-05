// Entra ID beyond sign-ins: the directory audit log (AuditLogs) and every call
// to Microsoft Graph (MicrosoftGraphActivityLogs). Column names and types follow
// the Azure Monitor table references. The consent rows follow what the
// Azure-Sentinel detections parse: OperationName "Consent to application",
// Category ApplicationManagement, LoggedByService "Core Directory", the user in
// InitiatedBy.user, the app as a ServicePrincipal in TargetResources with
// ConsentAction.Permissions in modifiedProperties.
import type { HourCtx, Source } from '../context'
import { fnv1a } from '../rng'
import { officeActivity } from '../time'
import type { Row, Value } from '../types'
import type { Employee } from '../world'
import { TENANT_ID } from './office'
import { employeeIp } from './signin'

/** The Microsoft Graph resource, as every delegated grant names it. */
export const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000'

export interface CloudApp {
  name: string
  appId: string
  /** The app's service principal in this tenant. */
  spId: string
  publisher: string
  verified: boolean
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'

/** A stable id from a label, shaped like a GUID, without touching any random stream. */
export function guid(label: string): string {
  const h = [0, 1, 2, 3].map((i) => fnv1a(`${label}:${i}`).toString(16).padStart(8, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** A third-party app with its ids derived from the name, so every seed and every row agree. */
export function cloudApp(name: string, publisher: string, verified: boolean): CloudApp {
  return { name, appId: guid(`app:${name}`), spId: guid(`sp:${name}`), publisher, verified }
}

// Low-impact apps people add themselves: sign-in and profile only, the kind
// the default consent policy lets a user approve. Fictional publishers.
const EVERYDAY_APPS: CloudApp[] = [
  cloudApp('Vergaderkamer Boeken', 'Planbord Software BV', true),
  cloudApp('Notulen Assistent', 'Werkplek Tools BV', true),
  cloudApp('Reisdeclaratie', 'Declarant BV', true),
]
const LOW_SCOPES = ['openid profile email User.Read', 'openid profile User.Read', 'User.Read']

export interface AuditInitiator {
  user?: { e: Employee; ip: string }
  app?: { name: string; appId: string; spId: string }
}

export interface AuditTarget {
  id: string
  displayName: string | null
  type: 'User' | 'Group' | 'ServicePrincipal' | 'Application' | 'Other'
  userPrincipalName?: string
  modifiedProperties?: { displayName: string; oldValue: string | null; newValue: string | null }[]
}

/** One AuditLogs row. Dynamic columns hold objects, the way the KQL engine reads them. */
export function auditRow(
  ctx: HourCtx,
  t: number,
  o: {
    operation: string
    category: string
    operationType: 'Add' | 'Assign' | 'Update' | 'Delete' | 'Unassign'
    by: AuditInitiator
    targets: AuditTarget[]
    result?: 'success' | 'failure'
    correlationId?: string
    additional?: { key: string; value: string }[]
  },
): Row {
  const r = ctx.rng
  const correlationId = o.correlationId ?? r.uuid()
  const initiatedBy: Record<string, Value> = o.by.user
    ? {
        user: {
          id: o.by.user.e.objectId,
          displayName: null,
          userPrincipalName: o.by.user.e.upn,
          ipAddress: o.by.user.ip,
          roles: [],
        },
      }
    : {
        app: {
          appId: o.by.app?.appId ?? null,
          displayName: o.by.app?.name ?? null,
          servicePrincipalId: o.by.app?.spId ?? null,
          servicePrincipalName: null,
        },
      }
  return {
    Id: `Directory_${correlationId}_${r.hex(5).toUpperCase()}_${r.int(10_000_000, 99_999_999)}`,
    OperationName: o.operation,
    OperationVersion: '1.0',
    Category: o.category,
    Result: o.result ?? 'success',
    ResultType: '',
    ResultSignature: 'None',
    ResultDescription: '',
    ResultReason: '',
    DurationMs: 0,
    ActivityDateTime: t,
    ActivityDisplayName: o.operation,
    AADOperationType: o.operationType,
    AADTenantId: TENANT_ID,
    CorrelationId: correlationId,
    Identity: o.by.user ? o.by.user.e.displayName : (o.by.app?.name ?? ''),
    Level: '4',
    Location: 'EU',
    LoggedByService: 'Core Directory',
    InitiatedBy: initiatedBy,
    TargetResources: o.targets.map((x) => ({
      id: x.id,
      displayName: x.displayName,
      type: x.type,
      userPrincipalName: x.userPrincipalName ?? null,
      modifiedProperties: x.modifiedProperties ?? [],
      administrativeUnits: [],
    })),
    AdditionalDetails: o.additional ?? [],
    Resource: 'Microsoft.aadiam',
    ResourceGroup: 'Microsoft.aadiam',
    ResourceId: `/tenants/${TENANT_ID}/providers/Microsoft.aadiam`,
    ResourceProvider: 'Microsoft.aadiam',
    SourceSystem: 'Azure AD',
  }
}

/**
 * A user consents to an app for themselves: on the first consent in the tenant
 * the app's service principal is added, then the delegated grant, then the
 * consent itself. Three rows under one CorrelationId, as the portal shows them.
 */
export function emitConsent(
  ctx: HourCtx,
  t: number,
  e: Employee,
  ip: string,
  app: CloudApp,
  scopes: string,
  firstInTenant: boolean,
): void {
  const correlationId = ctx.rng.uuid()
  const by = { user: { e, ip } }
  const sp: AuditTarget = { id: app.spId, displayName: app.name, type: 'ServicePrincipal' }
  if (firstInTenant)
    ctx.emit(
      'AuditLogs',
      t,
      auditRow(ctx, t, {
        operation: 'Add service principal',
        category: 'ApplicationManagement',
        operationType: 'Add',
        by,
        correlationId,
        targets: [
          {
            ...sp,
            modifiedProperties: [
              { displayName: 'AccountEnabled', oldValue: '[]', newValue: '[true]' },
              { displayName: 'AppPrincipalId', oldValue: '[]', newValue: `["${app.appId}"]` },
              { displayName: 'DisplayName', oldValue: '[]', newValue: `["${app.name}"]` },
            ],
          },
        ],
      }),
    )
  ctx.emit(
    'AuditLogs',
    t + 400,
    auditRow(ctx, t + 400, {
      operation: 'Add delegated permission grant',
      category: 'ApplicationManagement',
      operationType: 'Assign',
      by,
      correlationId,
      targets: [
        {
          id: guid('sp:Microsoft Graph'),
          displayName: null,
          type: 'ServicePrincipal',
          modifiedProperties: [
            {
              displayName: 'DelegatedPermissionGrant.Scope',
              oldValue: null,
              newValue: `"${scopes}"`,
            },
            {
              displayName: 'DelegatedPermissionGrant.ConsentType',
              oldValue: null,
              newValue: '"Principal"',
            },
          ],
        },
        { ...sp },
      ],
    }),
  )
  ctx.emit(
    'AuditLogs',
    t + 700,
    auditRow(ctx, t + 700, {
      operation: 'Consent to application',
      category: 'ApplicationManagement',
      operationType: 'Assign',
      by,
      correlationId,
      targets: [
        {
          ...sp,
          modifiedProperties: [
            { displayName: 'ConsentContext.IsAdminConsent', oldValue: null, newValue: '"False"' },
            { displayName: 'ConsentContext.IsAppOnly', oldValue: null, newValue: '"False"' },
            { displayName: 'ConsentContext.OnBehalfOfAll', oldValue: null, newValue: '"False"' },
            {
              displayName: 'ConsentAction.Permissions',
              oldValue: null,
              newValue: `"[] => [[ConsentType: Principal, Scope: ${scopes}]]; "`,
            },
            {
              displayName: 'TargetId.ServicePrincipalNames',
              oldValue: null,
              newValue: `"${app.appId}"`,
            },
          ],
        },
      ],
      additional: [
        { key: 'User-Agent', value: BROWSER_UA },
        { key: 'AppId', value: app.appId },
      ],
    }),
  )
}

/** One call to Microsoft Graph, by a user's app or by an app on a user's behalf. */
export function graphRow(
  ctx: HourCtx,
  t: number,
  o: {
    e: Employee
    ip: string
    appId: string
    spId: string
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
    uri: string
    scopes: string
    userAgent: string
    status?: number
    size?: number
    sessionId?: string
    tokenIssuedAt?: number
    signInActivityId?: string
    /** 0 public client, 1 client secret, 2 certificate. */
    clientAuth?: 0 | 1 | 2
  },
): Row {
  const r = ctx.rng
  return {
    AadTenantId: TENANT_ID,
    TenantId: TENANT_ID,
    ApiVersion: o.uri.includes('/beta/') ? 'beta' : 'v1.0',
    AppId: o.appId,
    ClientAuthMethod: o.clientAuth ?? 0,
    ClientRequestId: r.uuid(),
    ConditionalAccessStatus: '',
    DeviceId: '',
    DurationMs: r.int(40, o.method === 'GET' ? 900 : 1600),
    IdentityProvider: `https://sts.windows.net/${TENANT_ID}/`,
    IPAddress: o.ip,
    Location: 'West Europe',
    OperationId: r.uuid(),
    RequestId: r.uuid(),
    RequestMethod: o.method,
    RequestUri: o.uri,
    ResponseSizeBytes: o.size ?? (o.method === 'GET' ? r.int(900, 60_000) : 0),
    ResponseStatusCode: o.status ?? (o.method === 'POST' ? 202 : 200),
    Roles: '',
    Scopes: o.scopes,
    ServicePrincipalId: o.spId,
    SessionId: o.sessionId ?? r.uuid(),
    SignInActivityId: o.signInActivityId ?? r.hex(22),
    TokenIssuedAt: o.tokenIssuedAt ?? t - r.int(60_000, 50 * 60_000),
    UniqueTokenId: r.hex(22),
    UserAgent: o.userAgent,
    UserId: o.e.objectId,
    Wids: '',
  }
}

// Microsoft's own clients call Graph all day: Teams for presence and chats,
// Outlook for the calendar. The volume here is a sliver of a real tenant.
const FIRST_PARTY: { name: string; appId: string; ua: string; calls: [string, string][] }[] = [
  {
    name: 'Microsoft Teams',
    appId: '1fec8e78-bce4-4aaf-ab1b-5451cc387264',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0 Teams/24335.208.3315.1951',
    calls: [
      ['GET', 'https://graph.microsoft.com/v1.0/me'],
      ['GET', 'https://graph.microsoft.com/v1.0/me/joinedTeams'],
      ['GET', 'https://graph.microsoft.com/beta/me/presence'],
      ['GET', 'https://graph.microsoft.com/v1.0/me/chats?$top=50'],
    ],
  },
  {
    name: 'Microsoft Office',
    appId: 'd3590ed6-52b3-4102-aeff-aad2292ab01c',
    ua: 'Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.18129; Pro)',
    calls: [
      [
        'GET',
        'https://graph.microsoft.com/v1.0/me/calendarView?startDateTime={d}T00:00:00Z&endDateTime={d}T23:59:59Z',
      ],
      ['GET', 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta'],
      ['GET', 'https://graph.microsoft.com/v1.0/me/photo/$value'],
    ],
  },
]

export const graphSource: Source = {
  name: 'graph',
  run(ctx) {
    const r = ctx.rng
    const act = 0.03 + 0.97 * officeActivity(ctx.hourStart)
    const n = r.poisson(ctx.world.employees.length * 0.12 * act * ctx.density)
    const day = new Date(ctx.hourStart).toISOString().slice(0, 10)
    for (let i = 0; i < n; i++) {
      const e = r.pick(ctx.world.employees)
      const app = r.pick(FIRST_PARTY)
      const [method, uri] = r.pick(app.calls)
      const t = ctx.hourStart + r.int(0, 3599_000)
      ctx.emit(
        'MicrosoftGraphActivityLogs',
        t,
        graphRow(ctx, t, {
          e,
          ip: employeeIp(ctx, e),
          appId: app.appId,
          spId: guid(`sp:${app.name}`),
          method: method as 'GET',
          uri: uri.replaceAll('{d}', day),
          scopes:
            app.name === 'Microsoft Teams'
              ? 'Chat.ReadWrite Presence.Read.All User.Read'
              : 'Calendars.ReadWrite Mail.ReadWrite User.Read',
          userAgent: app.ua,
          sessionId: guid(`session:${e.upn}:${day}`),
        }),
      )
    }
  },
}

/** The directory's working day: helpdesk resets, group changes, now and then a harmless app. */
export const auditSource: Source = {
  name: 'audit',
  run(ctx) {
    const r = ctx.rng
    const act = officeActivity(ctx.hourStart)
    const n = r.poisson((0.4 + ctx.world.employees.length * 0.008 * act) * ctx.density)
    const admins = ctx.world.employees.filter((e) => e.isAdmin)
    for (let i = 0; i < n; i++) {
      const t = ctx.hourStart + r.int(0, 3599_000)
      const e = r.pick(ctx.world.employees)
      const admin = admins.length ? r.pick(admins) : e
      const adminBy = { user: { e: admin, ip: ctx.world.ip.egress[admin.site] ?? admin.homeIp } }
      const user: AuditTarget = {
        id: e.objectId,
        displayName: null,
        type: 'User',
        userPrincipalName: e.upn,
      }
      const kind = r.weighted([
        ['update', 40],
        ['group', 30],
        ['reset', 14],
        ['self', 10],
        ['consent', 6],
      ] as const)
      if (kind === 'consent') {
        const app = r.pick(EVERYDAY_APPS)
        emitConsent(ctx, t, e, employeeIp(ctx, e), app, r.pick(LOW_SCOPES), false)
      } else if (kind === 'update') {
        ctx.emit(
          'AuditLogs',
          t,
          auditRow(ctx, t, {
            operation: 'Update user',
            category: 'UserManagement',
            operationType: 'Update',
            by: adminBy,
            targets: [
              {
                ...user,
                modifiedProperties: [
                  {
                    displayName: r.pick(['JobTitle', 'Department', 'TelephoneNumber', 'Manager']),
                    oldValue: null,
                    newValue: null,
                  },
                ],
              },
            ],
          }),
        )
      } else if (kind === 'group') {
        const group = `GRP-${r.pick(['Sales', 'Finance', 'Projecten', 'Klantenservice', 'Netwerkbeheer', 'Teams-Algemeen'])}`
        ctx.emit(
          'AuditLogs',
          t,
          auditRow(ctx, t, {
            operation: r.chance(0.8) ? 'Add member to group' : 'Remove member from group',
            category: 'GroupManagement',
            operationType: 'Assign',
            by: adminBy,
            targets: [user, { id: guid(`group:${group}`), displayName: group, type: 'Group' }],
          }),
        )
      } else if (kind === 'reset') {
        ctx.emit(
          'AuditLogs',
          t,
          auditRow(ctx, t, {
            operation: 'Reset user password',
            category: 'UserManagement',
            operationType: 'Update',
            by: adminBy,
            targets: [user],
          }),
        )
      } else {
        ctx.emit(
          'AuditLogs',
          t,
          auditRow(ctx, t, {
            operation: 'Change user password',
            category: 'UserManagement',
            operationType: 'Update',
            by: { user: { e, ip: employeeIp(ctx, e) } },
            targets: [user],
          }),
        )
      }
    }
  },
}
