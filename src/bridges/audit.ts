/**
 * Audit bridge (ADR 0013): record every committed control-plane change —
 * subscriptions, grants, overrides, usage resets / sets, customer updates —
 * into `@xtandard/audit` (or anything with a compatible `record`).
 *
 * The `audit` parameter is structural ({@link AuditRecorderLike}); this
 * module imports nothing from `@xtandard/audit`, so installing entitlements
 * never pulls it in.
 *
 * @example
 * ```ts
 * import { createAuditCore, defineActions } from "@xtandard/audit";
 * import { auditHooks, ENTITLEMENTS_AUDIT_ACTIONS } from "@xtandard/entitlements/bridges/audit";
 *
 * const actions = defineActions({ ...myActions, ...ENTITLEMENTS_AUDIT_ACTIONS });
 * const audit = createAuditCore({ storage, actions });
 * const ent = createEntitlements({ catalog, hooks: auditHooks(audit, { tenant: "acme" }) });
 * // ent.grant(…) → audit event "entitlements.grant.created"
 * ```
 *
 * @module bridges/audit
 */

import type { AfterEvent, AfterEventType, EntitlementsHooks } from "../hooks/contract.ts";
import type { Actor, JsonObject } from "../schema.ts";

/** An audit actor (structural subset of `@xtandard/audit`'s `AuditActor`). */
export interface AuditActorLike {
  id: string;
  type?: string;
  name?: string;
  email?: string;
}

/** An audit target (structural subset of `@xtandard/audit`'s `AuditTarget`). */
export interface AuditTargetLike {
  type: string;
  id: string;
  name?: string;
}

/** What the bridge passes to `audit.record` (structural subset of `@xtandard/audit`'s `RecordInput`). */
export interface AuditRecordInputLike {
  tenant?: string;
  action: string;
  occurredAt?: string;
  actor?: AuditActorLike;
  targets?: AuditTargetLike[];
  metadata?: JsonObject;
  description?: string;
}

/**
 * Anything with an `@xtandard/audit`-compatible `record`; the bridge calls it
 * with an {@link AuditRecordInputLike}. The parameter is typed `never` so a
 * core typed by its action catalog (`createAuditCore({ actions })`, whose
 * `record` only accepts that catalog's actions) is accepted too.
 */
export interface AuditRecorderLike {
  record(input: never): unknown;
}

/**
 * One audit action's catalog entry (structurally compatible with
 * `@xtandard/audit`'s `ActionSpec`, so it spreads into `defineActions`).
 */
export interface AuditActionSpecLike {
  description?: string;
  /** UI grouping label. */
  group?: string;
  /** Target types this action carries. */
  targets?: string[];
}

/** Every audit action the bridge records with a given prefix. */
export type EntitlementsAuditActions<P extends string = "entitlements."> = {
  [K in AfterEventType as `${P}${K}`]: AuditActionSpecLike;
};

const ACTION_SPECS: { [K in AfterEventType]: Required<Omit<AuditActionSpecLike, "group">> } = {
  "subscription.changed": {
    description: "A subscription was created or changed (plan, status or quantity)",
    targets: ["customer", "subscription"],
  },
  "subscription.removed": {
    description: "A subscription was removed",
    targets: ["customer", "subscription"],
  },
  "grant.created": {
    description: "A grant (extra allowance or credits) was created",
    targets: ["customer", "grant", "feature"],
  },
  "grant.revoked": {
    description: "A grant was revoked",
    targets: ["customer", "grant", "feature"],
  },
  "override.created": {
    description: "A per-customer feature override was set",
    targets: ["customer", "override", "feature"],
  },
  "override.removed": {
    description: "A per-customer feature override was removed",
    targets: ["customer", "override", "feature"],
  },
  "usage.reset": { description: "A feature's usage was reset", targets: ["customer", "feature"] },
  "usage.set": { description: "A feature's usage was set", targets: ["customer", "feature"] },
  "customer.updated": { description: "A customer was updated", targets: ["customer"] },
  "customer.deleted": { description: "A customer was deleted", targets: ["customer"] },
};

