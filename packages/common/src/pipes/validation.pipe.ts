import { BadRequestException } from "../exceptions/built-in.exception.ts";
import { AponiaError } from "../exceptions/aponia-error.ts";
import { compileSlotValidator, describeValidatorKind } from "../kernel/validation.ts";
import { isStandardSchema, isValidatorSchema } from "../routing/route-schema.ts";
import { getValidationMetadata, resolveRouteValidator } from "../routing/validation.ts";
import type { RouteSchemaSlot } from "../interfaces/route-schema.interface.ts";
import type {
  RouteValidatorInput,
  ValidationModelClass,
} from "../interfaces/validation.interface.ts";
import type { ArgumentMetadata, PipeTransform } from "../interfaces/pipe.interface.ts";

/** One validation failure, shaped the way Nest's `ValidationError` is. */
export interface ValidationError {
  readonly property: string;
  readonly value?: unknown;
  readonly constraints?: Readonly<Record<string, string>>;
  readonly children?: readonly ValidationError[];
}

/** The options Nest's `ValidationPipe` accepts. */
export interface ValidationPipeOptions {
  /** Return the validator's parsed value instead of the original argument. */
  readonly transform?: boolean;
  /** Replace every message with a fixed sentence. */
  readonly disableErrorMessages?: boolean;
  /** Build the thrown value from the validation errors. */
  readonly exceptionFactory?: (errors: readonly ValidationError[]) => unknown;
  /** Shape one issue or group them by property. */
  readonly errorFormat?: "list" | "grouped";
  /** Truncate the message list past this length. */
  readonly maxErrorMessagesLength?: number;
  /** Validate parameters a custom decorator produced. */
  readonly validateCustomDecorators?: boolean;
}

/** The options `StandardSchemaValidationPipe` accepts. */
export interface StandardSchemaValidationPipeOptions {
  /** Return the validator's parsed value instead of the original argument. */
  readonly transform?: boolean;
  /** Build the thrown value from the validation errors. */
  readonly exceptionFactory?: (errors: readonly ValidationError[]) => unknown;
}

/**
 * Validates a parameter against the validator its `@Validation()` model
 * declares.
 *
 * Nest's `ValidationPipe` reads class-validator metadata. AponiaJS validates
 * with Standard Schema or TypeBox, so this pipe reads the validator the model
 * class already carries and answers the same `400` shape for a Standard Schema
 * failure, or the route-schema `422` shape for a TypeBox failure. A parameter
 * type with no validation model, and a primitive type, pass through untouched.
 * A model whose validator is neither kind fails with
 * `INVALID_VALIDATION_MODEL` rather than passing the value through unvalidated.
 */
export class ValidationPipe implements PipeTransform {
  readonly #options: ValidationPipeOptions;

  constructor(options: ValidationPipeOptions = {}) {
    this.#options = Object.freeze({ ...options });
  }

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (metadata.type === "custom" && this.#options.validateCustomDecorators !== true) {
      return value;
    }
    const metatype = metadata.metatype;
    if (metatype === undefined || isPrimitiveType(metatype)) {
      return value;
    }
    if (
      getValidationMetadata(metatype as ValidationModelClass) === undefined &&
      !("schema" in metatype && (metatype as { readonly schema?: unknown }).schema !== undefined)
    ) {
      return value;
    }
    const validator = resolveRouteValidator(metatype as RouteValidatorInput);
    if (isStandardSchema(validator)) {
      return validateWithStandardSchema(value, validator, this.#options);
    }
    return validateWithSlotValidator(value, validator, metadata.type, this.#options);
  }
}

/**
 * Validates a parameter against one stated validator.
 *
 * The schema is stated directly rather than through a model class, which is the
 * form a route that already declares `{ body }` uses. A Standard Schema
 * validator answers the `400` shape; a TypeBox schema answers the route-schema
 * `422` shape. A validator of neither kind fails construction with
 * `INVALID_VALIDATION_MODEL` rather than passing values through unvalidated.
 */
export class StandardSchemaValidationPipe implements PipeTransform {
  readonly #validator: unknown;
  readonly #options: StandardSchemaValidationPipeOptions;

