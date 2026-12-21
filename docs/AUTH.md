# Auth

Who is making this request? Authentication is a pluggable provider on the panel; three ship, and
the contract is one function if you need your own. (Whether they _may_ do it is authorization —
[AUTHORIZATION.md](./AUTHORIZATION.md). Portal tokens are a third, separate lane —
[PORTAL.md](./PORTAL.md).)

## The contract

```ts
interface Principal {
  id: string;
  email?: string;
  name?: string;
  roles?: string[];
  metadata?: unknown;
}

interface AuthProvider {
  /** The principal, or `null` for "no valid credentials" (→ 401). Throwing → 500. */
  authenticate(request: Request): Promise<Principal | null>;
  /** Optional: the 401 response to send (e.g. with `WWW-Authenticate`). */
  challenge?(request: Request): Response | undefined;
}
```

Return a `Principal` to admit, `null` for "not authenticated" (the panel answers the provider's
`challenge` or a plain `401 { error: "Unauthorized" }`). A provider that **throws** is a backend
failure (IdP down) and surfaces as `500`, never a misleading `401`.

The principal becomes the **actor** of every control-plane change it makes
(`{ id, name, email, type: "user" }` on grants, overrides and activity entries).

## Bundled providers

### `@xtandard/entitlements/auth/none` (default)

```ts
import { noAuth, ANONYMOUS_PRINCIPAL } from "@xtandard/entitlements/auth/none";
```

Everyone is `anonymous`. The default so the five-minute quickstart works — put anything
internet-reachable behind real auth.

### `@xtandard/entitlements/auth/basic`

```ts
import { basicAuth, hashPassword } from "@xtandard/entitlements/auth/basic";

const auth = basicAuth({
  realm: "Billing admin",
  users: [
    { username: "ops", passwordHash: await hashPassword("s3cret"), roles: ["admin"] },
    { username: "support", passwordHash: process.env.SUPPORT_HASH!, roles: ["support"] },
  ],
});
```

HTTP Basic with scrypt password hashes (`scrypt$<salt>$<hash>`, never plaintext at rest),
timing-safe verification, a custom `passwordVerifier` escape hatch, and a proper
`WWW-Authenticate` challenge. The CLI / standalone image use it with `AUTH_MODE=basic` +
`AUTH_USERNAME` / `AUTH_PASSWORD_HASH` (+ `AUTH_ROLE`, default `admin`).

Generate a hash:

```sh
bun -e 'import("@xtandard/entitlements/auth/basic").then(async (m) => console.log(await m.hashPassword(process.argv[1])))' 's3cret'
```

### `@xtandard/entitlements/auth/delegated`

```ts
import { delegatedAuth } from "@xtandard/entitlements/auth/delegated";

const auth = delegatedAuth({
  async authenticate(request) {
    const session = await myApp.getSession(request); // your cookie / JWT / IdP
    return session ? { id: session.userId, email: session.email, roles: session.roles } : null;
  },
});
```

The integration point for the auth your app already has — the panel never sees credentials, only
your resolved principal. For service-to-service calls to the runtime API (`/api/v1/*`), resolve an
API key to a principal with the `runtime-service` role.

#### Reusing the user your framework already resolved

`authenticate(request, ctx, context)` also receives the framework context the request arrived with,
so a session your middleware already loaded is reused, not looked up again:

