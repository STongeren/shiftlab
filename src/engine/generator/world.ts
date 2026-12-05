// The fictional telco Noordkabel: people, hosts, customers, stores, agents, IP plan,
// mail domains and watchlists. Built once per seed, reused by every source.
import { Rng } from './rng'
import {
  CITIES,
  DEPARTMENTS,
  FIRST_NAMES,
  INTERNAL_DOMAIN,
  LAST_NAMES,
  MAIL_DOMAIN,
  PARTNER_DOMAINS,
  NEWSLETTER_DOMAINS,
  SITES,
  STREETS,
} from './names'

export interface Employee {
  id: string
  objectId: string
  upn: string
  email: string
  displayName: string
  samAccountName: string
  department: string
  role: string
  site: (typeof SITES)[number]
  /** Local working hours, 24h. */
  workStart: number
  workEnd: number
  deviceName: string
  isAdmin: boolean
  adminAccount: string | null
  mfaMethods: string[]
  lastPasswordChange: number
  homeIp: string
  usesVpn: boolean
}

export type HostRole =
  | 'workstation'
  | 'server'
  | 'jumphost'
  | 'dc'
  | 'mailgateway'
  | 'firewall'
  | 'proxy'
  | 'vpngateway'
  | 'nps'
  | 'fileserver'
  | 'sql'
  | 'linux'
  | 'scanner'
  | 'wsus'

export interface Host {
  name: string
  fqdn: string
  role: HostRole
  ip: string
  os: string
  site: string
  cmdbPresent: boolean
  edrAgent: boolean
  sysmon: boolean
  securityLog: boolean
  owner: string
  deviceId: string
}

export interface Customer {
  id: string
  name: string
  msisdn: string
  imsi: string
  iccid: string
  plan: string
  portalAccount: boolean
  email: string
  city: string
}

export type Channel = 'store' | 'phone' | 'portal' | 'dealer'

export interface Agent {
  id: string
  name: string
  channel: Channel
  storeId: string | null
  dealerId: string | null
  handlesSwaps: boolean
  /** Local opening hours for the agent's channel. */
  workStart: number
  workEnd: number
}

export interface Store {
  id: string
  city: string
  address: string
  kind: 'store' | 'dealer'
}

export interface MailDomainPolicy {
  domain: string
  spf: boolean
  dkim: boolean
  dmarc: 'none' | 'quarantine' | 'reject' | null
  /** Sending IPs listed in SPF. */
  ips: string[]
}

export interface World {
  seed: string
  employees: Employee[]
  employeeByUpn: Map<string, Employee>
  employeeById: Map<string, Employee>
  hosts: Host[]
  hostByName: Map<string, Host>
  workstations: Host[]
  servers: Host[]
  customers: Customer[]
  stores: Store[]
  agents: Agent[]
  mailDomains: Map<string, MailDomainPolicy>
  watchlists: Record<string, string[]>
  ip: IpPlan
  serviceAccounts: string[]
}

export interface IpPlan {
  egress: Record<string, string>
  vpnPool: string[]
  dnsServers: string[]
  homeIp: (r: Rng) => string
  foreignIp: (r: Rng) => string
  workstationIp: (r: Rng, site: string) => string
}

export function buildWorld(
  seed: string,
  options: { customers?: number; employees?: number } = {},
): World {
  const rng = new Rng(`${seed}:world`)
  const ip = buildIpPlan()
  const employees = buildEmployees(rng.fork('employees'), options.employees ?? 2500, ip)
  const hosts = buildHosts(rng.fork('hosts'), employees)
  const customers = buildCustomers(rng.fork('customers'), options.customers ?? 50000)
  const { stores, agents } = buildChannels(rng.fork('channels'))
  const mailDomains = buildMailDomains(rng.fork('mail'), ip)
  const serviceAccounts = [
    'svc_backup',
    'svc_sql',
    'svc_monitor',
    'svc_scan',
    'svc_deploy',
    'svc_crm',
  ]
  const watchlists: Record<string, string[]> = {
    Admins: employees.filter((e) => e.isAdmin).map((e) => e.adminAccount!),
    ServiceAccounts: serviceAccounts,
    Scanners: hosts.filter((h) => h.role === 'scanner').map((h) => h.ip),
    VIP: employees.filter((e) => e.department === 'Directie').map((e) => e.upn),
  }
  return {
    seed,
    employees,
    employeeByUpn: new Map(employees.map((e) => [e.upn, e])),
    employeeById: new Map(employees.map((e) => [e.id, e])),
    hosts,
    hostByName: new Map(hosts.map((h) => [h.name, h])),
    workstations: hosts.filter((h) => h.role === 'workstation'),
    servers: hosts.filter((h) => h.role !== 'workstation'),
    customers,
    stores,
    agents,
    mailDomains,
    watchlists,
    ip,
    serviceAccounts,
  }
}

