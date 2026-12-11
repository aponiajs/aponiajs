import {
  AponiaError,
  Inject,
  Injectable,
  Optional,
  type BeforeApplicationShutdown,
} from "@aponiajs/common";
import { HealthCheckError } from "../health-indicators/health-indicator.service.ts";
import type {
  HealthCheckResult,
  HealthIndicatorFunction,
  HealthIndicatorResult,
  TerminusModuleOptions,
} from "../interfaces/terminus.interface.ts";
import { TERMINUS_MODULE_OPTIONS } from "./terminus.constants.ts";

const maximumGracefulShutdownTimeoutMs = 2_147_483_647;

/**
 * Executes an array of health indicator functions and aggregates their results
 * into a NestJS Terminus `HealthCheckResult`.
 *
 * The service also owns the shutdown state Nest Terminus reports: as soon as
 * application shutdown begins, checks answer `"shutting_down"` with HTTP 503
 * so an orchestrator stops routing new traffic. On `SIGTERM`, the shutdown
 * hook then waits `gracefulShutdownTimeoutMs` before returning, which keeps
 * the listener open while in-flight requests finish. Other signals and a
 * manual `close()` flip the status without the delay.
 */
@Injectable()
export class HealthCheckService implements BeforeApplicationShutdown {
  readonly #gracefulShutdownTimeoutMs: number;
  #isShuttingDown = false;
  #shutdownDelay: Promise<void> | undefined;

  constructor(
    @Optional()
    @Inject(TERMINUS_MODULE_OPTIONS)
    options: TerminusModuleOptions = {},
  ) {
    this.#gracefulShutdownTimeoutMs = resolveGracefulShutdownTimeoutMs(options);
  }

  /**
   * Marks health checks as shutting down and, for `SIGTERM`, postpones the
   * rest of shutdown by the configured graceful shutdown timeout.
   *
   * @param signal - The process signal that began shutdown, when one did.
   */
  async beforeApplicationShutdown(signal?: string): Promise<void> {
    if (this.#shutdownDelay !== undefined) {
      await this.#shutdownDelay;
      return;
    }

    this.#isShuttingDown = true;
    this.#shutdownDelay =
      signal === "SIGTERM" && this.#gracefulShutdownTimeoutMs > 0
        ? delay(this.#gracefulShutdownTimeoutMs)
        : Promise.resolve();
    await this.#shutdownDelay;
  }
  /**
   * Runs every indicator in parallel and returns a `HealthCheckResult` when all
   * are `"up"`. Throws `HealthCheckError` (HTTP 503) if any indicator fails or
   * reports `"down"`. Once shutdown has begun, it throws the same error with
   * status `"shutting_down"` instead of probing indicators again; a check
   * already running when shutdown begins keeps its indicator details and
   * reports `"shutting_down"` unless an indicator failed.
   *
   * @param healthIndicators - Indicator callbacks to run.
   * @returns Aggregated `HealthCheckResult`.
   */
  async check(healthIndicators: readonly HealthIndicatorFunction[]): Promise<HealthCheckResult> {
    if (this.#isShuttingDown) {
      throw new HealthCheckError("Health check failed: application is shutting down", {
        status: "shutting_down",
        info: {},
        error: {},
        details: {},
      } satisfies HealthCheckResult);
    }

    const info: HealthIndicatorResult = {};
    const error: HealthIndicatorResult = {};
    const details: HealthIndicatorResult = {};
    let hasError = false;

    const settled = await Promise.all(
      healthIndicators.map(async (indicator, index) => {
        try {
          return { ok: true as const, value: await indicator() };
        } catch (err) {
          if (err instanceof HealthCheckError && isIndicatorResult(err.causes)) {
            return { ok: true as const, value: err.causes };
          }
          const fallbackKey = `indicator_${index}`;
          const message = err instanceof Error ? err.message : String(err);
          return {
            ok: false as const,
            value: { [fallbackKey]: { status: "down" as const, message } },
          };
        }
      }),
    );

    for (const entry of settled) {
      if (!entry.ok) {
        hasError = true;
      }
      for (const [key, result] of Object.entries(entry.value)) {
        details[key] = result;
        if (result.status === "up") {
          info[key] = result;
        } else {
          hasError = true;
          error[key] = result;
        }
      }
    }

    const payload: HealthCheckResult = {
      status: hasError ? "error" : this.#isShuttingDown ? "shutting_down" : "ok",
      info,
      error,
      details,
    };

    if (hasError || this.#isShuttingDown) {
      throw new HealthCheckError(
        hasError ? "Health check failed" : "Health check failed: application is shutting down",
        payload,
      );
    }

    return payload;
  }
}

function isIndicatorResult(value: unknown): value is HealthIndicatorResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entries = Object.values(value);
  return (
    entries.length > 0 &&
    entries.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "status" in entry &&
        (entry.status === "up" || entry.status === "down"),
    )
  );
}

function resolveGracefulShutdownTimeoutMs(options: TerminusModuleOptions): number {
  const timeoutMs = options?.gracefulShutdownTimeoutMs ?? 0;
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 0 ||
    timeoutMs > maximumGracefulShutdownTimeoutMs
  ) {
    throw new AponiaError(
      "INVALID_CONFIGURATION_VALUE",
      "The Terminus registration is invalid: gracefulShutdownTimeoutMs must be a finite number between 0 and 2147483647.",
      {
        configuration: "terminus",
        issues: Object.freeze([
          "gracefulShutdownTimeoutMs must be a finite number between 0 and 2147483647",
        ]),
      },
    );
  }
  return timeoutMs;
}

function delay(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, timeoutMs);
  });
}
