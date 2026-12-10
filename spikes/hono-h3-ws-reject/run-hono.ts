/**
 * Hono side of the WebSocket 403-before-upgrade spike.
 *
 * Boots the shared spike module on the real Hono host, listens on a real
 * Bun server, and drives a real client at it. Every experiment prints its
 * observation as JSON and the run writes `results-hono.json` beside this file.
 *
 * Run from the repository root:
 *
 * ```bash
 * bun spikes/hono-h3-ws-reject/run-hono.ts
 * ```
 */
import { writeFileSync } from "node:fs";
import { AponiaFactory } from "@aponiajs/platform-hono";
import type { Hono } from "hono";
import { plainGet, rawHandshake, wsAttempt } from "./client.ts";
import { ALLOWED_ORIGIN, DENIED_ORIGIN, SpikeModule, VALID_TOKEN } from "./shared.ts";

interface ExperimentResult {
  readonly experiment: string;
  readonly observation: unknown;
}

async function main(): Promise<void> {
  const results: ExperimentResult[] = [];

  const application = await AponiaFactory.create(SpikeModule, { logger: false });
  await application.listen(0);
  const httpBase = application.getUrl();
  const wsBase = httpBase.replace("http", "ws");

  // E1: guarded gateway, no auth. The guard refuses after the upgrade.
  results.push({
    experiment: "E1 guarded gateway, WebSocket client, no Authorization header",
    observation: await wsAttempt(`${wsBase}/guarded`),
  });

  // E2: guarded gateway, valid auth. Positive control: the guard admits.
  results.push({
    experiment: "E2 guarded gateway, WebSocket client, valid Authorization header",
    observation: await wsAttempt(`${wsBase}/guarded`, {
      headers: { authorization: `Bearer ${VALID_TOKEN}` },
      send: JSON.stringify({ event: "guarded.echo", data: { n: 1 } }),
    }),
  });

  // E3: origins gateway, disallowed origin, raw handshake probe.
  results.push({
    experiment: "E3 origins gateway, raw handshake, disallowed Origin",
    observation: await rawHandshake(`${httpBase}/origins`, { origin: DENIED_ORIGIN }),
  });

  // E3b: same refusal, observed through a real WebSocket client.
  results.push({
    experiment: "E3b origins gateway, WebSocket client, disallowed Origin",
    observation: await wsAttempt(`${wsBase}/origins`, {
      headers: { origin: DENIED_ORIGIN },
    }),
  });

  // E4: origins gateway, allowed origin. Positive control.
  results.push({
    experiment: "E4 origins gateway, WebSocket client, allowed Origin",
    observation: await wsAttempt(`${wsBase}/origins`, {
      headers: { origin: ALLOWED_ORIGIN },
      send: JSON.stringify({ event: "origins.echo", data: { n: 2 } }),
    }),
  });

  // E6: plain HTTP GET with no upgrade headers against the gateway path.
  results.push({
    experiment: "E6 guarded gateway, plain HTTP GET, no upgrade headers",
    observation: await plainGet(`${httpBase}/guarded`),
  });

  await application.close();

  // E5: the same guarded gateway behind a spike-local pre-upgrade check.
  // `configureNative` runs before the host mounts the gateway, so this
  // middleware runs before Hono's upgrade route handler.
  const guarded = await AponiaFactory.create(SpikeModule, {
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
  await guarded.listen(0);
  const guardedHttp = guarded.getUrl();
  const guardedWs = guardedHttp.replace("http", "ws");

  // E5a: raw handshake, no auth. A pre-upgrade refusal answers 403 here.
  results.push({
    experiment: "E5a pre-upgrade middleware, raw handshake, no Authorization header",
    observation: await rawHandshake(`${guardedHttp}/guarded`, {}),
  });

  // E5b: same refusal, observed through a real WebSocket client.
  results.push({
    experiment: "E5b pre-upgrade middleware, WebSocket client, no Authorization header",
    observation: await wsAttempt(`${guardedWs}/guarded`),
  });

  // E5c: valid auth passes the middleware and reaches the gateway.
  results.push({
    experiment: "E5c pre-upgrade middleware, WebSocket client, valid Authorization header",
    observation: await wsAttempt(`${guardedWs}/guarded`, {
      headers: { authorization: `Bearer ${VALID_TOKEN}` },
      send: JSON.stringify({ event: "guarded.echo", data: { n: 3 } }),
    }),
  });

  // E5d: control proving the middleware runs for plain HTTP requests.
  results.push({
    experiment: "E5d pre-upgrade middleware, plain HTTP GET, no Authorization header",
    observation: await plainGet(`${guardedHttp}/guarded`),
  });

  // E5e: control proving an authorized plain GET falls through to the
  // upgrade handler instead of being answered by the middleware.
  results.push({
    experiment: "E5e pre-upgrade middleware, plain HTTP GET, valid Authorization header",
    observation: await plainGet(`${guardedHttp}/guarded`, {
      authorization: `Bearer ${VALID_TOKEN}`,
    }),
  });

  await guarded.close();

  writeFileSync(
    new URL("./results-hono.json", import.meta.url),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  console.log(JSON.stringify(results, null, 2));
}

await main();
