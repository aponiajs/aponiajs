import { Module, dynamicModule, provideFactory, type DynamicModule } from "@aponiajs/common";
import {
  provideConfiguration,
  provideRequestLifecycleHooksAsync,
  requirePlatformCapabilities,
} from "@aponiajs/common";
import { APPLICATION_CONTAINER, type ApplicationContainerRef } from "@aponiajs/core";
import {
  createOpenApiLifecycleHook,
  OPENAPI_RUNTIME,
  type OpenApiRuntime,
} from "./document/openapi-lifecycle.provider.ts";
import { readOpenApiInfo } from "./document/openapi-document.ts";
import type { OpenApiModuleOptions } from "./interfaces/openapi-module.interface.ts";

const defaultKey = "openapi";
const defaultPath = "/openapi";

/**
 * The module an application imports to serve an OpenAPI document for its own
 * routes.
 *
 * ```ts
 * const document = OpenApiModule.register({ configuration: OpenApiConfig });
 *
 * @Module({ imports: [document] })
 * export class AppModule {}
 * ```
 *
 * The document is built from the compiled route plans the application declared
 * and served by a request lifecycle hook, so the same registration answers the
 * same document on every platform — and an application that enables strict
 * code generation needs no generated invoker for a route it never declared.
 */
@Module({})
export class OpenApiModule {
  /**
   * Builds the OpenAPI module for one application.
   *
   * @param options - The configuration, literal source, mount path, and module key.
   * @returns A frozen registration the application's `imports` accepts.
   */
  static forRoot(options: OpenApiModuleOptions): DynamicModule {
    const { configuration, source, key, path, enabled } = options;
    const documentPath = path ?? defaultPath;
    const moduleKey = key ?? defaultKey;

    assertDocumentPath(documentPath);

    if (resolveOpenApiEnabled(enabled, source) === false) {
      // Disabled: the module still provides and exports the configuration,
      // so an application reads its own metadata back, but registers no
      // hook and serves no document.
      return dynamicModule({
        module: OpenApiModule,
        id: `OpenApiModule[${moduleKey}]`,
        instanceId: Symbol.for(`aponia.openapi:${moduleKey}`),
        providers: [
          provideConfiguration(configuration, source === undefined ? undefined : { source }),
        ],
        exports: [configuration],
      });
    }

    return dynamicModule({
      module: OpenApiModule,
      id: `OpenApiModule[${moduleKey}]`,
      instanceId: Symbol.for(`aponia.openapi:${moduleKey}`),
      providers: [
        provideConfiguration(configuration, source === undefined ? undefined : { source }),
        provideFactory(
          OPENAPI_RUNTIME,
          [configuration, APPLICATION_CONTAINER],
          (value: unknown, container: ApplicationContainerRef): OpenApiRuntime =>
            Object.freeze({
              info: readOpenApiInfo(value, configuration),
              mountPath: documentPath,
              container: () => container.current,
            }),
        ),
        provideRequestLifecycleHooksAsync([OPENAPI_RUNTIME], (runtime) =>
          createOpenApiLifecycleHook(runtime),
        ),
        requirePlatformCapabilities("openapi", ["http"]),
      ],
      exports: [configuration],
    });
  }

  /**
   * Builds the OpenAPI module for one application.
   *
   * @deprecated Use {@link OpenApiModule.forRoot}; retained for the beta line.
   */
  static register(options: OpenApiModuleOptions): DynamicModule {
    return OpenApiModule.forRoot(options);
  }
}

/**
 * Resolves whether the document is served.
 *
 * An explicit option wins. Otherwise the environment decides: production
 * does not serve the API shape unless the application opts in. The
 * `source` record is the environment substitute a test passes, so the
 * default reads `NODE_ENV` from it first and never touches
 * `process.env` when a test states the environment.
 */
function resolveOpenApiEnabled(
  enabled: boolean | undefined,
  source: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (enabled !== undefined) {
    return enabled;
  }
  const fromSource = source?.NODE_ENV;
  const nodeEnv = typeof fromSource === "string" ? fromSource : process.env.NODE_ENV;
  return nodeEnv !== "production";
}

/**
 * Refuses a mount path that is not an absolute path, while the registration
 * runs.
 */
function assertDocumentPath(path: unknown): asserts path is string {
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw new TypeError('An OpenAPI document path must be an absolute path such as "/openapi".');
  }
}
