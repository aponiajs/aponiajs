# AponiaJS

AponiaJS is a TypeScript framework for building server-side applications on [Bun](https://bun.sh). Organize features into modules, inject providers into controllers, and run the application on Elysia, Hono, H3, Node.js, or Deno.

[![CI](https://github.com/aponiajs/aponiajs/actions/workflows/ci.yml/badge.svg)](https://github.com/aponiajs/aponiajs/actions/workflows/ci.yml)
[![CLI npm version](https://img.shields.io/npm/v/%40aponiajs%2Fcli?label=CLI)](https://www.npmjs.com/package/@aponiajs/cli)
[![Bun](https://img.shields.io/badge/Bun-1.4.5-black)](https://bun.sh)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

## Installation

With Bun 1.4.5 or later installed, scaffold an application and start the development server from its project directory.

```bash
bun add --global @aponiajs/cli
aponia new my-api
cd my-api
bun run dev
```

In another terminal, make a request to the generated controller.

```bash
curl http://localhost:3000/
```

The response body is `Hello from my-api!`. The starter uses Elysia and configures TypeScript decorator metadata. See [Install and generate](./docs/learn/02-install-and-generate.md) for the generated files and the commands that add a feature.

## Description

A **module** groups a feature's controllers and providers. A **controller** maps incoming requests to methods. A **provider** supplies logic or data to other classes through dependency injection. The factory from your platform package assembles these pieces and creates the application.

## Quick start

To add AponiaJS to an existing Bun project, install the framework and its supported Elysia version.

```bash
bun add @aponiajs/common @aponiajs/platform-elysia
bun add --exact elysia@2.0.0-rc.4
```

Set `experimentalDecorators` and `emitDecoratorMetadata` to `true` in `tsconfig.json`. Run Bun from the directory containing that configuration. Create `src/main.ts` with a controller that delegates `GET /users` to an injected service.

```ts
import { Controller, Get, Injectable, Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";

@Injectable()
class UsersService {
  findAll(): readonly string[] {
    return ["Ada", "Grace"];
  }
}

@Controller("users")
class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  findAll(): readonly string[] {
    return this.users.findAll();
  }
}

@Module({ controllers: [UsersController], providers: [UsersService] })
class AppModule {}

const application = await AponiaFactory.create(AppModule);
await application.listen(3000);
```

Start the application with `bun run src/main.ts` and open `http://localhost:3000/users`. The endpoint responds with `["Ada","Grace"]`. See the [platform guide](./docs/platforms/adapters.md) for Hono, H3, Node.js, Deno, and delivery through Nitro or serverless handlers.

## Documentation

| If you want to                                | Start here                                                   |
| --------------------------------------------- | ------------------------------------------------------------ |
| Build your first application                  | [Learning path](./docs/learn/README.md)                      |
| Share providers or configure a feature module | [Build guides](./docs/build/README.md)                       |
| Add authentication, persistence, or messaging | [Services](./docs/services/README.md)                        |
| Generate features or manage a workspace       | [CLI reference](./docs/tooling/cli.md)                       |
| Move an existing NestJS application           | [Migrating from NestJS](./docs/build/migrating-from-nest.md) |
| Test controllers and override providers       | [Testing](./docs/build/testing.md)                           |

Browse the [documentation index](./docs/README.md) for the complete guide and reference set.

## Packages

Applications install the platform and feature packages they use. The [package catalog](./docs/reference/packages.md) lists the install commands and responsibilities. The [API reference](./docs/reference/api.md) lists public exports by package.

## Release status

The [package catalog](./docs/reference/packages.md#published-packages) records the npm release. See the [stability policy](./docs/reference/stability.md) for public API guarantees and the [support policy](./docs/reference/support.md) for release channels and maintenance.

## Support

Use [GitHub Issues](https://github.com/aponiajs/aponiajs/issues) to report defects or request features. Report vulnerabilities through the process in [SECURITY.md](./SECURITY.md).

## Contributing

Read [AGENTS.md](./AGENTS.md) and [RULES.md](./RULES.md) before changing framework packages. Install the workspace and run the verification gates from the repository root.

```bash
bun install
bun run check
bun run test:coverage
bun run test:vite-plus
```

See [Releasing](./docs/operations/releasing.md) for versioning and publication.

## License

AponiaJS is [MIT licensed](./LICENSE).
