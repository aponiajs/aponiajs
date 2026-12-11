# Examples

One runnable application per topic. Each directory is named after what it
demonstrates, boots on its own port, and ships end-to-end tests that assert the
behavior the framework promises.

| Example                | Demonstrates                                                                                           | Port | Command                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ---- | -------------------------------------- |
| `basic`                | A minimal application with a feature module, plus the application's own start and stop and its logging | 3000 | `bun run example:basic`                |
| `multiple-routers`     | Several controllers, path prefixes, every HTTP method decorator                                        | 3010 | `bun run example:multiple-routers`     |
| `dependency-injection` | Every provider kind, tokens, visibility, and graph failures                                            | 3020 | `bun run example:dependency-injection` |
| `validation`           | One-schema model classes over Standard Schema and native validation                                    | 3030 | `bun run example:validation`           |
| `request-parameters`   | Named, whole, and absent parameter decorators over input, cookies, request, and response               | 3040 | `bun run example:request-parameters`   |
| `native-plugins`       | Native Elysia plugins mounted, deduplicated, and typed                                                 | 3050 | `bun run example:native-plugins`       |
| `descriptors`          | The same framework with no decorators at all                                                           | 3060 | `bun run example:descriptors`          |
| `websockets`           | Nest-style gateways backed by native Elysia WebSockets                                                 | 3070 | `bun run example:websockets`           |
| `files`                | Uploads through the body slot, named downloads, and static assets                                      | 3080 | `bun run example:files`                |
| `lifecycle`            | A provider that announces its own start and stop                                                       | 3090 | `bun run example:lifecycle`            |
| `mcp`                  | A Model Context Protocol endpoint mounted from the official SDK server                                 | 3200 | `bun run example:mcp`                  |
| `configuration`        | A declared configuration, validated once at boot, injected, and read back                              | 3100 | `bun run example:configuration`        |
| `devtools`             | What a boot compiled and what each request answered, served by the app itself                          | 3110 | `bun run example:devtools`             |
| `eden-treaty`          | End-to-end type safety with Eden Treaty, path-agnostic DTOs, and inline schemas                        | 3120 | `bun run example:eden-treaty`          |
| `eden-treaty-hono`     | The same treaty on Hono, typed by `@aponiajs/client` from the generated route map                      | 3121 | `bun run example:eden-treaty-hono`     |
| `eden-treaty-h3`       | The same treaty on H3, typed by `@aponiajs/client` from the generated route map                        | 3122 | `bun run example:eden-treaty-h3`       |
| `reference`            | The full stack in one app: config, Drizzle, auth, queue, metrics, and health probes                    | 3130 | `bun run example:reference`            |
| `microservices`        | Message patterns, CBOR envelopes, and request/event handlers across services                           | 3140 | `bun run example:microservices`        |
| `serverless`           | Web Fetch and AWS Lambda deployment adapters                                                           | 3150 | `bun run example:serverless`           |
| `nitro`                | Nitro 3 RC server route delivery adapter                                                               | 3160 | `bun run example:nitro`                |
| `hono`                 | A decorated application booted onto the Hono platform                                                  | 3180 | `bun run example:hono`                 |
| `h3`                   | A decorated application booted onto the H3 platform                                                    | 3190 | `bun run example:h3`                   |
| `node`                 | A decorated application booted onto the native Node platform                                           | 3003 | `bun run example:node`                 |
| `deno`                 | A decorated application booted onto the native Deno platform                                           | 3004 | `bun run example:deno`                 |
| `cloudflare`           | A decorated application delivered as a Cloudflare Worker                                               | 3161 | `bun run example:cloudflare`           |
| `mvc`                  | Laravel-style nested feature views, Blade templates, and automatic HTMX adaptation                     | 3170 | `bun run example:mvc`                  |

Run every suite the way CI does:

```bash
bun run test:examples
```

Each example keeps the same shape: `src/app.module.ts` composes it, `src/main.ts`
bootstraps it, `test/application.ts` holds the request helpers, and
`test/*.e2e-spec.ts` asserts the topic.
