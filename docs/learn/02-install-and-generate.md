# 02 · Install and generate

**Use when:** you need a running AponiaJS project, whether you start from scratch or add the framework to an existing Bun application.

Start with a generated Bun project and send a request to its first route. If you already have a Bun project, you can install the runtime packages and use your existing application structure.

## New application

With Bun installed, run these commands from the directory that should contain `my-api`. The CLI writes the starter and installs its dependencies. `bun run dev` starts the server and reloads it when source files change.

```bash
bun add --global @aponiajs/cli
aponia new my-api
cd my-api
bun run dev
```

Leave the server running. From a second terminal, request the root route at the starter's default port.

```bash
curl -i http://localhost:3000/
```

The response has HTTP status `200` and this body.

```text
Hello from my-api!
```

If port `3000` is in use, stop the development server with `Ctrl+C` and start it again with `PORT=3001 bun run dev`. Use port `3001` in this request and the requests in later chapters.

For a one-off project creation, `bun create aponia my-api` runs the same generator. Then enter the project directory and run `bun run dev`. The generation commands in later chapters use the globally installed `aponia` command. See [CLI project creation](../tooling/cli.md#create-an-application).

## Existing project

To add AponiaJS to an existing Bun application, install the shared APIs and the Elysia platform at matching AponiaJS versions. Pin Elysia to the exact peer version the platform requires.

```bash
bun add @aponiajs/common @aponiajs/platform-elysia
bun add --exact elysia@2.0.0-rc.4
```

Set `experimentalDecorators` and `emitDecoratorMetadata` to `true` under `compilerOptions` in the project's `tsconfig.json`. Bun reads that configuration from the working directory. A decorated route can answer `404` when Bun runs it without the required decorator settings. Follow [the bootstrap example](./05-controllers-and-routes.md#bootstrap) once your project has a root module. See [Elysia compatibility](../platforms/elysia-compatibility.md#supported-version) and the [package catalog](../reference/packages.md) for supported versions.

## Generated layout

The starter keeps its first route and related files directly under `src/`. Open `app.controller.ts` to trace the request you just made.

| File                         | Role                                                        |
| ---------------------------- | ----------------------------------------------------------- |
| `src/main.ts`                | Creates the application and listens on the configured port. |
| `src/app.module.ts`          | Registers the initial controller and providers.             |
| `src/app.controller.ts`      | Receives `GET /` and calls the service for the greeting.    |
| `src/app.service.ts`         | Returns the greeting you saw in the response.               |
| `src/app.controller.spec.ts` | Checks the controller's greeting with `bun test`.           |
| `src/config.ts`              | Validates `PORT` and supplies the default of `3000`.        |

The starter reads the validated port through `application.get(AppConfig)` in `main.ts`. For the complete file tree, see [the generated project](../tooling/cli.md#generated-project).

New features get their own directory. From `my-api`, preview an empty users module or a complete REST resource. The CLI prints the files it would create or update. Both previews target `src/users/`.

```bash
aponia generate module users --dry-run
aponia generate resource users --type rest --dry-run
```

The REST resource preview includes `src/users/users.model.ts`, with separate `@Validation()` models for create input, partial update input, and path parameters. The next chapter builds the module in steps. For shorter spellings such as `aponia g mo users` and `aponia g res users`, see [CLI generation](../tooling/cli.md#generate).

[Next · 03 · Modules](./03-modules.md)
