// Data generator: a seeded fictional telco and the logs it produces.
export { Rng, fnv1a, seedFrom } from './rng'
export { Table, TIME_COLUMN, INGESTION_COLUMN } from './types'
export type { Row, Value, Scalar, Dyn, ColumnType, TableSchema } from './types'
export { ALL_SCHEMAS, SCHEMA_BY_NAME } from './schemas'
export { buildWorld } from './world'
export type {
  World,
  Employee,
  Host,
  Customer,
  Agent,
  Store,
  MailDomainPolicy,
  IpPlan,
  HostRole,
  Channel,
} from './world'
export { Dataset, DEFAULT_SOURCES } from './dataset'
export type { DatasetOptions, DatasetStats, Outage } from './dataset'
export type { HourCtx, Source, TruthLabel } from './context'
export {
  DEFAULT_TIMING,
  HOUR,
  MINUTE,
  DAY,
  TIMEZONE,
  localParts,
  officeActivity,
  opsActivity,
  customerActivity,
  stamp,
  iso,
} from './time'
export type { SourceTiming } from './time'
export { evaluateMailAuth, aligned } from './mailauth'
export type { MailAuthInput, MailAuthResult } from './mailauth'
export { ALL_RULES } from './rules'
export type { Rule, RuleAlert, RuleView } from './rules'
export {
  ALL_DECOYS,
  nightAdmin,
  scannerRun,
  fatFinger,
  mfaRegistration,
  marketingMail,
  staleMonitoring,
} from './decoys'
export type { Decoy } from './decoys'
export * as windows from './sources/windows'
export * as signin from './sources/signin'
export * as mail from './sources/mail'
export * as network from './sources/network'
export * as crm from './sources/crm'
export * as office from './sources/office'
export * as sysmon from './sources/sysmon'
export * as entra from './sources/entra'
export * as util from './util'