function buildIpPlan(): IpPlan {
  const vpnPool: string[] = []
  for (let i = 1; i <= 1000; i++) vpnPool.push(`10.60.${Math.floor(i / 256)}.${i % 256}`)
  return {
    egress: {
      'HQ Utrecht': '198.51.100.10',
      Groningen: '198.51.100.11',
      Rotterdam: '198.51.100.12',
    },
    vpnPool,
    dnsServers: ['10.20.1.10', '10.20.1.11'],
    homeIp: (r) => (r.chance(0.6) ? `192.0.2.${r.int(1, 254)}` : `198.51.100.${r.int(64, 250)}`),
    foreignIp: (r) => `203.0.113.${r.int(1, 254)}`,
    workstationIp: (r, site) => {
      const second = site === 'Groningen' ? 11 : site === 'Rotterdam' ? 12 : 10
      return `10.${second}.${r.int(20, 40)}.${r.int(2, 250)}`
    },
  }
}

function stripUncached(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z]/g, '')
}

// Names come from short fixed lists: fifty thousand customers need only a few hundred strips.
const stripped = new Map<string, string>()
function strip(s: string): string {
  let out = stripped.get(s)
  if (out === undefined) {
    out = stripUncached(s)
    stripped.set(s, out)
  }
  return out
}

const ROLES: Record<string, string[]> = {
  Klantenservice: [
    'Medewerker klantenservice',
    'Senior medewerker klantenservice',
    'Teamleider klantenservice',
  ],
  Winkels: ['Winkelmedewerker', 'Winkelmanager'],
  Netwerkbeheer: ['Netwerkengineer', 'NOC-operator', 'Senior netwerkengineer'],
  IT: ['Systeembeheerder', 'Servicedeskmedewerker', 'Applicatiebeheerder', 'DevOps engineer'],
  Sales: ['Accountmanager', 'Sales support'],
  Finance: ['Financieel medewerker', 'Controller'],
  Marketing: ['Marketeer', 'Contentspecialist'],
  HR: ['HR-adviseur', 'Recruiter'],
  Security: ['SOC-analist', 'Security engineer', 'CERT-coordinator'],
  Juridisch: ['Jurist'],
  Directie: ['Directeur', 'CFO', 'CTO'],
  Facilitair: ['Facilitair medewerker', 'Receptionist'],
  Productmanagement: ['Productmanager', 'Business analist'],
}

function buildEmployees(rng: Rng, count: number, ip: IpPlan): Employee[] {
  const out: Employee[] = []
  const seen = new Set<string>()
  for (let i = 0; i < count; i++) {
    const first = rng.pick(FIRST_NAMES)
    const last = rng.pick(LAST_NAMES)
    let local = `${strip(first)}.${strip(last)}`
    let n = 1
    while (seen.has(local)) local = `${strip(first)}.${strip(last)}${++n}`
    seen.add(local)
    const department = rng.weighted(DEPARTMENTS)
    const role = rng.pick(ROLES[department])
    const site =
      department === 'Winkels'
        ? rng.pick(['HQ Utrecht', 'Groningen', 'Rotterdam'] as const)
        : rng.weighted([
            ['HQ Utrecht', 55],
            ['Groningen', 15],
            ['Rotterdam', 15],
            ['Thuis', 15],
          ] as const)
    const shiftWork =
      department === 'Klantenservice' || department === 'Netwerkbeheer' || department === 'Security'
    const workStart = shiftWork ? rng.pick([7, 8, 9, 14, 22]) : rng.int(7, 9)
    const workEnd = (workStart + (shiftWork ? 8 : rng.int(8, 9))) % 24
    const isAdmin =
      department === 'IT' ||
      (department === 'Netwerkbeheer' && rng.chance(0.3)) ||
      (department === 'Security' && rng.chance(0.5))
    const sam = local.length > 20 ? local.slice(0, 20) : local
    out.push({
      id: `E${String(i + 1).padStart(5, '0')}`,
      objectId: rng.uuid(),
      upn: `${local}@${MAIL_DOMAIN}`,
      email: `${local}@${MAIL_DOMAIN}`,
      displayName: `${first} ${last}`,
      samAccountName: sam,
      department,
      role,
      site,
      workStart,
      workEnd,
      deviceName: `WS-${rng.digits(5)}`,
      isAdmin,
      adminAccount: isAdmin ? `adm-${sam}` : null,
      mfaMethods: rng
        .weighted([
          [['Microsoft Authenticator'], 70],
          [['Microsoft Authenticator', 'FIDO2 security key'], 10],
          [['SMS'], 12],
          [['Phone call'], 3],
          [['Microsoft Authenticator', 'SMS'], 5],
        ] as const)
        .slice(),
      lastPasswordChange: Date.UTC(2026, 11, 1) - rng.int(1, 180) * 86400000,
      homeIp: ip.homeIp(rng),
      usesVpn: site === 'Thuis' || rng.chance(0.3),
    })
  }
  return out
}

