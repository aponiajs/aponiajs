/**
 * H3 side of the WebSocket 403-before-upgrade spike.
 *
 * Boots the shared spike module on the real H3 host, listens on a real
 * Bun server, and drives a real client at it. Every experiment prints its
 * observation as JSON and the run writes `results-h3.json` beside this file.
 *
 * Run from the repository root:
 *
 * ```bash
 * bun spikes/hono-h3-ws-reject/run-h3.ts
 * ```
 */
import { writeFileSync } from "node:fs";
import { AponiaFactory, type H3Application } from "@aponiajs/platform-h3";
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

  // E5a: negative control. The H3 host's Bun listener intercepts upgrade
  // requests before the H3 application ever sees them, so an H3 middleware
  // registered through `configureNative` cannot refuse an upgrade. This
  // experiment proves that bypass: the socket still opens and the guard
  // still closes it with 1008 afterwards.
  const guarded = await AponiaFactory.create(SpikeModule, {
    logger: false,
    configureNative: (native: never) => {
      const app = native as H3Application;
      app.use(async (event, next) => {
        if (
          event.url.pathname === "/guarded" &&
          event.req.headers.get("authorization") !== `Bearer ${VALID_TOKEN}`
        ) {
          return new Response("Forbidden", { status: 403 });
        }
        return next();
      });
      return app;
    },
  });
  await guarded.listen(0);
  const guardedHttp = guarded.getUrl();
  const guardedWs = guardedHttp.replace("http", "ws");

  results.push({
    experiment: "E5a H3 middleware, WebSocket client, no Authorization header",
    observation: await wsAttempt(`${guardedWs}/guarded`),
  });

  // E5d: control proving the middleware runs for plain HTTP requests.
  results.push({
    experiment: "E5d H3 middleware, plain HTTP GET, no Authorization header",
    observation: await plainGet(`${guardedHttp}/guarded`),
  });

  // E5e: control proving an authorized plain GET falls through the
  // middleware to the gateway route.
  results.push({
    experiment: "E5e H3 middleware, plain HTTP GET, valid Authorization header",
    observation: await plainGet(`${guardedHttp}/guarded`, {
      authorization: `Bearer ${VALID_TOKEN}`,
    }),
  });

  await guarded.close();

  writeFileSync(
    new URL("./results-h3.json", import.meta.url),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  console.log(JSON.stringify(results, null, 2));
}

await main();
