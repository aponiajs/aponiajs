import type { PipeType } from "./pipe.interface.ts";
import type { ClassToken } from "./token.interface.ts";
import type { CustomParamFactory } from "./custom-parameter.interface.ts";
import type { routeParameterKinds } from "../routing/route-parameters.ts";

/** The request piece a handler parameter binds to. */
export type RouteParameterKind = (typeof routeParameterKinds)[number];

/** One compiled handler parameter: its position, its kind, its named property, and any pipes. */
export interface RouteParameterMetadata {
  /** The zero-based parameter position. */
  readonly index: number;
  /** The request piece this parameter reads. */
  readonly kind: RouteParameterKind;
  /** The named property to read, or the whole piece when `undefined`. */
  readonly property?: string | undefined;
  /** Custom parameter factory callback when kind is "custom". */
  readonly factory?: CustomParamFactory<unknown, unknown>;
  /** Custom data passed to custom parameter factory. */
  readonly data?: unknown;
  /** The pipes applied to this parameter, if any. */
  readonly pipes?: readonly PipeType[];
  /**
   * The constructor TypeScript recorded for this parameter, when one exists.
   *
   * `design:paramtypes` is how a pipe knows what a parameter is: a
   * `ValidationPipe` reads the `@Validation()` model this names, so a body
   * parameter typed as a validation model is validated rather than passed
   * through. `undefined` when the parameter has no recorded type.
   */
  readonly metatype?: ClassToken<unknown> | undefined;
}
