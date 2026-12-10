# Hono/H3 WebSocket 403-before-upgrade spike

Spike only. No production code was modified: every experiment boots the
existing Hono and H3 hosts through the public `AponiaFactory.create` and
drives a real client at a real listener.

## Verdict

**D-10 stands — no revisit is needed.** [verified] Pre-upgrade HTTP 403
rejection works on both adapters:

- **Hono: works.** [verified] A check registered before the upgrade route
  answers 403 and the socket never opens. The production host already does
  this for the origins allowlist, and a guard-shaped auth check in the same
  position behaves identically.
- **H3: works, through the crossws `upgrade` hook.** [verified] The
  production host already refuses disallowed origins there with 403 before
  upgrade, and an async guard-shaped check in that hook refuses the same
  way. It does **not** work through H3 middleware: the Bun listener
  intercepts upgrade requests before the H3 application ever sees them.

## Question

Decision D-10 says a WebSocket guard rejection is HTTP 403 **before**
upgrade on every platform. The plan recorded the current behavior as:
Elysia answers 403 before upgrade, while Hono/H3 open the socket and then
close it with code `1008`. This spike proves, by running it, whether
pre-upgrade rejection works on Hono and on H3.

## Setup

- Base: `tanya @ cee68d3`, branch `p0/hono-h3-spike`.
- Runtime: Bun 1.4.4. Libraries under test: `hono@4.13.17`,
  `h3@2.0.8`, `crossws@0.4.17`.
- One shared module (`shared.ts`) mounts two gateways:
  - `/guarded` with a `TokenGuard` that admits only
    `Authorization: Bearer valid-token`. The guard reads the upgrade
    request through `context.switchToHttp().getRequest().request`.
  - `/origins` with `origins: ["https://allowed.example"]`.
- Two clients observe each attempt:
  - A raw handshake probe (`fetch` with `Upgrade: websocket` headers)
    reports the HTTP status the handshake receives. 403 means the
    handshake was refused before any upgrade; 101 means it upgraded.
  - A real `WebSocket` client records whether `open` fired, the close
    code and reason, and any frames received, with timings.
- Each run was executed twice; every status, close code, and message below
  reproduced identically. Timings are indicative (single-digit
  milliseconds) and vary slightly between runs.

## Hono — results

| Experiment                                           | Observation                                                                                                     |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| E1 guarded gateway, client, no auth                  | Socket opened, then closed with code `1008`, reason `Forbidden`, in the same millisecond as the open [verified] |
| E2 guarded gateway, client, valid auth               | Socket opened; `{ event: "guarded.echo", data: { n: 1 } }` received [verified]                                  |
| E3 origins gateway, raw handshake, disallowed origin | HTTP `403`, body `Forbidden` [verified]                                                                         |
| E3b origins gateway, client, disallowed origin       | Never opened; client error `Expected 101 status code: 403`; close `1006` [verified]                             |
| E4 origins gateway, client, allowed origin           | Socket opened; `{ event: "origins.echo", data: { n: 2 } }` received [verified]                                  |
| E5a pre-upgrade middleware, raw handshake, no auth   | HTTP `403`, body `Forbidden` [verified]                                                                         |
| E5b pre-upgrade middleware, client, no auth          | Never opened; client error `Expected 101 status code: 403`; close `1006` [verified]                             |
| E5c pre-upgrade middleware, client, valid auth       | Socket opened; `{ event: "guarded.echo", data: { n: 3 } }` received [verified]                                  |
| E5d pre-upgrade middleware, plain GET, no auth       | HTTP `403` (the middleware runs for plain HTTP) [verified]                                                      |
| E5e pre-upgrade middleware, plain GET, valid auth    | HTTP `404` (falls through to the upgrade handler) [verified]                                                    |
| E6 guarded gateway, plain GET, no upgrade headers    | HTTP `404 Not Found` [verified]                                                                                 |

Reading: the current guard behavior (E1) is open-then-`1008`, exactly as
the plan states. The pre-upgrade path already exists in production for
origins (E3/E3b), and a guard-shaped check in the same position refuses
before upgrade (E5a/E5b) while admitting valid clients (E5c).

