import { expect, test } from "bun:test";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import * as TypeBox from "typebox/type";
import {
  AponiaError,
  BadRequestException,
  HttpError,
  StandardSchemaValidationPipe,
  Validation,
  ValidationPipe,
  type ArgumentMetadata,
} from "../index.ts";

const nameSchema: StandardSchemaV1<unknown, { name: string }> = {
  "~standard": {
    version: 1,
    vendor: "aponia-validation-pipe-test",
    validate: (value) => {
      if (
        typeof value !== "object" ||
        value === null ||
        typeof (value as { readonly name?: unknown }).name !== "string"
      ) {
        return { issues: [{ message: "name is required", path: ["name"] }] };
      }
      return { value: value as { name: string } };
    },
  },
};

const typeBoxSchema = TypeBox.Object({
  name: TypeBox.String(),
  role: TypeBox.Optional(TypeBox.String({ default: "member" })),
});

class StandardUser {
  declare readonly name: string;
}

Validation(nameSchema)(StandardUser);

class TypeBoxUser {
  declare readonly name: string;
  declare readonly role?: string;
}

Validation(typeBoxSchema)(TypeBoxUser);

class UnknownKindUser {
  declare readonly name: string;
}

Validation({} as never)(UnknownKindUser);

function bodyMetadata(metatype: unknown): ArgumentMetadata {
  return {
    type: "body",
    metatype: metatype as ArgumentMetadata["metatype"],
  };
}

test("validates a body parameter against its Standard Schema model and returns the value", async () => {
  const pipe = new ValidationPipe();

  await expect(pipe.transform({ name: "ada" }, bodyMetadata(StandardUser))).resolves.toEqual({
    name: "ada",
  });
});

test("refuses a body parameter that fails its Standard Schema model with 400", async () => {
  const pipe = new ValidationPipe();

  let failure: unknown;
  try {
    await pipe.transform({}, bodyMetadata(StandardUser));
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(BadRequestException);
  expect((failure as BadRequestException).getStatus()).toBe(400);
});

test("validates a body parameter against its TypeBox model and returns the value", async () => {
  const pipe = new ValidationPipe({ transform: true });

  await expect(pipe.transform({ name: "ada" }, bodyMetadata(TypeBoxUser))).resolves.toEqual({
    name: "ada",
  });
});

test("refuses a body parameter that fails its TypeBox model with 422 VALIDATION_ERROR", async () => {
  const pipe = new ValidationPipe();

  let failure: unknown;
  try {
    await pipe.transform({ name: 1 }, bodyMetadata(TypeBoxUser));
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(HttpError);
  expect((failure as HttpError).status).toBe(422);
  expect((failure as HttpError).code).toBe("VALIDATION_ERROR");
});

test("fails with INVALID_VALIDATION_MODEL when the model declares a validator of neither kind", async () => {
  const pipe = new ValidationPipe();

  let failure: unknown;
  try {
    await pipe.transform({ name: "ada" }, bodyMetadata(UnknownKindUser));
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_VALIDATION_MODEL");
});

test("passes a parameter with no metatype or a primitive metatype through untouched", async () => {
  const pipe = new ValidationPipe();
  const value = Object.freeze({ name: "ada" });

  await expect(pipe.transform(value, { type: "body" })).resolves.toBe(value);
  await expect(pipe.transform(value, bodyMetadata(String))).resolves.toBe(value);
  await expect(pipe.transform(value, bodyMetadata(Number))).resolves.toBe(value);
});

test("validates a value against a directly stated TypeBox schema", async () => {
  const pipe = new StandardSchemaValidationPipe(typeBoxSchema, { transform: true });

  await expect(pipe.transform({ name: "ada" }, { type: "body" })).resolves.toEqual({
    name: "ada",
  });
});

test("refuses a value that fails a directly stated TypeBox schema with 422", async () => {
  const pipe = new StandardSchemaValidationPipe(typeBoxSchema);

  let failure: unknown;
  try {
    await pipe.transform({ name: 1 }, { type: "body" });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(HttpError);
  expect((failure as HttpError).status).toBe(422);
  expect((failure as HttpError).code).toBe("VALIDATION_ERROR");
});

test("fails construction when the directly stated validator is of neither kind", () => {
  let failure: unknown;
  try {
    new StandardSchemaValidationPipe({} as never);
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_VALIDATION_MODEL");
});

test("returns the original value for a TypeBox schema when transform is off", async () => {
  const pipe = new StandardSchemaValidationPipe(typeBoxSchema);
  const value = Object.freeze({ name: "ada" });

  await expect(pipe.transform(value, { type: "body" })).resolves.toBe(value);
});
