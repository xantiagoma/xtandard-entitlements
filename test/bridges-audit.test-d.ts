import {
  createAuditCore,
  createRecorder,
  defineActions,
  type AuditActionSpecs,
  type AuditCore,
  type AuditRecorderLike as AuditPkgRecorderLike,
  type JsonObject as AuditJsonObject,
  type RecordInput,
} from "@xtandard/audit";
import { createMemoryStorage } from "@xtandard/audit/storage/memory";
import { expectTypeOf, test } from "vitest";
import {
  auditHooks,
  type AuditRecorderLike,
  type AuditRecordInputLike,
  ENTITLEMENTS_AUDIT_ACTIONS,
  entitlementsAuditActions,
} from "../src/entry-bridges-audit.ts";

test("the bridge catalog spreads into defineActions with literal action names", () => {
  const actions = defineActions({ "invoice.paid": {}, ...ENTITLEMENTS_AUDIT_ACTIONS });
  expectTypeOf<keyof typeof actions>().toEqualTypeOf<
    | "invoice.paid"
    | "entitlements.subscription.changed"
    | "entitlements.subscription.removed"
    | "entitlements.grant.created"
    | "entitlements.grant.revoked"
    | "entitlements.override.created"
    | "entitlements.override.removed"
    | "entitlements.usage.reset"
    | "entitlements.usage.set"
    | "entitlements.customer.updated"
    | "entitlements.customer.deleted"
  >();
  const billing = defineActions({ ...entitlementsAuditActions("billing.") });
  expectTypeOf<"billing.grant.created">().toMatchTypeOf<keyof typeof billing>();
});

test("the bridge catalog satisfies audit's shared AuditActionSpecs", () => {
  expectTypeOf(ENTITLEMENTS_AUDIT_ACTIONS).toMatchTypeOf<AuditActionSpecs>();
  expectTypeOf(entitlementsAuditActions("billing.")).toMatchTypeOf<AuditActionSpecs>();
});

test("auditHooks takes a typed core and an untyped AuditCore", () => {
  const actions = defineActions({ "invoice.paid": {}, ...ENTITLEMENTS_AUDIT_ACTIONS });
  const typed = createAuditCore({ storage: createMemoryStorage(), actions });
  auditHooks(typed);
  const untyped: AuditCore = typed;
  auditHooks(untyped);
});

test("auditHooks takes a buffered createRecorder (sync record) over a typed core, no cast", () => {
  const actions = defineActions({ "invoice.paid": {}, ...ENTITLEMENTS_AUDIT_ACTIONS });
  const core = createAuditCore({ storage: createMemoryStorage(), actions });
  auditHooks(createRecorder(core));
  auditHooks(createRecorder(createAuditCore({ storage: createMemoryStorage() })));
});

test("lines up with @xtandard/audit 0.3.1's AuditRecorderLike, RecordInput and JsonObject", () => {
  // Anything audit calls a recorder is accepted by the bridge…
  expectTypeOf<AuditPkgRecorderLike>().toMatchTypeOf<AuditRecorderLike>();
  const asAuditRecorder = (r: AuditPkgRecorderLike) => auditHooks(r);
  void asAuditRecorder;
  // …and what the bridge records is a valid RecordInput with JSON-object metadata.
  expectTypeOf<AuditRecordInputLike>().toMatchTypeOf<RecordInput>();
  expectTypeOf<NonNullable<AuditRecordInputLike["metadata"]>>().toMatchTypeOf<AuditJsonObject>();
});