### Minimal working code path (Hono)

A middleware registered on the native Hono application before the host
mounts the gateway runs before the `upgradeWebSocket` route handler, so
returning a 403 Response there means `server.upgrade` is never called.
`configureNative` runs before gateway mounting in the shared boot, which
is why this ordering holds:

```ts
const application = await AponiaFactory.create(SpikeModule, {
  logger: false,
  configureNative: (native: never) => {
    const app = native as Hono;
    app.use("/guarded", async (context, next) => {
      if (context.req.header("authorization") !== `Bearer ${VALID_TOKEN}`) {
        return context.text("Forbidden", 403);
      }
      await next();
    });
    return app;
  },
});
```

The production implementation needs the same shape, but with the
gateway's resolved guard instances evaluated in the middleware instead of
this spike's inline header check.

## H3 — results

| Experiment                                           | Observation                                                                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| E1 guarded gateway, client, no auth                  | Socket opened, then closed with code `1008`, reason `Forbidden`, in the same millisecond as the open [verified]               |
| E2 guarded gateway, client, valid auth               | Socket opened; `{ event: "guarded.echo", data: { n: 1 } }` received [verified]                                                |
| E3 origins gateway, raw handshake, disallowed origin | HTTP `403`, body `Forbidden` [verified]                                                                                       |
| E3b origins gateway, client, disallowed origin       | Never opened; client error `Expected 101 status code: 403`; close `1006` [verified]                                           |
| E4 origins gateway, client, allowed origin           | Socket opened; `{ event: "origins.echo", data: { n: 2 } }` received [verified]                                                |
| E5a H3 middleware, client, no auth                   | Socket **opened**, then closed with code `1008`, reason `Forbidden` — the middleware did not intercept the upgrade [verified] |
| E5d H3 middleware, plain GET, no auth                | HTTP `403` (the middleware is registered and runs for plain HTTP) [verified]                                                  |
| E5e H3 middleware, plain GET, valid auth             | HTTP `426`, body `WebSocket upgrade is required.` [verified]                                                                  |
| E6 guarded gateway, plain GET, no upgrade headers    | HTTP `426`, body `WebSocket upgrade is required.` [verified]                                                                  |

Reading: the current guard behavior (E1) matches Hono and the plan.
Pre-upgrade refusal works through the crossws `upgrade` hook the host
already uses for origins (E3/E3b). H3 middleware cannot do it: E5a shows
the upgrade still opens, while E5d proves the same middleware answers 403
for plain HTTP, so the bypass is specific to upgrade requests — the
host's Bun listener hands gateway upgrades to crossws before calling
`application.fetch`.

### Minimal working code path (H3)

The crossws `upgrade` hook is awaited, and a `Response` returned from it
is answered before `server.upgrade` runs (crossws 0.4.17,
`dist/adapters/bun.mjs`, `dist/_chunks/adapter.mjs`). An async
guard-shaped check inside that hook refuses pre-upgrade:

```ts
const adapter = createCrossws({
  resolve: (request) => {
    if (new URL(request.url).pathname !== "/guarded") {
      return undefined;
    }
    return {
      async upgrade(request) {
        if (request.headers.get("authorization") !== `Bearer ${VALID_TOKEN}`) {
          return new Response("Forbidden", { status: 403 });
        }
        return undefined;
      },
      open() {},
      message(peer, message) {
        peer.send(`echo:${message.text()}`);
      },
      close() {},
    };
  },
});
```

Observed against that hook directly (`run-crossws.ts`):

| Experiment                                 | Observation                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| X1 upgrade hook, raw handshake, no auth    | HTTP `403`, body `Forbidden` [verified]                                             |
| X2 upgrade hook, client, no auth           | Never opened; client error `Expected 101 status code: 403`; close `1006` [verified] |
| X3 upgrade hook, client, valid auth        | Socket opened; `echo:hello` received [verified]                                     |
| X4 upgrade hook, raw handshake, valid auth | HTTP `101` [verified]                                                               |