| Adapter                                                  | `ctx`                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| `entitlementsElysia` (`/elysia`, `/elysia2`)             | Elysia's handler context, with what `derive` / `resolve` added |
| `entitlementsPanel` from `/hono`                         | `c`: read `c.get("user")`, `c.var`                             |
| `entitlementsPanel` from `/express`                      | `req`: `req.user` (passport), `req.res.locals`                 |
| `Bun.serve`, `Elysia.mount` (`/elysia`'s panel), Next.js | `undefined`: read the `request`                                |

`context` is `{ adapter, ctx }`, for one provider that serves several frameworks. Type `ctx` with the
generic:

```ts
import { Elysia } from "elysia";
import { delegatedAuth } from "@xtandard/entitlements/auth/delegated";
import { entitlementsElysia } from "@xtandard/entitlements/elysia";

const app = new Elysia()
  // resolve the session once, for the whole app
  .derive(async ({ headers }) => ({ user: await sessionUser(headers.cookie) }))
  .use(
    entitlementsElysia({
      entitlements: ent,
      auth: delegatedAuth<{ user: { id: string; email?: string } | null }>({
        authenticate: (_request, ctx) =>
          ctx?.user ? { id: ctx.user.id, email: ctx.user.email } : null,
      }),
    }),
  );
```

With Hono: `delegatedAuth<Context>({ authenticate: (_request, c) => c?.get("user") ?? null })`. If
you build your own `Request` for the panel (a custom adapter), attach the context with
`setRequestContext(request, ctx)` from `@xtandard/kit/adapters/node`.

## Wiring

```ts
entitlementsPanel({
  catalog,
  auth, // AuthProvider
  authorization, // see AUTHORIZATION.md
  portal: { secret }, // optional third lane, see PORTAL.md
});
```

Order of evaluation per request:

1. **Public routes skip auth**: `/healthcheck`, `/api/openapi.json`, `/api/pricing`, the static UI,
   and `POST /webhooks/:provider` (the provider signature is the credential).
2. A presented `Authorization: Bearer entpt_…` token (when `portal` is configured) wins — and, if
   invalid or expired, fails closed with `401 { code: "PORTAL_TOKEN" }`; it never falls back to
   host auth.
3. Otherwise your `auth` provider runs.

`/config` is public too but _does_ authenticate softly: it reports `authenticated`, the
`principal` and `mode: "admin" | "portal"` so the SPA can render the right chrome.

## CSRF

Cookie and `Basic` sessions make every panel mutation a CSRF target: a page on another site could
post a form to the panel and the browser would attach the credentials. The panel checks every
request that is not `GET`, `HEAD` or `OPTIONS` before the API runs. **It is on by default.**

A mutation gets `403 { code: "CSRF" }` when a browser could have sent it cross-site without a CORS
preflight (a `POST` with no `Content-Type`, or a form / `text/plain` one, and no bearer token) and
nothing marks it as trusted. It passes when:

- it carries `Authorization: Bearer …` (an API key, a portal token): browsers never add one themselves;
- it was preflighted: JSON, `PUT` / `PATCH` / `DELETE`, or the `X-Xtandard-Csrf` header (the bundled
  UI and the React embeds send it on bodyless `POST`s);
- the browser says it is same-origin (`Sec-Fetch-Site`), or its `Origin` is the panel's host;
- its `Origin` is in `csrf.allowedOrigins` or allowed by the panel's `cors`;
- it isn't from a browser (no `Origin`, no `Sec-Fetch-Site`): curl, your backend, billing webhooks.

```ts
entitlementsPanel({
  catalog,
  auth,
  csrf: { allowedOrigins: ["https://app.example.com"] }, // or (origin) => boolean
  // csrf: false, // only if something else already guards mutations
});
```

- **Same origin** (the panel mounted in your app): nothing to do.
- **Behind a proxy:** nothing to do for current browsers; for older ones, pass the public host as
  `Host` or `X-Forwarded-Host`.
- **A cross-origin embed with cookies** (portal or React embeds on `app.example.com`, the panel on
  `api.example.com`): set the panel's `cors: { origin: ["https://app.example.com"], credentials: true }`
  and that origin is trusted. If your framework handles CORS instead, everything the embeds send
  passes from 0.4.1 on (they add `X-Xtandard-Csrf`); with older embeds, list the origin in
  `csrf.allowedOrigins`.
- Routes you serve **before** the panel (your own handlers in front of it) aren't covered: guard them
  with `checkCsrf(request, csrf, cors)` from `@xtandard/kit/server`.
