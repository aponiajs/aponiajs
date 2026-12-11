import {
  Module,
  createToken,
  provideAlias,
  provideClass,
  provideFactory,
  provideValue,
} from "@aponiajs/common";
import { APPLICATION_NAME, GREETING_PREFIX, REQUEST_BUDGET } from "./settings.tokens.ts";
import { SettingsService } from "./settings.service.ts";

/**
 * Every provider kind in one module.
 *
 * `INTERNAL_BUDGET` is left out of `exports`, so importing modules cannot
 * see it — the alias `REQUEST_BUDGET` is what they read. The file still
 * exports the binding itself, so the build can name the one token the
 * providers share: a token is a fresh symbol per `createToken` call, so the
 * generated module must import this binding rather than recreate it.
 */
export const INTERNAL_BUDGET = createToken<number>("INTERNAL_BUDGET");

@Module({
  providers: [
    provideValue(APPLICATION_NAME, "dependency-injection"),
    provideFactory(GREETING_PREFIX, [APPLICATION_NAME], (name) => `Hello from ${name}`),
    provideValue(INTERNAL_BUDGET, 100),
    provideAlias(REQUEST_BUDGET, INTERNAL_BUDGET),
    provideClass(SettingsService, [APPLICATION_NAME, GREETING_PREFIX]),
  ],
  exports: [SettingsService, GREETING_PREFIX, REQUEST_BUDGET],
})
export class SettingsModule {}
