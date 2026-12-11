import {
  Inject,
  Injectable,
  Reflector,
  type CanActivate,
  type ExecutionContext,
  type RouteContext,
} from "@aponiajs/common";
import { httpErrors } from "@aponiajs/common";
import { RATE_LIMIT_OPTIONS } from "../module/rate-limit-module.constants.ts";
import type {
  RateLimitDecision,
  RateLimitOverride,
  ResolvedRateLimitOptions,
} from "../module/rate-limit.interface.ts";
import { RateLimitService } from "../service/rate-limit.service.ts";
import { rateLimitMetadataKey } from "./rate-limit.decorator.ts";

/**
 * Refuses a request whose bucket has exceeded its limit.
 *
 * The guard reads `@RateLimit()` from the handler first and the controller
 * second. It sets `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset`
 * on every answer it allows, and throws a `429` Problem Details answer when the
 * bucket is exhausted.
 *
 * The default bucket key is the route identity plus the request's subject:
 * the authenticated user's id when a guard before this one wrote a user onto
 * the request (as `AuthGuard` does), else the peer address the server observed
 * — never a client-supplied header. One user exhausting a route's limit leaves
 * every other user of that route unaffected, and one address cannot spend
 * another address's budget. When neither a user nor a peer address is known
 * (an in-process request with no server behind it), the key is the route
 * identity alone.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  readonly #service: RateLimitService;
  readonly #reflector: Reflector;
  readonly #options: ResolvedRateLimitOptions;

  constructor(
    @Inject(RateLimitService) service: RateLimitService,
    @Inject(Reflector) reflector: Reflector,
    @Inject(RATE_LIMIT_OPTIONS) options: ResolvedRateLimitOptions,
  ) {
    this.#service = service;
    this.#reflector = reflector;
    this.#options = options;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const override =
      this.#reflector.getAllAndOverride<RateLimitOverride>(rateLimitMetadataKey, [
        context.getHandler(),
        context.getClass(),
      ]) ?? {};
    const key = this.#keyFor(context, override);
    const decision = await this.#service.check(key, override);
    this.#setHeaders(context, decision);

    if (!decision.allowed) {
      throw httpErrors.tooManyRequests("Rate limit exceeded.");
    }
    return true;
  }

  #keyFor(context: ExecutionContext, override: RateLimitOverride): string {
    if (override.key !== undefined) {
      return override.key(context);
    }
    if (this.#options.key !== undefined) {
      return this.#options.key(context);
    }
    const route = context.getRoute();
    const identity = `${context.getClass().name}.${context.getHandler().name}:${route.method} ${route.path}`;
    const request = context.switchToHttp().getRequest();
    // An authenticated user spends their own budget: one user exhausting a
    // route's limit must not refuse every other user of that route.
    const subject = readAuthenticatedSubject(request);
    if (subject !== undefined) {
      return `${identity}:user:${subject}`;
    }
    // Otherwise the peer address the server observed — never a
    // client-supplied header, which any client can forge.
    const address = readPeerAddress(request);
    if (address !== undefined) {
      return `${identity}:ip:${address}`;
    }
    return identity;
  }

  #setHeaders(context: ExecutionContext, decision: RateLimitDecision): void {
    const request = context.switchToHttp().getRequest();
    request.set.headers["ratelimit-limit"] = String(decision.limit);
    request.set.headers["ratelimit-remaining"] = String(decision.remaining);
    request.set.headers["ratelimit-reset"] = String(Math.ceil(decision.resetAt / 1_000));
    if (!decision.allowed) {
      // The refusal is the one answer a client acts on, so it also states how
      // long to wait: at least one second, and rounded up so a client does not
      // retry into the same window.
      const retryAfter = Math.max(1, Math.ceil((decision.resetAt - Date.now()) / 1_000));
      request.set.headers["retry-after"] = String(retryAfter);
    }
  }
}

/**
 * The authenticated subject for the request, when a guard before this one
 * wrote a user onto the request context (as `AuthGuard` does): the JWT
 * subject first, else the user id. A server-verified identity, never a
 * client-supplied value.
 */
function readAuthenticatedSubject(request: RouteContext): string | undefined {
  const user = (request as unknown as { readonly user?: unknown }).user;
  if (user === undefined || user === null || typeof user !== "object") {
    return undefined;
  }
  const subject =
    (user as { readonly sub?: unknown; readonly id?: unknown }).sub ??
    (user as { readonly id?: unknown }).id;
  if (typeof subject === "string" && subject.length > 0) {
    return subject;
  }
  if (typeof subject === "number" && Number.isFinite(subject)) {
    return String(subject);
  }
  return undefined;
}

/**
 * The peer address the server observed for the request.
 *
 * The shared kernel states it as `ip`; Elysia's context states it through
 * `server.requestIP(request)`. The two shapes differ — the kernel's handle
 * takes no argument, Elysia's takes the request — so the request is passed
 * and a handle that takes none ignores it. A server that throws without its
 * argument answers nothing rather than failing the guard. Client-supplied
 * headers (`X-Forwarded-For`, `X-Real-IP`) are never read: any client can
 * forge them, and a forged address would spend another client's budget.
 */
function readPeerAddress(request: RouteContext): string | undefined {
  const candidate = request as unknown as {
    readonly ip?: unknown;
    readonly server?: {
      readonly requestIP?: (request?: Request) => { readonly address?: string } | null | undefined;
    };
  };
  if (typeof candidate.ip === "string" && candidate.ip.length > 0) {
    return candidate.ip;
  }
  const requestIP = candidate.server?.requestIP;
  if (typeof requestIP !== "function") {
    return undefined;
  }
  try {
    const peer = requestIP(request.request);
    const address = peer?.address;
    return typeof address === "string" && address.length > 0 ? address : undefined;
  } catch {
    return undefined;
  }
}
