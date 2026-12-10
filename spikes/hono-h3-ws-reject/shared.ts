/**
 * Shared spike fixtures: one guarded gateway, one origin-restricted gateway,
 * and the module that mounts both. Platform-neutral: it imports only
 * `@aponiajs/common`, so the same module boots on Hono and on H3.
 */
import {
  Injectable,
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
  type CanActivate,
  type ExecutionContext,
} from "@aponiajs/common";

/** The bearer token the guard admits. */
export const VALID_TOKEN = "valid-token";

/** The only origin the origins gateway admits. */
export const ALLOWED_ORIGIN = "https://allowed.example";

/** An origin the origins gateway refuses. */
export const DENIED_ORIGIN = "https://evil.example";

/** Admits only upgrade requests that carry the valid bearer token. */
@Injectable()
export class TokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest().request;
    return request.headers.get("authorization") === `Bearer ${VALID_TOKEN}`;
  }
}

@WebSocketGateway({ path: "/guarded", guards: [TokenGuard] })
@Injectable()
export class GuardedGateway {
  @SubscribeMessage("guarded.echo")
  echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@WebSocketGateway({ path: "/origins", origins: [ALLOWED_ORIGIN] })
@Injectable()
export class OriginsGateway {
  @SubscribeMessage("origins.echo")
  echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [GuardedGateway, OriginsGateway, TokenGuard] })
export class SpikeModule {}
