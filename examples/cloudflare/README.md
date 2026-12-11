# example-cloudflare

An Aponia application delivered as a Cloudflare Worker.

```bash
bun run example:cloudflare
```

`src/main.ts` boots `AppModule` with `@aponiajs/platform-hono` for local
development — a Hono listener on port 3161 — and exports the same application
as a Workers entrypoint through `defineCloudflareWorker`. Deploy it with
Wrangler:

```bash
npx wrangler dev
npx wrangler deploy
```

`test/cloudflare.e2e-spec.ts` boots the same module and answers a request
through the Workers handler, through the worker entrypoint, and in-process.
There is no `workerd` on this machine, so the entrypoint test runs in-process
and a real `wrangler dev` run is still the verification that counts.

WebSockets are not in this example: they live in a Durable Object, not in the
fetch handler — see `docs/platforms/cloudflare.md`.
