import { describe, expect, test } from "bun:test";
import type { CanActivate, RouteContext } from "@aponiajs/common";
import { compileUnrolledGuards } from "./enhancer-pipeline.ts";
import { StaticRouteExecutionContext } from "./static-execution-context.ts";

const forbiddenResponse = Object.freeze({ forbidden: true });

class SampleController {
  handler(this: void): void {}
}

function makeContext(): RouteContext {
  return {
    request: new Request("http://localhost/"),
    set: { headers: {}, status: 200 },
  } as unknown as RouteContext;
}

function makeExecContext(): StaticRouteExecutionContext {
  const instance = new SampleController();
  return new StaticRouteExecutionContext(instance, instance.handler);
}

/** A zero-argument guard answering the given value on every call. */
function zeroArgGuard(value: unknown): CanActivate {
  return {
    canActivate(): boolean | Promise<boolean> {
      return value as boolean | Promise<boolean>;
    },
  };
}

/** A one-argument guard answering the given value on every call. */
function oneArgGuard(value: unknown): CanActivate {
  return {
    canActivate(_context: unknown): boolean | Promise<boolean> {
      return value as boolean | Promise<boolean>;
    },
  };
}

describe("compileUnrolledGuards", () => {
  test("refuses a zero-argument single guard that returns undefined, null, 0, or false", () => {
    const execContext = makeExecContext();
    for (const value of [undefined, null, 0, false] as const) {
      const hook = compileUnrolledGuards([zeroArgGuard(value)], execContext, forbiddenResponse);
      expect(hook).toBeDefined();
      expect(hook!(makeContext())).toBe(forbiddenResponse);
    }
  });

  test("lets a zero-argument single guard that returns true reach the handler", () => {
    const execContext = makeExecContext();
    const hook = compileUnrolledGuards([zeroArgGuard(true)], execContext, forbiddenResponse);
    expect(hook!(makeContext())).toBeUndefined();
  });

  test("refuses a zero-argument single guard whose promise resolves to a falsy value", async () => {
    const execContext = makeExecContext();
    for (const value of [undefined, 0, false] as const) {
      const hook = compileUnrolledGuards(
        [zeroArgGuard(Promise.resolve(value))],
        execContext,
        forbiddenResponse,
      );
      expect(await hook!(makeContext())).toBe(forbiddenResponse);
    }
    const allowing = compileUnrolledGuards(
      [zeroArgGuard(Promise.resolve(true))],
      execContext,
      forbiddenResponse,
    );
    expect(await allowing!(makeContext())).toBeUndefined();
  });

  test("refuses a one-argument single guard that returns undefined, null, 0, or false", () => {
    const execContext = makeExecContext();
    for (const value of [undefined, null, 0, false] as const) {
      const hook = compileUnrolledGuards([oneArgGuard(value)], execContext, forbiddenResponse);
      expect(hook!(makeContext())).toBe(forbiddenResponse);
    }
    const allowing = compileUnrolledGuards([oneArgGuard(true)], execContext, forbiddenResponse);
    expect(allowing!(makeContext())).toBeUndefined();
  });

  test("refuses when the first of two guards returns a falsy value without calling the second", () => {
    const execContext = makeExecContext();
    let secondCalls = 0;
    const second: CanActivate = {
      canActivate(): boolean {
        secondCalls += 1;
        return true;
      },
    };
    for (const value of [undefined, 0, false] as const) {
      secondCalls = 0;
      const hook = compileUnrolledGuards(
        [oneArgGuard(value), second],
        execContext,
        forbiddenResponse,
      );
      expect(hook!(makeContext())).toBe(forbiddenResponse);
      expect(secondCalls).toBe(0);
    }
  });

  test("refuses when the second of two guards returns a falsy value", () => {
    const execContext = makeExecContext();
    for (const value of [undefined, null, 0, false] as const) {
      const hook = compileUnrolledGuards(
        [oneArgGuard(true), oneArgGuard(value)],
        execContext,
        forbiddenResponse,
      );
      expect(hook!(makeContext())).toBe(forbiddenResponse);
    }
    const allowing = compileUnrolledGuards(
      [oneArgGuard(true), oneArgGuard(true)],
      execContext,
      forbiddenResponse,
    );
    expect(allowing!(makeContext())).toBeUndefined();
  });

  test("refuses when an asynchronous guard in a two-guard chain resolves to a falsy value", async () => {
    const execContext = makeExecContext();
    const firstRefuses = compileUnrolledGuards(
      [oneArgGuard(Promise.resolve(undefined)), oneArgGuard(true)],
      execContext,
      forbiddenResponse,
    );
    expect(await firstRefuses!(makeContext())).toBe(forbiddenResponse);
    const secondRefuses = compileUnrolledGuards(
      [oneArgGuard(Promise.resolve(true)), oneArgGuard(Promise.resolve(0))],
      execContext,
      forbiddenResponse,
    );
    expect(await secondRefuses!(makeContext())).toBe(forbiddenResponse);
  });

  test("refuses when any guard in a three-guard chain returns a falsy value and stops the chain", () => {
    const execContext = makeExecContext();
    let thirdCalls = 0;
    const third: CanActivate = {
      canActivate(): boolean {
        thirdCalls += 1;
        return true;
      },
    };
    for (const value of [undefined, 0, false] as const) {
      thirdCalls = 0;
      const hook = compileUnrolledGuards(
        [oneArgGuard(true), oneArgGuard(value), third],
        execContext,
        forbiddenResponse,
      );
      expect(hook!(makeContext())).toBe(forbiddenResponse);
      expect(thirdCalls).toBe(0);
    }
    const allowing = compileUnrolledGuards(
      [oneArgGuard(true), oneArgGuard(true), oneArgGuard(true)],
      execContext,
      forbiddenResponse,
    );
    expect(allowing!(makeContext())).toBeUndefined();
  });

  test("refuses when an asynchronous guard in a three-guard chain resolves to a falsy value", async () => {
    const execContext = makeExecContext();
    const hook = compileUnrolledGuards(
      [oneArgGuard(true), oneArgGuard(Promise.resolve(null)), oneArgGuard(true)],
      execContext,
      forbiddenResponse,
    );
    expect(await hook!(makeContext())).toBe(forbiddenResponse);
  });
});
