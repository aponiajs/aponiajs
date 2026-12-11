# @aponiajs/cli

[![npm](https://img.shields.io/npm/v/%40aponiajs%2Fcli)](https://www.npmjs.com/package/@aponiajs/cli)

The Bun-native Aponia command-line interface.

## Install

```bash
bun add --global @aponiajs/cli@alpha
```

## Commands

```bash
aponia new my-api
aponia n my-api --dry-run
aponia new my-api --skip-install
aponia generate controller users
aponia g s users
aponia g resource users --type rest
aponia g router health --no-spec
aponia build
aponia dev
aponia --version
```

`aponia build` runs the configured project's own `build` script. The Bun
starter's `scripts/build.ts` registers the build plugin, so the same command
writes the two generated modules and bundles the application: `invokers.generated.ts`, which holds the route invokers the runtime would
otherwise compile at startup, and `descriptors.generated.ts`, which declares the
module graph as data so the application can boot without its decorators being
lowered. A declared route states the validator its `@Validation()` model was
declared with rather than the model class, and a declared gateway states its
path, handlers, and server properties as a `defineWebSocketGateway` plan,
so booting from the descriptor module reads no decorator metadata for either.
Both cover what they can prove and report what they cannot, so an
application chooses how far to go: pass `controllerInvokerArtifact` and
`moduleDescriptorArtifact` to `AponiaFactory.create` while still naming its root
module class, or ignore both files and keep booting exactly as before. Each file
records the framework release it was built against, and the runtime refuses one
from another release — and a descriptor module that holds no declaration for the
module the application names. A refusal is not an error: the application lowers
its decorated classes and compiles its own route bindings instead, so it costs a
cold start and never a wrong answer. A release-stamped artifact is adopted whole,
with no freshness check, so `aponia build` has to run again after the module
graph or a handler changes. What
it writes is laid out by the formatter your project already uses when it has one,
and by the `oxfmt` this package depends on at an exact version when it does not,
so both modules are committed application source a `vp check` accepts rather
than build output to hide from it.

The same generation is available as a Bun plugin, so a bundle cannot serve a
stale artifact:

```ts
// scripts/build.ts
import { buildPlugin } from "@aponiajs/cli";

const result = await Bun.build({
  entrypoints: ["./src/main.ts"],
  outdir: "./dist",
  target: "bun",
  plugins: [buildPlugin()],
});
if (!result.success) process.exit(1);
```

It runs both generators in Bun's `onStart` hook — before the bundler resolves
anything — prints the same change lines `aponia build` prints, and fails the
build when generation fails. A project created by `aponia new` ships that script
as `scripts/build.ts`, and both generated modules are committed, so a freshly
generated application passes `controllerInvokerArtifact` and
`moduleDescriptorArtifact` to `AponiaFactory.create` from its own `src/main.ts`,
serves through generated invokers, and boots from the declared module graph
before any build has run. `bun run build` then refreshes them rather than
creating them. Registering it is opt-in for an application you already have, and
a project without its own build script falls back to generating the two modules
without bundling.

`aponia new` is Bun-first: `.ts` import extensions and `bun test`. `--type esm`
selects the Nest-compatible ESM set with `.js` extensions and Vitest, and
`--type cjs` the CommonJS set with extensionless imports and Jest. Project
configuration lives in `aponia-cli.json`, and `aponia update` rewrites the
Aponia dependencies to the running release.

The generate command supports the Aponia schematic catalog: application, sub-app
(`app`), library, configuration, upgrade, plugin, mcp, class, controller,
decorator, filter, gateway, guard, interface, interceptor, middleware, module,
pipe, provider, resolver, resource, and service. Nest aliases are supported, and
`router`, `routers`, and `route` map to Aponia controllers. A custom `collection`
in `aponia-cli.json` selects its schematic factory unless `--collection` overrides
it. Generation executes code from the locally resolved collection; use it in a
trusted workspace. The configured default `@aponiajs/schematics` keeps the CLI's
native templates;
explicitly passing `--collection @aponiajs/schematics` uses the package's
Nest-compatible factories.

The first built-in `aponia generate app <name>` moves the original application
under `apps/<original>/`, creates `apps/<name>/`, and registers both. The
original stays the default, and the root keeps its package dependencies,
Bun configuration, and starter commands. Use `--dry-run` to preview the move
or `--project <name>` to target a different app in later commands.

Generated controllers, providers, services, modules, resources, gateways,
guards, interceptors, pipes, middleware, and filters are registered in the nearest Aponia module
unless `--skip-import` is used: controllers under `controllers`, enhancers, pipes, middleware, and
gateways under `providers`, and modules under `imports`.
Resource transports include REST, GraphQL code-first, GraphQL schema-first,
microservices, and WebSockets. REST generates a mounted controller and WebSockets
generate a mounted gateway; a microservice resource generates a registered
`@Controller()` whose methods carry `@MessagePattern()` handlers, and its file
names the one factory option that connects a transport. GraphQL generates an
unconnected resolver scaffold — the class is emitted beside the service, but the
module registers only the service, and the file's own comment names the seam to
connect — because there is no GraphQL decorator layer for a generated
resolver to mount through. The GraphQL surface is the `@aponiajs/graphql`
Yoga endpoint, which the scaffold does not connect itself to. Gateway
schematics emit `@WebSocketGateway("/<resource>")`; CRUD WebSocket resources
also emit `@SubscribeMessage()` handlers for create, read, update, and remove
events with `@MessageBody()` input binding.

A REST CRUD resource also generates `<name>.model.ts` with separate validated
classes for create bodies, update bodies, and path parameters. Controllers use
those classes directly in route decorators and parameter annotations, while
services share the create and update types. REST CRUD resources do not generate
DTO files; other transports retain their DTO or input scaffolds.

The separately published
[`create-aponia`](https://www.npmjs.com/package/create-aponia) package delegates
to the same generator. The documented CLI workflow uses the globally installed
`aponia` command consistently.

[npm package](https://www.npmjs.com/package/@aponiajs/cli) ·
[complete CLI guide](../../docs/tooling/cli.md) ·
[complete package catalog](../../docs/reference/packages.md)
