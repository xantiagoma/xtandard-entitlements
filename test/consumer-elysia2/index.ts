/**
 * Consumer type test for the published `/elysia2` types (kit 0.1.5
 * `fix-elysia2-types`): an engine created from the ROOT entry must be
 * accepted by the `/elysia2` API. Checked against `dist/` (run after the
 * build: `bun run typecheck:consumer`), resolving the package by its own name.
 */
import {
  createEntitlements,
  defineCatalog,
  feature,
  type Entitlements,
} from "@xtandard/entitlements";
import { entitlementsElysia, requireEntitlement } from "@xtandard/entitlements/elysia2";
import { basicAuth } from "@xtandard/entitlements/auth/basic";
import { createBilling } from "@xtandard/entitlements/billing";
import { createManualProvider } from "@xtandard/entitlements/billing/manual";
import { auditHooks } from "@xtandard/entitlements/bridges/audit";
import { createMemoryCounterStore } from "@xtandard/entitlements/counters/memory";
import { createMemoryStorage } from "@xtandard/entitlements/storage/memory";
import { Elysia } from "elysia";

const catalog = defineCatalog({
  features: { sso: feature.boolean(), api_calls: feature.metered({ reset: "month" }) },
  plans: {
    free: { default: true, features: { api_calls: 100 } },
    pro: { features: { sso: true, api_calls: 10_000 } },
  },
});

const ent = createEntitlements({ catalog, storage: createMemoryStorage() });
const typed: Entitlements<typeof catalog> = ent;

const billing = createBilling(ent, { providers: [createManualProvider()] });
const auth = basicAuth({ users: [{ username: "admin", password: "x" }] });

export const app = new Elysia()
  .use(entitlementsElysia({ entitlements: typed, prefix: "/billing", billing, auth }))
  // Engine options from other entries, built by the plugin.
  .use(
    entitlementsElysia({
      prefix: "/b2",
      catalog,
      storage: createMemoryStorage(),
      counters: createMemoryCounterStore(),
      hooks: auditHooks({ record: () => {} }),
    }),
  )
  .get("/sso", () => "ok", {
    beforeHandle: requireEntitlement(ent, "sso", {
      customer: ({ request }) => request.headers.get("x-org-id"),
    }),
  });