  constructor(validator: RouteValidatorInput, options: StandardSchemaValidationPipeOptions = {}) {
    const resolved = resolveRouteValidator(validator);
    if (!isStandardSchema(resolved) && !isValidatorSchema(resolved)) {
      throw new AponiaError(
        "INVALID_VALIDATION_MODEL",
        "The validator is neither a Standard Schema validator nor a TypeBox schema.",
        { kind: describeValidatorKind(resolved) },
      );
    }
    this.#validator = resolved;
    this.#options = Object.freeze({ ...options });
  }

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (isStandardSchema(this.#validator)) {
      return validateWithStandardSchema(value, this.#validator, this.#options);
    }
    return validateWithSlotValidator(value, this.#validator, metadata.type, this.#options);
  }
}

interface StandardValidationResult {
  readonly value?: unknown;
  readonly issues?: readonly {
    readonly message?: string;
    readonly path?: readonly (string | number | { readonly key: string | number })[];
  }[];
}

async function validateWithStandardSchema(
  value: unknown,
  validator: unknown,
  options: ValidationPipeOptions | StandardSchemaValidationPipeOptions,
): Promise<unknown> {
  const standard = (
    validator as {
      readonly "~standard": {
        readonly validate: (
          value: unknown,
        ) => StandardValidationResult | Promise<StandardValidationResult>;
      };
    }
  )["~standard"];
  const result = await standard.validate(value);
  if (result.issues === undefined || result.issues.length === 0) {
    return options.transform === true ? result.value : value;
  }

  const errors = result.issues.map((issue): ValidationError =>
    Object.freeze({
      property: issue.path?.map(pathKey).join(".") ?? "value",
      constraints: Object.freeze({ validation: issue.message ?? "is invalid" }),
    }),
  );

  if ("exceptionFactory" in options && options.exceptionFactory !== undefined) {
    throw options.exceptionFactory(errors);
  }

  const pipeOptions = options as ValidationPipeOptions;
  const maximum = pipeOptions.maxErrorMessagesLength ?? errors.length;
  const limited = errors.slice(0, maximum);
  const message =
    pipeOptions.disableErrorMessages === true
      ? ["Bad Request"]
      : pipeOptions.errorFormat === "grouped"
        ? Object.fromEntries(limited.map((error) => [error.property, constraintMessage(error)]))
        : limited.map((error) => `${error.property}: ${constraintMessage(error)}`);
  throw new BadRequestException({
    statusCode: 400,
    message,
    error: "Bad Request",
  });
}

/**
 * Validates a parameter against a TypeBox validator through the slot compiler.
 *
 * A Standard Schema validator is handled by `validateWithStandardSchema`;
 * this is the TypeBox half, and it answers the route-schema `422` shape on
 * failure. An unknown kind is a declaration mistake: the compiler fails with
 * `INVALID_VALIDATION_MODEL` rather than passing the value through
 * unvalidated. Coercion stays off, so a string stays a string and the
 * validator either accepts the value as given or refuses it.
 */
async function validateWithSlotValidator(
  value: unknown,
  validator: unknown,
  type: ArgumentMetadata["type"],
  options: ValidationPipeOptions | StandardSchemaValidationPipeOptions,
): Promise<unknown> {
  const slot: RouteSchemaSlot = type === "param" ? "params" : type === "custom" ? "body" : type;
  const compiled = compileSlotValidator(validator as RouteValidatorInput, slot, false);
  if (compiled === undefined) {
    return value;
  }
  const decoded = await compiled(value);
  return options.transform === true ? decoded : value;
}

function constraintMessage(error: ValidationError): string {
  const constraints = error.constraints;
  return constraints === undefined ? "is invalid" : Object.values(constraints).join(", ");
}

function pathKey(entry: string | number | { readonly key: string | number }): string {
  return String(typeof entry === "object" ? entry.key : entry);
}

function isPrimitiveType(type: unknown): boolean {
  return (
    type === String || type === Number || type === Boolean || type === Array || type === Object
  );
}
