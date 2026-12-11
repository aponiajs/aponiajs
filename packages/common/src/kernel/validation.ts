import { AponiaError } from "../exceptions/aponia-error.ts";
import { isStandardSchema, isValidatorSchema } from "../routing/route-schema.ts";
import { resolveRouteValidator } from "../routing/validation.ts";
import { type RouteSchemaSlot } from "../interfaces/route-schema.interface.ts";
import { type RouteValidatorInput } from "../interfaces/validation.interface.ts";
import { Compile, type Validator } from "typebox/compile";
import { Convert } from "typebox/value";
import { HttpError } from "../exceptions/http-error.ts";

/** One slot refusal: where the request failed and why. */
export interface ValidationIssue {
  /** The route slot that refused. */
  readonly slot: RouteSchemaSlot;
  /** The path inside the slot's value, when the validator stated one. */
  readonly path: string;
  /** The validator's message. */
  readonly message: string;
}

/** A pre-compiled slot validator that runs synchronously unless a Standard Schema returns a Promise. */
export type CompiledSlotValidator = (value: unknown) => unknown;

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function unwrapStandardResult(
  result: {
    readonly issues?: readonly { readonly path?: readonly unknown[]; readonly message: string }[];
    readonly value?: unknown;
  },
  slot: RouteSchemaSlot,
): unknown {
  if ("issues" in result && result.issues !== undefined) {
    throw validationFailure(
      slot,
      result.issues.map((issue) => ({
        slot,
        path: issue.path === undefined ? "" : issue.path.map(String).join("."),
        message: issue.message,
      })),
    );
  }
  return result.value;
}

/**
 * Compiles one slot's validator once at boot so request dispatch avoids
 * per-request metadata unwrapping, interpreted TypeBox parsing, and `async`
 * allocation on synchronous validators.
 *
 * A TypeBox validator with `coerce` converts its input in place: a frozen
 * input is cloned first, a non-frozen input is converted as given, so callers
 * must hand it a request-owned value they do not reuse after validation. The
 * compiled validator is called directly by the route pipeline; `validateSlot`
 * below is the uncached cold path for callers without a boot step (gateways),
 * not the hot path.
 *
 * @param validator - The declared validator, or `undefined` for an open slot.
 * @param slot - The slot the validator guards.
 * @param coerce - Whether TypeBox should convert string values to the declared type.
 * @returns The compiled validator, or `undefined` when the slot declares none.
 * @throws An `AponiaError` with `INVALID_VALIDATION_MODEL` when the declared
 * validator is neither a Standard Schema validator nor a TypeBox schema.
 *
 * @internal
 */
export function compileSlotValidator(
  validator: RouteValidatorInput | undefined,
  slot: RouteSchemaSlot,
  coerce: boolean,
): CompiledSlotValidator | undefined {
  if (validator === undefined) {
    return undefined;
  }

  const resolved = resolveRouteValidator(validator);

  if (isStandardSchema(resolved)) {
    const standard = resolved["~standard"];
    return (value: unknown): unknown => {
      const result = standard.validate(value);
      if (isPromiseLike(result)) {
        return result.then((settled) =>
          unwrapStandardResult(
            settled as {
              readonly issues?: readonly {
                readonly path?: readonly unknown[];
                readonly message: string;
              }[];
              readonly value?: unknown;
            },
            slot,
          ),
        );
      }
      return unwrapStandardResult(
        result as {
          readonly issues?: readonly {
            readonly path?: readonly unknown[];
            readonly message: string;
          }[];
          readonly value?: unknown;
        },
        slot,
      );
    };
  }

  if (isValidatorSchema(resolved)) {
    const compiled = Compile(resolved as never) as Validator;
    return (value: unknown): unknown => {
      // `Convert` mutates what it is handed. A frozen input must be cloned
      // first, or the conversion throws on the frozen object; a non-frozen
      // input is converted in place, which is safe because every pipeline
      // caller hands the validator a request-owned value and replaces the
      // slot with the validated output. The ownership verdict per caller
      // [verified]:
      //
      // - `body` is never cloned: the body slot compiles with `coerce:
      //   false`, and `readBody` hands it a fresh `JSON.parse` result (or a
      //   fresh copy when `stripDangerousKeys` removed a key), so there is
      //   no clone to drop for JSON bodies.
      // - `params` is not frozen on the shared-bootstrap host path (the hosts
      //   spread the router's record into a fresh object), so it converts in
      //   place with no clone there. The static-dispatch path freezes it instead
      //   (`matcher.match` returns `Object.freeze(params)`, stored unspread
      //   by `StaticDispatchRouteContext`), so a coercing validator clones
      //   param values on that path.
      // - `query`, `headers`, and `cookie` arrive frozen (`readQuery`,
      //   `readHeaders`, and `readCookies` freeze their records), so the
      //   clone stays for those slots until their producers stop freezing
      //   request-owned records.
      const input =
        coerce && typeof value === "object" && value !== null && Object.isFrozen(value)
          ? structuredClone(value)
          : value;
      const candidate = coerce ? Convert(resolved as never, input) : input;
      if (compiled.Check(candidate)) {
        return compiled.Decode(candidate);
      }
      throw validationFailure(
        slot,
        compiled.Errors(candidate).map((issue) => ({
          slot,
          path: issue.instancePath,
          message: issue.message,
        })),
      );
    };
  }

  // An unknown validator kind is a declaration mistake, not an open slot:
  // silently passing the value through would let an unvalidated request
  // reach the handler. Fail the boot (or the call) instead, naming the slot
  // and the kind that was declared.
  throw new AponiaError(
    "INVALID_VALIDATION_MODEL",
    `The "${slot}" validator is neither a Standard Schema validator nor a TypeBox schema.`,
    { slot, kind: describeValidatorKind(resolved) },
  );
}

/**
 * Names the kind a declared validator is, for an `INVALID_VALIDATION_MODEL`
 * refusal. Shared by the slot compiler and the pipes, so one unknown kind
 * reads the same way wherever it is refused.
 *
 * @internal
 */
export function describeValidatorKind(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "function") {
    return `function ${(value as { readonly name?: string }).name ?? "anonymous"}`;
  }
  if (typeof value === "object") {
    const constructor = (value as { readonly constructor?: { readonly name?: string } })
      .constructor;
    return constructor?.name ?? "object";
  }
  return typeof value;
}

/**
 * Runs one slot's validator over a decoded value.
 *
 * @param validator - The declared validator, or `undefined` for an open slot.
 * @param value - The decoded request value.
 * @param slot - The slot the value came from.
 * @param coerce - Whether TypeBox should convert string values to the declared type.
 * @returns The validator's output, or the value when the slot declares none.
 * @throws `HttpError` 422 with code `VALIDATION_ERROR` and the issue list.
 */
export async function validateSlot(
  validator: RouteValidatorInput | undefined,
  value: unknown,
  slot: RouteSchemaSlot,
  coerce: boolean,
): Promise<unknown> {
  const compiled = compileSlotValidator(validator, slot, coerce);
  if (compiled === undefined) {
    return value;
  }
  return await compiled(value);
}

function validationFailure(slot: RouteSchemaSlot, issues: readonly ValidationIssue[]): HttpError {
  return new HttpError("Unprocessable Content", {
    code: "VALIDATION_ERROR",
    detail: `The request "${slot}" did not match the route schema.`,
    extensions: { errors: issues },
  });
}
