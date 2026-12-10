import type { ConfigurationToken } from "@aponiajs/common";
import type { OpenApiConfiguration } from "./openapi-document.interface.ts";

/**
 * How an application declares the document in its `imports`.
 *
 * The metadata arrives through `configuration` rather than as an options
 * object, and that is the contract this package exists to add: a validated
 * configuration turns a missing title or a blank version into a refused boot
 * with a code and an issue list, where a loose object literal reaches the
 * document builder and becomes a document that says whatever the value happened
 * to hold.
 */
export interface OpenApiModuleOptions {
  /**
   * The declaration whose value states the document's own metadata.
   *
   * The module provides this token itself, from the environment unless `source`
   * says otherwise, and exports it, so the same validated value is both what
   * the document carries and what the application can inject. It is a
   * `defineConfiguration` result rather than a schema, because the token is
   * what the container keys the value by and the schema alone has no identity a
   * graph could resolve.
   */
  readonly configuration: ConfigurationToken<OpenApiConfiguration>;
  /**
   * The record the configuration's schema validates, instead of `process.env`.
   *
   * Present for the same reason `provideConfiguration` accepts it: a literal is
   * how a test — or an application reading a file rather than its environment —
   * validates without mutating the process. Omitting it reads the environment,
   * which is what an application in production wants and what a test must not
   * get.
   */
  readonly source?: Readonly<Record<string, unknown>>;
  /**
   * The module's stable identity, which is what the graph keys the registration
   * by.
   *
   * Two registrations under one key are one module identity, which the graph
   * refuses as a duplicate rather than mounting one and dropping the other.
   * Defaults to `"openapi"`.
   *
   * A distinct key is a second module and a second document. Each registration
   * mounts its own controller at its own path, so an application that declares
   * two registrations under distinct keys gets two graph nodes and two
   * documents: the path of each serves the document its own configuration
   * describes. Both modules export the same configuration token, so reading it
   * back raises `AMBIGUOUS_PROVIDER` rather than picking a winner. One
   * registration per application is the supported shape.
   */
  readonly key?: string;
  /**
   * Where the document is served, as an absolute path.
   *
   * This path serves the documentation page the registration mounts, and
   * `<path>/json` serves the document itself. Defaults to `"/openapi"`.
   *
   * A path that is not an absolute path is refused with a `TypeError` while the
   * registration runs. That is deliberate and different from a configuration
   * refusal: the metadata is data an environment can get wrong, so it is
   * validated with an error code and an issue list, while a mount path is
   * written in source and a wrong one is a mistake in the declaration itself.
   */
  readonly path?: string;
  /**
   * Whether the document is served.
   *
   * Defaults to `true` unless `NODE_ENV` is `"production"`, where it
   * defaults to `false`: serving the application's API shape in
   * production is an explicit opt-in, not a default. Pass `true` to serve
   * it in production, `false` to turn it off anywhere. When `source`
   * carries `NODE_ENV`, that value is what the default reads, so a test
   * states the environment without mutating the process.
   *
   * A disabled registration still provides and exports the configuration
   * — an application may read its own metadata — but mounts no
   * controller, so no document is served.
   */
  readonly enabled?: boolean;
}
