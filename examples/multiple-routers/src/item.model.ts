import { Validation, type InferValidatorOutput } from "@aponiajs/common";
import { t } from "elysia";

/* oxlint-disable typescript/no-unsafe-declaration-merging -- Validation models are metadata tokens for Elysia-validated plain objects; Aponia never constructs them. */

/** Elysia's `t` is a platform-native validator, accepted without conversion. */
const createItemSchema = t.Object({
  name: t.String({ minLength: 2 }),
  quantity: t.Integer({ minimum: 1 }),
});

/**
 * The body the create and replace routes accept. Declaring the model on the
 * route lets the build prove the body is validated.
 */
@Validation(createItemSchema)
export class CreateItem {}
export interface CreateItem extends InferValidatorOutput<typeof createItemSchema> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */
