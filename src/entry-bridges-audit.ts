/**
 * Audit bridge (ADR 0013): `auditHooks(audit)` records entitlements changes
 * into `@xtandard/audit` — structural types, no runtime dependency.
 *
 * @module bridges/audit
 */
export {
  auditHooks,
  ENTITLEMENTS_AUDIT_ACTIONS,
  ENTITLEMENTS_AUDIT_DEFAULT_EVENTS,
  ENTITLEMENTS_AUDIT_EVENTS,
  ENTITLEMENTS_SYSTEM_ACTOR,
  entitlementsAuditActions,
} from "./bridges/audit.ts";
export type {
  AuditActionSpecLike,
  AuditActorLike,
  AuditHooksOptions,
  AuditRecorderLike,
  AuditRecordInputLike,
  AuditTargetLike,
  EntitlementsAuditActions,
} from "./bridges/audit.ts";