function buildHosts(rng: Rng, employees: Employee[]): Host[] {
  const hosts: Host[] = []
  const add = (
    name: string,
    role: HostRole,
    ipAddr: string,
    os: string,
    site = 'HQ Utrecht',
    extra: Partial<Host> = {},
  ) => {
    hosts.push({
      name,
      fqdn: `${name.toLowerCase()}.${INTERNAL_DOMAIN}`,
      role,
      ip: ipAddr,
      os,
      site,
      cmdbPresent: true,
      edrAgent: true,
      sysmon: role !== 'workstation' && os.startsWith('Windows'),
      // only Windows writes the Security log; Linux hosts log to Syslog
      securityLog: os.startsWith('Windows'),
      owner: 'IT',
      deviceId: rng.hex(40),
      ...extra,
    })
  }
  const win = 'Windows Server 2022 Datacenter'
  add('DC-01', 'dc', '10.20.1.10', win)
  add('DC-02', 'dc', '10.20.1.11', win, 'Groningen')
  add('JMP-01', 'jumphost', '10.20.2.10', win)
  add('JMP-02', 'jumphost', '10.20.2.11', win)
  add('MX-01', 'mailgateway', '10.30.1.25', 'Linux')
  add('FW-01', 'firewall', '10.20.0.1', 'PAN-OS 11.1', 'HQ Utrecht', {
    edrAgent: false,
    sysmon: false,
    securityLog: false,
  })
  add('PRX-01', 'proxy', '10.30.1.8', 'Linux', 'HQ Utrecht', {
    edrAgent: false,
    sysmon: false,
    securityLog: false,
  })
  add('VPN-01', 'vpngateway', '10.30.1.1', 'PAN-OS 11.1', 'HQ Utrecht', {
    edrAgent: false,
    sysmon: false,
    securityLog: false,
  })
  add('NPS-01', 'nps', '10.20.1.20', win)
  add('WSUS-01', 'wsus', '10.20.1.30', win)
  add('VS-01', 'scanner', '10.20.5.50', 'Linux', 'HQ Utrecht', { edrAgent: false, sysmon: false })
  for (let i = 1; i <= 6; i++) add(`FS-0${i}`, 'fileserver', `10.20.3.${10 + i}`, win)
  for (let i = 1; i <= 4; i++) add(`SQL-0${i}`, 'sql', `10.20.4.${10 + i}`, win)
  for (let i = 1; i <= 20; i++)
    add(
      `SRV-APP${String(i).padStart(2, '0')}`,
      'server',
      `10.20.6.${10 + i}`,
      rng.pick([win, 'Windows Server 2019 Standard']),
    )
  const linuxNames = [
    'LNX-WEB01',
    'LNX-WEB02',
    'LNX-DB01',
    'LNX-MON01',
    'LNX-CRM01',
    'LNX-CRM02',
    'LNX-API01',
    'LNX-API02',
    'LNX-LOG01',
    'LNX-BKP01',
  ]
  linuxNames.forEach((n, i) =>
    add(n, 'linux', `10.20.7.${10 + i}`, rng.pick(['Ubuntu 22.04', 'Ubuntu 24.04', 'RHEL 9'])),
  )
  // 300 workstations in SIEM scope, each owned by an employee at an office site.
  const office = employees.filter((e) => e.site !== 'Thuis')
  const picked = rng.shuffle(office.slice()).slice(0, 300)
  for (const e of picked) {
    add(
      e.deviceName,
      'workstation',
      `10.${e.site === 'Groningen' ? 11 : e.site === 'Rotterdam' ? 12 : 10}.${rng.int(20, 40)}.${rng.int(2, 250)}`,
      rng.weighted([
        ['Windows 11 Enterprise 23H2', 70],
        ['Windows 11 Enterprise 24H2', 25],
        ['Windows 10 Enterprise 22H2', 5],
      ] as const),
      e.site,
      { owner: e.id, sysmon: rng.chance(0.15) },
    )
  }
  // 3% of hosts are missing from the CMDB, mostly older servers and one workstation batch.
  for (const h of hosts)
    if (h.role !== 'dc' && h.role !== 'jumphost' && rng.chance(0.03)) h.cmdbPresent = false
  return hosts
}