/**
 * The audit action catalog for a custom `actionPrefix` (see
 * {@link ENTITLEMENTS_AUDIT_ACTIONS} for the default prefix).
 *
 * @example
 * ```ts
 * const actions = defineActions({ ...myActions, ...entitlementsAuditActions("billing.") });
 * auditHooks(audit, { actionPrefix: "billing." });
 * ```
 */
export function entitlementsAuditActions<const P extends string = "entitlements.">(
  prefix: P = "entitlements." as P,
): EntitlementsAuditActions<P> {
  const out: Record<string, AuditActionSpecLike> = {};
  for (const [type, spec] of Object.entries(ACTION_SPECS)) {
    out[`${prefix}${type}`] = { ...spec, targets: [...spec.targets], group: "Entitlements" };
  }
  return out as EntitlementsAuditActions<P>;
}

/**
 * Every audit action {@link auditHooks} records (default `"entitlements."`
 * prefix), with descriptions and target types. Spread it into your
 * `@xtandard/audit` catalog so the bridge's events pass strict action checks:
 * `defineActions({ ...myActions, ...ENTITLEMENTS_AUDIT_ACTIONS })`.
 */
export const ENTITLEMENTS_AUDIT_ACTIONS: EntitlementsAuditActions = entitlementsAuditActions();

/** Every event type the bridge can record. */
export const ENTITLEMENTS_AUDIT_EVENTS: readonly AfterEventType[] = Object.keys(
  ACTION_SPECS,
) as AfterEventType[];

/**
 * What {@link auditHooks} records by default: everything except the
 * high-frequency `usage.set` (capacity synced from your own rows, e.g. seats
 * = member count, would write an audit event on every change).
 */
export const ENTITLEMENTS_AUDIT_DEFAULT_EVENTS: readonly AfterEventType[] =
  ENTITLEMENTS_AUDIT_EVENTS.filter((t) => t !== "usage.set");

/** The actor recorded for changes made without one (billing sync, jobs). */
export const ENTITLEMENTS_SYSTEM_ACTOR: AuditActorLike = {
  id: "system:entitlements",
  type: "system",
  name: "@xtandard/entitlements",
};

/** Options for {@link auditHooks}. */
export interface AuditHooksOptions {
  /** Tenant for every event, or per event. Omit to use the audit log's ambient context tenant. */
  tenant?: string | ((event: AfterEvent) => string | undefined);
  /** Action prefix. Default `"entitlements."` (→ `entitlements.subscription.changed`). */
  actionPrefix?: string;
  /**
   * Only record these event types. Default {@link ENTITLEMENTS_AUDIT_DEFAULT_EVENTS}:
   * every control-plane change except `usage.set`, which apps that sync
   * capacity from their own rows call on every change. Pass
   * `ENTITLEMENTS_AUDIT_EVENTS` to record everything.
   */
  events?: readonly AfterEventType[];
  /**
   * Actor for changes made without one (provider webhooks, jobs, scripts):
   * `@xtandard/audit` rejects events without an actor. Default
   * {@link ENTITLEMENTS_SYSTEM_ACTOR}; `false` leaves it out, so the audit
   * log's ambient context actor applies.
   */
  systemActor?: AuditActorLike | false;
}

const actorOf = (actor: Actor | null): AuditActorLike | undefined => {
  if (!actor) return undefined;
  const out: AuditActorLike = { id: actor.id };
  if (actor.type) out.type = actor.type;
  if (actor.name) out.name = actor.name;
  if (actor.email) out.email = actor.email;
  return out;
};

const clean = (o: Record<string, unknown>): JsonObject =>
  JSON.parse(JSON.stringify(o)) as JsonObject;

