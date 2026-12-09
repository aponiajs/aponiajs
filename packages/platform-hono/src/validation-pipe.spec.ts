import { expect, test } from "bun:test";
import {
  Body,
  Controller,
  Module,
  Post,
  UsePipes,
  Validation,
  ValidationPipe,
} from "@aponiajs/common";
import { AponiaFactory } from "./index.ts";

const createUserSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "aponia-hono-validation-pipe-test",
    validate: (value: unknown) => {
      if (
        typeof value !== "object" ||
        value === null ||
        typeof (value as { readonly name?: unknown }).name !== "string" ||
        (value as { readonly name: string }).name.length === 0
      ) {
        return { issues: [{ message: "name is required", path: ["name"] }] };
      }
      return { value: value as { name: string } };
    },
  },
};

class CreateUser {
  declare readonly name: string;
}

Validation(createUserSchema)(CreateUser);

@Controller("users")
class UsersController {
  @Post()
  @UsePipes(new ValidationPipe())
  create(@Body() body: CreateUser): { name: string } {
    return { name: body.name };
  }
}

@Module({ controllers: [UsersController] })
class UsersModule {}

test("validates a body parameter through ValidationPipe on the Hono platform", async () => {
  const application = await AponiaFactory.create(UsersModule, { logger: false });

  try {
    const accepted = await application.handle(
      new Request("http://localhost/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "ada" }),
      }),
    );

    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ name: "ada" });

    const refused = await application.handle(
      new Request("http://localhost/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );

    expect(refused.status).toBe(400);
  } finally {
    await application.close();
  }
});
