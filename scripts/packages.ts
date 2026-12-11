import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * One workspace package: the directory under `packages/`, the name its
 * manifest declares, the manifest path relative to the workspace root, and
 * whether the manifest marks the package private.
 */
export interface WorkspacePackage {
  readonly directory: string;
  readonly name: string;
  readonly manifestPath: string;
  readonly isPrivate: boolean;
}

/**
 * Lists every package directory under `packages/`, in directory order.
 * A directory without a `package.json`, or a manifest without a name, is a
 * broken workspace and fails loudly instead of being silently skipped. A
 * workspace without a `packages/` directory has no packages.
 */
export async function listWorkspacePackages(
  workspaceRoot: string,
): Promise<readonly WorkspacePackage[]> {
  const packagesDirectory = join(workspaceRoot, "packages");
  let entries: readonly { readonly name: string; readonly isDirectory: () => boolean }[];
  try {
    entries = await readdir(packagesDirectory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Object.freeze([]);
    }
    throw error;
  }

  const packages: WorkspacePackage[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifestPath = join("packages", entry.name, "package.json");
    const manifest = (await Bun.file(resolve(workspaceRoot, manifestPath)).json()) as {
      readonly name?: unknown;
      readonly private?: unknown;
    };
    if (typeof manifest.name !== "string" || manifest.name.length === 0) {
      throw new Error(`${manifestPath} must declare a package name.`);
    }
    packages.push(
      Object.freeze({
        directory: entry.name,
        name: manifest.name,
        manifestPath,
        isPrivate: manifest.private === true,
      }),
    );
  }

  return Object.freeze(
    packages.toSorted((left, right) => left.directory.localeCompare(right.directory)),
  );
}

/**
 * Lists the packages that ship to npm: every workspace package whose
 * manifest does not mark it private. The `aponiajs` facade is the only
 * private package, so this is 44 of the 45 workspace packages.
 */
export async function listPublishablePackages(
  workspaceRoot: string,
): Promise<readonly WorkspacePackage[]> {
  const packages = await listWorkspacePackages(workspaceRoot);
  return Object.freeze(packages.filter((workspacePackage) => !workspacePackage.isPrivate));
}

/**
 * The artifact directory each publishable package packs into, keyed by
 * package directory. The names encode the publish order: the publish steps
 * glob the release-artifacts and canary-artifacts trees for tarballs, and
 * the shell sorts that glob lexicographically, so a package's dependencies
 * must sort before it. `@aponiajs/core`, `@aponiajs/queue`, and
 * `@aponiajs/database` depend on `@aponiajs/lifetimes`, so lifetimes packs
 * as `01c-lifetimes`, before `02-core`; `01-common` stays
 * first because every other package depends on it.
 */
export const publishArtifactDirectories = Object.freeze({
  common: "01-common",
  compiler: "01a-compiler",
  client: "01b-client",
  lifetimes: "01c-lifetimes",
  core: "02-core",
  "platform-elysia": "04-platform-elysia",
  schematics: "04a-schematics",
  cli: "05-cli",
  "create-aponia": "06-create-aponia",
  devtools: "07-devtools",
  cron: "08-cron",
  graphql: "09-graphql",
  testing: "10-testing",
  openapi: "11-openapi",
  cors: "12-cors",
  mcp: "14-mcp",
  cache: "15-cache",
  events: "16-events",
  http: "17-http",
  "rate-limit": "18-rate-limit",
  security: "19-security",
  session: "20-session",
  compression: "21-compression",
  auth: "22-auth",
  queue: "25-queue",
  database: "26-database",
  microservices: "29-microservices",
  serverless: "30-serverless",
  nitro: "33-nitro",
  cloudflare: "33a-cloudflare",
  view: "35-view",
  "platform-hono": "36-platform-hono",
  "platform-h3": "37-platform-h3",
  "platform-node": "37a-platform-node",
  "platform-deno": "37b-platform-deno",
  config: "38-config",
  cqrs: "39-cqrs",
  "mapped-types": "40-mapped-types",
  "serve-static": "41-serve-static",
  terminus: "42-terminus",
  metrics: "43-metrics",
  opentelemetry: "44-opentelemetry",
  idempotency: "45-idempotency",
  redis: "46-redis",
} as const satisfies Readonly<Record<string, string>>);

/**
 * Returns the artifact directory for a publishable package directory, or
 * `undefined` when the directory has no artifact because it is not
 * publishable.
 */
export function publishArtifactDirectory(directory: string): string | undefined {
  return (publishArtifactDirectories as Readonly<Record<string, string>>)[directory];
}
