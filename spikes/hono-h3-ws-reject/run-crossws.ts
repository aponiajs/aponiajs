/**
 * Direct crossws probe for the H3 side of the spike.
 *
 * The H3 host's Bun listener intercepts upgrade requests before the H3
 * application sees them, so no H3 middleware can refuse an upgrade there.
 * The only pre-upgrade hook on that path is the crossws `upgrade` hook the
 * host already uses for the origins allowlist. This script proves, at the
 * library level, that an async guard-shaped check inside that hook can
 * refuse an upgrade with HTTP 403 before `server.upgrade` runs.
 *
 * It loads the exact `crossws/adapters/bun` module the production host
 * loads, resolved from the host file, and drives it through `Bun.serve`
 * the same way the host's `listen` does.
 *
 * Run from the repository root:
 *
 * ```bash
 * bun spikes/hono-h3-ws-reject/run-crossws.ts
 * ```
 */
import { writeFileSync } from "node:fs";
import { rawHandshake, wsAttempt } from "./client.ts";
import { VALID_TOKEN } from "./shared.ts";

interface CrosswsPeer {
  readonly id: string;
  readonly request: Request;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  subscribe(topic: string): void;
  publish(topic: string, data: string): void;
}

interface CrosswsMessage {
  text(): string;
}

interface CrosswsHooks {
  upgrade?(request: Request): unknown;
  open?(peer: CrosswsPeer): unknown;
  message?(peer: CrosswsPeer, message: CrosswsMessage): unknown;
  close?(peer: CrosswsPeer): unknown;
}

interface CrosswsBunAdapter {
  readonly websocket: Record<string, unknown>;
  handleUpgrade(request: Request, server: unknown): Promise<Response | undefined>;
}

type CrosswsBunFactory = (options: {
  readonly resolve: (request: Request) => CrosswsHooks | undefined;
}) => CrosswsBunAdapter;

interface ExperimentResult {
  readonly experiment: string;
  readonly observation: unknown;
}

async function main(): Promise<void> {
  const results: ExperimentResult[] = [];

  // Resolve the module exactly as the production H3 host resolves it.
  const hostPath = new URL("../../packages/platform-h3/src/host/h3-host.ts", import.meta.url)
    .pathname;
  const specifier = Bun.resolveSync("crossws/adapters/bun", hostPath);
  const { default: createCrossws } = (await import(specifier)) as {
    readonly default: CrosswsBunFactory;
  };

  const adapter = createCrossws({
    resolve: (request) => {
      if (new URL(request.url).pathname !== "/guarded") {
        return undefined;
      }
      return {
        async upgrade(request) {
          // Async guard-shaped check: the same shape a handshake guard
          // runs, placed in the hook that fires before the upgrade.
          await Promise.resolve();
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

  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        return adapter.handleUpgrade(request, server);
      }
      return new Response("not a websocket request", { status: 400 });
    },
    websocket: adapter.websocket as never,
  });
  const httpBase = `http://localhost:${server.port}`;
  const wsBase = httpBase.replace("http", "ws");

  // X1: raw handshake, no auth. A pre-upgrade refusal answers 403 here.
  results.push({
    experiment: "X1 crossws upgrade hook, raw handshake, no Authorization header",
    observation: await rawHandshake(`${httpBase}/guarded`, {}),
  });

  // X2: same refusal, observed through a real WebSocket client.
  results.push({
    experiment: "X2 crossws upgrade hook, WebSocket client, no Authorization header",
    observation: await wsAttempt(`${wsBase}/guarded`),
  });

  // X3: valid auth passes the hook and the socket upgrades and echoes.
  results.push({
    experiment: "X3 crossws upgrade hook, WebSocket client, valid Authorization header",
    observation: await wsAttempt(`${wsBase}/guarded`, {
      headers: { authorization: `Bearer ${VALID_TOKEN}` },
      send: "hello",
    }),
  });

  // X4: raw handshake, valid auth. Positive control for the upgrade path.
  results.push({
    experiment: "X4 crossws upgrade hook, raw handshake, valid Authorization header",
    observation: await rawHandshake(`${httpBase}/guarded`, {
      authorization: `Bearer ${VALID_TOKEN}`,
    }),
  });

  await server.stop(true);

  writeFileSync(
    new URL("./results-crossws.json", import.meta.url),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  console.log(JSON.stringify(results, null, 2));
}

await main();
