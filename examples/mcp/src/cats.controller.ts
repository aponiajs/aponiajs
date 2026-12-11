import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Validation,
  type InferValidatorOutput,
} from "@aponiajs/common";
import { z } from "zod";

const createCatSchema = z.object({ name: z.string().min(1) });

/* oxlint-disable typescript/no-unsafe-declaration-merging -- Validation models are metadata tokens for plain objects; Aponia never constructs them. */
@Validation(createCatSchema)
export class CreateCat {}
export interface CreateCat extends InferValidatorOutput<typeof createCatSchema> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

/**
 * The controller the MCP endpoint auto-exposes.
 *
 * Every route here becomes one MCP tool named `cats.<method>` because
 * `AppModule` lists this controller in `autoExpose.allow`. No `@Tool`
 * decorator is needed on any method.
 */
@Controller("cats")
export class CatsController {
  /** Lists every cat. Callable as the `cats.findAll` tool. */
  @Get("/")
  findAll(): readonly string[] {
    return ["tom", "felix"];
  }

  /** Reads one cat by id. Callable as the `cats.findOne` tool. */
  @Get(":id")
  findOne(@Param("id") id: string): string {
    return `cat-${id}`;
  }

  /** Creates one cat. Callable as the `cats.create` tool. */
  @Post("/", { body: CreateCat })
  create(@Body() body: CreateCat): { id: string; name: string } {
    return { id: "new", name: body.name };
  }
}

/**
 * The controller the MCP endpoint does not expose.
 *
 * `AdminController` is not in `autoExpose.allow`, so its routes stay
 * HTTP-only and no MCP primitive answers for them.
 */
@Controller("admin")
export class AdminController {
  /** Answers the admin status over HTTP only. */
  @Get("/")
  status(): string {
    return "ok";
  }
}