The production implementation needs the same shape: the host already
registers an `upgrade` hook per gateway for origins, so the guard
evaluation belongs inside that hook, not in H3 middleware.

## What the client sees

- Refused before upgrade: the socket never opens. Bun's client reports
  an error containing the handshake status —
  `WebSocket connection to 'ws://localhost:<port>/<path>' failed:
  Expected 101 status code: 403` — and a close with code `1006`
  (abnormal closure, no close frame was ever sent). [verified]
- Refused after upgrade (current behavior): the socket opens, then
  closes with code `1008` and reason `Forbidden` in the same
  millisecond. [verified]
- A plain HTTP GET to a gateway path answers `404 Not Found` on Hono
  and `426 WebSocket upgrade is required.` on H3. [verified] That
  404-vs-426 difference is a pre-existing parity note, not part of D-10.

## Implementation notes for the follow-up change

These are proposals for the implementation track, not work done here.
No production file was touched by this spike.

1. **Hono:** evaluate the gateway's guards in a middleware registered
   before the upgrade route, reusing the position the origins check
   already occupies. The guard instances are resolved at boot; the
   pre-upgrade pass needs an `ExecutionContext` built from the raw
   upgrade request the same way the dispatcher builds one from
   `socket.request` today. [claimed-but-unverified] No new framework
   capability is needed beyond wiring.
2. **H3:** pass a pre-upgrade refusal into the crossws `upgrade` hook
   the host already registers per gateway (the hook that refuses
   origins today). H3 middleware must not be the mechanism: E5a proves
   it never sees gateway upgrades on the Bun path.
   [claimed-but-unverified] No new framework capability is needed
   beyond wiring.
3. **Double evaluation:** if guards run both pre-upgrade and on open,
   a guard executes twice per connection. The implementation should
   either skip the on-open check when pre-upgrade admission already
   ran, or keep the on-open check as defense-in-depth and accept the
   double run. Guards are expected to be idempotent, but that
   expectation is not enforced anywhere today. [open]
4. **Throwing guards:** today a guard that throws closes the socket
   with `1011` ("Handshake failed") after open. Pre-upgrade, a thrown
   guard error needs an HTTP mapping; Elysia maps thrown errors through
   its HTTP error handling, so the implementation should pick the
   matching mapping instead of inventing a new one. [open]
5. **Nitro path not exercised:** the H3 host also registers an
   `upgrade` hook through `defineWebSocketHandler` for integrating
   servers such as Nitro. This spike ran only the Bun listener path;
   the same hook code is shared, but it was not observed under a real
   Nitro server. [open]
6. **`hono/bun` is deprecated:** Hono 4.13.17 marks `hono/bun` as
   deprecated and removes it in v5 in favor of `@hono/bun`. The Hono
   pre-upgrade mechanism depends on that adapter's `upgradeWebSocket`,
   so it should be re-verified when the adapter moves. [open]

## Files

| File                                                           | Purpose                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `shared.ts`                                                    | The guarded gateway, the origins gateway, and the module that mounts both                      |
| `client.ts`                                                    | The raw handshake probe and the WebSocket client probe                                         |
| `run-hono.ts`                                                  | Hono experiments E1–E6; writes `results-hono.json`                                             |
| `run-h3.ts`                                                    | H3 experiments E1–E6 (including the middleware negative control E5a); writes `results-h3.json` |
| `run-crossws.ts`                                               | Direct crossws `upgrade`-hook experiments X1–X4; writes `results-crossws.json`                 |
| `results-hono.json`, `results-h3.json`, `results-crossws.json` | Captured observations from the runs                                                            |

## Reproduce

From the repository root (Bun 1.4.4; dependencies installed with
`bun install --ignore-scripts`):

```bash
bun spikes/hono-h3-ws-reject/run-hono.ts
bun spikes/hono-h3-ws-reject/run-h3.ts
bun spikes/hono-h3-ws-reject/run-crossws.ts
```

Each script boots real applications, listens on an ephemeral port,
prints its observations as JSON, and writes the matching
`results-*.json` file beside itself.