/** Targets, metadata and a one-line description for an event. */
function describe(event: AfterEvent): {
  targets: AuditTargetLike[];
  metadata: JsonObject;
  description: string;
} {
  const customer: AuditTargetLike = { type: "customer", id: event.customer };
  switch (event.type) {
    case "subscription.changed": {
      const s = event.subscription;
      const p = event.previous;
      return {
        targets: [customer, { type: "subscription", id: s.id, name: s.plan }],
        metadata: clean({
          plan: s.plan,
          version: s.version,
          kind: s.kind,
          status: s.status,
          quantity: s.quantity,
          provider: s.provider,
          providerRef: s.providerRef,
          previous: p
            ? { plan: p.plan, version: p.version, status: p.status, quantity: p.quantity }
            : undefined,
        }),
        description: p
          ? `${s.plan}: ${p.plan === s.plan ? "" : `${p.plan} → `}${p.status === s.status ? s.status : `${p.status} → ${s.status}`}`
          : `${s.plan} (${s.status})`,
      };
    }
    case "subscription.removed":
      return {
        targets: [customer, { type: "subscription", id: event.subscription.id }],
        metadata: clean({ plan: event.subscription.plan, provider: event.subscription.provider }),
        description: `Removed ${event.subscription.plan} subscription`,
      };
    case "grant.created":
    case "grant.revoked": {
      const g = event.grant;
      return {
        targets: [customer, { type: "grant", id: g.id }, { type: "feature", id: g.feature }],
        metadata: clean({
          feature: g.feature,
          amount: g.amount,
          recurring: g.recurring,
          expiresAt: g.expiresAt,
          reason: g.reason,
        }),
        description: `${event.type === "grant.created" ? "Granted" : "Revoked"} ${g.amount} ${g.feature}`,
      };
    }
    case "override.created":
    case "override.removed": {
      const o = event.override;
      return {
        targets: [customer, { type: "override", id: o.id }, { type: "feature", id: o.feature }],
        metadata: clean({
          feature: o.feature,
          enabled: o.enabled,
          limit: o.limit,
          overage: o.overage,
          value: o.value,
          expiresAt: o.expiresAt,
          reason: o.reason,
        }),
        description: `${event.type === "override.created" ? "Override on" : "Removed override on"} ${o.feature}`,
      };
    }
    case "usage.reset":
      return {
        targets: [customer, { type: "feature", id: event.feature }],
        metadata: { feature: event.feature },
        description: `Reset ${event.feature} usage`,
      };
    case "usage.set":
      return {
        targets: [customer, { type: "feature", id: event.feature }],
        metadata: { feature: event.feature, value: event.value },
        description: `Set ${event.feature} usage to ${event.value}`,
      };
    case "customer.updated":
    case "customer.deleted":
      return {
        targets: [customer],
        metadata: clean({ name: event.state.name, email: event.state.email }),
        description: event.type === "customer.updated" ? "Customer updated" : "Customer deleted",
      };
  }
}

/**
 * `after` hooks that record entitlements changes as audit events
 * (`entitlements.<event type>`, the customer and the changed object as
 * targets, a compact metadata summary). The actions are listed in
 * {@link ENTITLEMENTS_AUDIT_ACTIONS}. Recording errors are isolated by the
 * engine's hook runner (`onHookError`).
 */
export function auditHooks(
  audit: AuditRecorderLike,
  options: AuditHooksOptions = {},
): EntitlementsHooks {
  const prefix = options.actionPrefix ?? "entitlements.";
  const only = new Set<AfterEventType>(options.events ?? ENTITLEMENTS_AUDIT_DEFAULT_EVENTS);
  const systemActor =
    options.systemActor === undefined ? ENTITLEMENTS_SYSTEM_ACTOR : options.systemActor;
  return {
    async after(event) {
      if (!only.has(event.type)) return;
      const { targets, metadata, description } = describe(event);
      const input: AuditRecordInputLike = {
        action: `${prefix}${event.type}`,
        occurredAt: event.at,
        targets,
        metadata,
        description,
      };
      const tenant = typeof options.tenant === "function" ? options.tenant(event) : options.tenant;
      if (tenant) input.tenant = tenant;
      const actor = actorOf(event.actor) ?? (systemActor ? { ...systemActor } : undefined);
      if (actor) input.actor = actor;
      await audit.record(input as never);
    },
  };
}
