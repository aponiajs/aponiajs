import { Controller, Get, Logger, Module } from "@aponiajs/common";

/**
 * The one-route module the strict-codegen checker boots through its
 * platform helpers in tests.
 *
 * It lives in its own file so the helpers can import it by path, exactly
 * as they import the real examples: a module imported by path is the
 * contract under test, and importing it from the spec would not exercise
 * that path. The module is also the shape the helpers expect from an
 * example file: an `AppModule` export, a `createAppModule` factory, and
 * an `appLogger` for the factory's options.
 */

@Controller("fixture")
class FixtureController {
  @Get()
  read(): string {
    return "fixture";
  }
}

@Module({ controllers: [FixtureController] })
export class AppModule {}

export function createAppModule(_options: unknown): typeof AppModule {
  return AppModule;
}

export const appLogger = new Logger("Fixture");
