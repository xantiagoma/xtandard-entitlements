# Ecosystem Bridges

Overrides, grants and plan changes are exactly what `@xtandard/audit` exists to record; usage thresholds and plan changes are natural outbound events for `@xtandard/webhooks`. Both bridges are **structurally typed** — they import nothing from the sibling packages, so installing entitlements never pulls them in, and any object with a compatible method works (ADR 0013). Both are tested against the real siblings.

---

## Audit — `@xtandard/entitlements/bridges/audit`

`auditHooks(audit, options)` returns `after` hooks that call `audit.record(...)` for every committed control-plane change, except `usage.set` by default.

> **What it records:** `events` picks the event types. The default, `ENTITLEMENTS_AUDIT_DEFAULT_EVENTS`,
> is every row of the table below except `usage.set`, because apps that sync capacity from their own
> rows (seats = member count, as [Metering](./METERING.md) recommends) call `setUsage` on every
> change. Pass `events: ENTITLEMENTS_AUDIT_EVENTS` to record everything, or your own list
> (e.g. `["subscription.changed", "grant.created"]`).

```ts
import { createAuditCore, defineActions } from "@xtandard/audit";
import { createEntitlements } from "@xtandard/entitlements";
import { auditHooks, ENTITLEMENTS_AUDIT_ACTIONS } from "@xtandard/entitlements/bridges/audit";

// Your own actions plus the bridge's: strict action checks accept the bridge's events.
const actions = defineActions({ ...myActions, ...ENTITLEMENTS_AUDIT_ACTIONS });
const audit = createAuditCore({ storage, actions });
const ent = createEntitlements({ catalog, hooks: auditHooks(audit, { tenant: "acme" }) });

await ent.grant("org_42", { feature: "ai_credits", amount: 1_000, reason: "goodwill" }, { actor });
// → audit.record({ tenant: "acme", action: "entitlements.grant.created", actor, targets: [customer, grant, feature], … })
```

| Entitlements event                  | Audit action                                                                   | Targets                            |
| ----------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| `subscription.changed` / `.removed` | `entitlements.subscription.changed` / `…removed`                               | customer, subscription (plan name) |
| `grant.created` / `.revoked`        | `entitlements.grant.created` / `…revoked`                                      | customer, grant, feature           |
| `override.created` / `.removed`     | `entitlements.override.created` / `…removed`                                   | customer, override, feature        |
| `usage.reset` / `usage.set`         | `entitlements.usage.reset` / `…set` (`usage.set` only when listed in `events`) | customer, feature                  |
| `customer.updated` / `.deleted`     | `entitlements.customer.updated` / `…deleted`                                   | customer                           |

`ENTITLEMENTS_AUDIT_ACTIONS` lists every action in the table below, with a description, the
`Entitlements` group and its target types. It satisfies audit's shared `AuditActionSpecs` type (0.3.0+) without importing it. With a custom `actionPrefix`, spread
`entitlementsAuditActions("billing.")` instead. An audit core with a `defineActions` catalog rejects
unknown actions, so without the spread every bridge event would be refused.

Each record carries `occurredAt` (the change time), the `actor` (`{ id, type, name, email }` — billing changes use `{ id: "stripe", type: "billing:stripe" }`; changes made without an actor use `ENTITLEMENTS_SYSTEM_ACTOR`, `{ id: "system:entitlements", type: "system" }`, because audit requires an actor), a compact `metadata` summary (plan / version / status / quantity / provider and the previous values; grant amount and reason; override fields) and a one-line `description`.

| Option         | Default                                                   | Description                                                                                    |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `tenant`       | ambient context                                           | A tenant for every event, or `(event) => tenant`.                                              |
| `actionPrefix` | `"entitlements."`                                         | Prefix of the audit action.                                                                    |
| `events`       | `ENTITLEMENTS_AUDIT_DEFAULT_EVENTS` (all but `usage.set`) | Only these event types.                                                                        |
| `systemActor`  | `ENTITLEMENTS_SYSTEM_ACTOR`                               | Actor for changes made without one; `false` leaves it out (the audit context's actor applies). |

The structural contract is `{ record(input: { tenant?, action, occurredAt?, actor?, targets?, metadata?, description? }): unknown }`; an `AuditCore` typed by its action catalog fits it too. Recording errors are isolated by the engine's hook runner (`onHookError`) and never fail the mutation.

---

## Webhooks — `@xtandard/entitlements/bridges/webhooks`

`webhooksEvents(webhooks, options)` returns `{ hooks, onThreshold, onUsage? }` that call `webhooks.publish(application, { eventType, payload, timestamp, idempotencyKey })`.

```ts
import { createWebhooksCore } from "@xtandard/webhooks/core";
import { ENTITLEMENTS_EVENT_TYPES, webhooksEvents } from "@xtandard/entitlements/bridges/webhooks";

const webhooks = createWebhooksCore({ storage });
for (const t of ENTITLEMENTS_EVENT_TYPES) await webhooks.upsertEventType(t); // the catalog requires known types

const bridge = webhooksEvents(webhooks); // application = the customer id
const ent = createEntitlements({
  catalog,
  hooks: bridge.hooks,
  onThreshold: bridge.onThreshold,
});
```

| Event type                              | When                                                            | Payload                                                  |
| --------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| `entitlements.subscription.changed`     | any subscription create / change                                | `{ customer, subscription, previous? }`                  |
| `entitlements.trial.started`            | a subscription becomes `trialing`                               | same                                                     |
| `entitlements.subscription.canceled`    | a subscription moves to `canceled`                              | same                                                     |
| `entitlements.subscription.removed`     | a subscription is deleted                                       | `{ customer, subscription }`                             |
| `entitlements.grant.created/revoked`    | grants                                                          | `{ customer, grant }`                                    |
| `entitlements.override.created/removed` | overrides                                                       | `{ customer, override }`                                 |
| `entitlements.usage.reset`              | an operator reset usage                                         | `{ customer, feature, at }`                              |
| `entitlements.usage.threshold`          | usage crossed a configured share of the limit (once per period) | the `ThresholdEvent`                                     |
| `entitlements.usage.recorded`           | every usage change (`usage: true` only)                         | `{ customer, feature, amount, source, used, remaining }` |

| Option        | Default           | Description                                                      |
| ------------- | ----------------- | ---------------------------------------------------------------- |
| `application` | the customer id   | A fixed webhooks application key, or `(customer) => key`.        |
| `eventPrefix` | `"entitlements."` | Event type prefix.                                               |
| `usage`       | `false`           | Also return `onUsage`, publishing `entitlements.usage.recorded`. |

Idempotency keys follow `@xtandard/webhooks`' charset (`a-z A-Z 0-9 . _ -`, ≤ 256): thresholds use `<type>.<customer>_<feature>_<period>_<ratio>` (one per period), control-plane events the changed object's id plus a hash of the payload (an identical re-delivery dedupes; two different changes never collide), usage the caller's idempotency key when there is one. Publish failures are isolated (`onHookError` for hooks, `onEventError` for the runtime taps).

The structural contract is `{ publish(application: string, input: { eventType, payload, timestamp?, idempotencyKey? }): Promise<unknown> }`.
