# Elysia Compatibility

Install the Elysia release that AponiaJS tests before booting the platform.
Check the native call signatures when you upgrade a plugin or migrate code that
registers Elysia routes directly.

## Supported version

`@aponiajs/platform-elysia` pins Elysia to `2.0.0-rc.4`. The workspace manifests,
examples, and generator template use the same pin.

```json
"peerDependencies": {
  "elysia": "2.0.0-rc.4",
  "typebox": "^1.4.6"
}
```

Keep the exact Elysia pin. A caret range such as `^2.0.0-rc.4` also allows
later release candidates with the same version core and stable `2.x` releases.
The exact pin keeps the application on the release tested by AponiaJS.

Elysia 2 declares TypeBox as a peer and leaves `TSchema` to that package.
Import `TSchema` directly from `typebox`. Its stable peer range is `^1.4.6`.

## Release-candidate posture

`2.0.0-rc.4` is the verified release candidate. The Bun suites, example suites,
generated-application tests, and Vite+ conformance tests run against that
release. A newer release must pass those lanes before AponiaJS adopts it.

Contributors update the pin with `bun run version:elysia`. The command keeps
manifests, templates, and documentation in sync.
`scripts/update-elysia-version.spec.ts` checks that update. Consult the release
notes if your deployment requires a stable Elysia release.

## When the installed version is wrong

The peer dependency sets the supported version at install time. At bootstrap,
the platform checks for `route()` and also checks for `all()` when mounting an
`@All()` route. A missing method raises an `AponiaError` with code
`UNSUPPORTED_ELYSIA_VERSION` and identifies the route. The failure aborts
bootstrap before the application can listen.

```text
AponiaError: The installed Elysia does not expose route(), so "GET /health" cannot be mounted.
AponiaJS supports Elysia 2.0.x, where routes are registered with
route(method, path, hook, handler).
```

## Keeping one Elysia in a workspace

Use the same pin in every workspace package that depends on Elysia, including
examples and test fixtures. Bun can install separate copies when manifests
request different versions. A controller typed against one copy can then fail
assignment checks against the other.

```json
"elysia": "2.0.0-rc.4"
```

## Migrating from Elysia 1.4

Keep your AponiaJS controller decorators and update the Elysia calls in
`configureNative`, native plugins, and `controller(...)` callbacks.

| Area                           | Elysia 1.4                                                                          | Elysia 2                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Route registration             | `route(method, path, handler, hook)`                                                | `route(method, path, hook, handler)`                                         |
| Schema type                    | `TSchema` from `elysia`                                                             | `TSchema` from `typebox`                                                     |
| Configuration and plugin types | `SingletonBase`, `ElysiaConfig`, `MergeElysiaInstances`, `EventScope` from `elysia` | Import them from `elysia/types`.                                             |
| WebSocket type                 | `ElysiaWS<Context, Route>`                                                          | `ElysiaWS<Route>` from `elysia/ws`                                           |
| HTTP status map                | `InvertedStatusMap`                                                                 | `StatusMapBack`                                                              |
| HTTP status response           | `ElysiaCustomStatusResponse`                                                        | `ResponseStatus` from `@aponiajs/platform-elysia`                            |
| Schema union                   | `AnySchema`                                                                         | `AnySchema` from `elysia` covers `TypeBoxSchema \| StandardSchemaV1Like`.    |
| `ElysiaConfig`                 | Includes `aot`.                                                                     | Takes at least two type arguments. Use `precompile` for runtime compilation. |
| Instance configuration         | `app.config`                                                                        | Removed.                                                                     |
| Plugin hook                    | `resolve` has its own timing.                                                       | `derive` takes over that timing.                                             |
| Redirect                       | Assign `context.set.redirect`.                                                      | Return `redirect(url)`.                                                      |

For a native route with a hook, put the hook before the handler. Elysia rejects
`.get('/x', handler, hook)` at runtime and reports that Elysia 2 takes
`(path, hook, handler)`. AponiaJS keeps its native registration in
`routing/native-route.ts`, which raises `UNSUPPORTED_ELYSIA_VERSION` when the
required API is missing.

Set `elysia.precompile` in the AponiaJS factory options to control native runtime
route compilation. For Elysia's optional build-time compiler, use
`elysia/plugin/aot/bun`. For AponiaJS source generation, use `aponia build`.

## Native escape hatches

`configureNative` receives the root Elysia instance during bootstrap.
`controller` receives it in a route registration callback. Use the installed
Elysia API directly in both callbacks.

Run `bun test packages/platform-elysia/src/routing/native-route.spec.ts` to
verify the registration contract.

[Native plugins](./native-plugins.md) ·
[Eden Treaty](./eden-treaty.md) ·
[Elysia adapter README](../../packages/platform-elysia/README.md)
