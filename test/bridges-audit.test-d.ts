import { defineActions } from "@xtandard/audit";
import { expectTypeOf, test } from "vitest";
import {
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