const PLANS = [
  ['Basis', 40],
  ['Plus', 35],
  ['Onbeperkt', 15],
  ['Zakelijk', 10],
] as const

function buildCustomers(rng: Rng, count: number): Customer[] {
  const out: Customer[] = new Array(count)
  for (let i = 0; i < count; i++) {
    const first = rng.pick(FIRST_NAMES)
    const last = rng.pick(LAST_NAMES)
    out[i] = {
      id: `C${String(10000000 + i)}`,
      name: `${first} ${last}`,
      msisdn: `+316${rng.digits(8)}`,
      imsi: `20499${rng.digits(10)}`,
      iccid: `893199${rng.digits(13)}`,
      plan: rng.weighted(PLANS),
      portalAccount: rng.chance(0.65),
      email: `${strip(first)}.${strip(last)}${rng.int(1, 999)}@mail.example`,
      city: rng.pick(CITIES),
    }
  }
  return out
}

function buildChannels(rng: Rng): { stores: Store[]; agents: Agent[] } {
  const stores: Store[] = []
  const agents: Agent[] = []
  let agentNo = 1000
  const newAgent = (
    channel: Channel,
    storeId: string | null,
    dealerId: string | null,
    start: number,
    end: number,
  ) => {
    agents.push({
      id: `AG-${agentNo++}`,
      name: `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`,
      channel,
      storeId,
      dealerId,
      handlesSwaps: channel === 'portal' ? true : rng.chance(0.45),
      workStart: start,
      workEnd: end,
    })
  }
  for (let i = 1; i <= 40; i++) {
    const id = `ST-${100 + i}`
    stores.push({
      id,
      city: rng.pick(CITIES),
      address: `${rng.pick(STREETS)} ${rng.int(1, 180)}`,
      kind: 'store',
    })
    const n = rng.int(3, 6)
    for (let k = 0; k < n; k++) newAgent('store', id, null, 9, 18)
  }
  for (let i = 1; i <= 6; i++) {
    const id = `DL-${200 + i}`
    stores.push({
      id,
      city: rng.pick(CITIES),
      address: `${rng.pick(STREETS)} ${rng.int(1, 180)}`,
      kind: 'dealer',
    })
    const n = rng.int(4, 8)
    for (let k = 0; k < n; k++) newAgent('dealer', null, id, 9, 18)
  }
  for (let k = 0; k < 60; k++) newAgent('phone', null, null, rng.pick([8, 10, 14]), 22)
  agents.push({
    id: 'SYSTEM-PORTAL',
    name: 'Klantportaal',
    channel: 'portal',
    storeId: null,
    dealerId: null,
    handlesSwaps: true,
    workStart: 0,
    workEnd: 24,
  })
  return { stores, agents }
}

function buildMailDomains(rng: Rng, ip: IpPlan): Map<string, MailDomainPolicy> {
  const map = new Map<string, MailDomainPolicy>()
  map.set(MAIL_DOMAIN, {
    domain: MAIL_DOMAIN,
    spf: true,
    dkim: true,
    dmarc: 'reject',
    ips: ['198.51.100.25'],
  })
  for (const d of PARTNER_DOMAINS) {
    map.set(d, {
      domain: d,
      spf: rng.chance(0.9),
      dkim: rng.chance(0.75),
      dmarc: rng.weighted([
        ['none', 35],
        ['quarantine', 30],
        ['reject', 20],
        [null, 15],
      ] as const),
      ips: [ip.homeIp(rng)],
    })
  }
  for (const d of NEWSLETTER_DOMAINS) {
    map.set(d, {
      domain: d,
      spf: true,
      dkim: true,
      dmarc: rng.pick(['none', 'quarantine'] as const),
      ips: [ip.homeIp(rng), ip.homeIp(rng)],
    })
  }
  return map
}
