# Learning Path

Start with a generated Bun application and make your first HTTP request. Then build a users endpoint in stages as you learn where to put routes, business logic, and request checks. The later chapters cover running and testing the application. The final chapter explains the release checks for AponiaJS contributors.

| Chapter                                                         | What you will learn                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [01 · Overview](./01-overview.md)                               | Identify where features, dependencies, and HTTP routes belong.           |
| [02 · Install and generate](./02-install-and-generate.md)       | Generate a project, start it, and check its first response.              |
| [03 · Modules](./03-modules.md)                                 | Add a feature module and choose which providers it shares.               |
| [04 · Providers and injection](./04-providers-and-injection.md) | Supply classes and values by token and choose an instance lifetime.      |
| [05 · Controllers and routes](./05-controllers-and-routes.md)   | Call a service through an HTTP route and configure how the route mounts. |
| [06 · Request parameters](./06-request-parameters.md)           | Bind an argument to a path parameter, query, or other request field.     |
| [07 · Validation](./07-validation.md)                           | Define request and response schemas and try an invalid request.          |
| [08 · Enhancers](./08-enhancers.md)                             | Control route access, wrap handler execution, and answer exceptions.     |
| [09 · Files](./09-files.md)                                     | Receive multipart uploads and return file downloads.                     |
| [10 · Lifecycle](./10-lifecycle.md)                             | Choose hooks for initialization, startup, and cleanup.                   |
| [11 · Errors](./11-errors.md)                                   | Return a deliberate HTTP failure and diagnose a framework error.         |
| [12 · Logging](./12-logging.md)                                 | Follow startup and request errors or supply your own logger.             |
| [13 · Native plugins](./13-native-plugins.md)                   | Register an Elysia plugin and type the context it provides.              |
| [14 · Devtools](./14-devtools.md)                               | Inspect the running application's module graph and routes.               |
| [15 · Testing](./15-testing.md)                                 | Override a provider and make test requests without opening a port.       |
| [16 · Releasing](./16-releasing.md)                             | Prepare and verify a framework release for npm.                          |

To look up a contract while working through the chapters, use the [architecture guide](../build/architecture-and-style.md), [dependency injection guide](../build/dependency-injection.md), [testing guide](../build/testing.md), or [CLI reference](../tooling/cli.md).
