# Authentication and Authorization

Protect a route with bearer JWT authentication and check which actions the
caller can take. `@aponiajs/auth` verifies JSON Web Tokens (JWTs), makes the
verified user available during the request, and provides role and permission
guards. The application owns its sign-in flow and decides which claims to issue.

## Use it

Install the package in an existing AponiaJS application.

```bash
bun add @aponiajs/auth
```

Import `AuthModule.forRoot` with a signing secret of at least 32 characters.
Set `globalGuard: false` to apply `AuthGuard` only where you declare it, as in
this controller. The default registration applies `AuthGuard` globally.

```ts
import {
  AuthGuard,
  AuthModule,
  AuthService,
  JwtService,
  Permissions,
  PermissionsGuard,
  Public,
  Roles,
  RolesGuard,
} from "@aponiajs/auth";
import { Controller, Get, Module, UseGuards } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";

@Controller("users")
@UseGuards(AuthGuard, RolesGuard, PermissionsGuard)
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get("health")
  health() {
    return "ok";
  }

  @Roles("admin")
  @Permissions("users:read")
  @Get()
  list() {
    return { userId: this.auth.current()?.id };
  }
}

const secret = Bun.env.JWT_SECRET;
if (!secret) throw new Error("Set JWT_SECRET before starting the application.");

@Module({
  imports: [AuthModule.forRoot({ jwt: { secret }, globalGuard: false })],
  controllers: [UsersController],
})
class AppModule {}

const application = await AponiaFactory.create(AppModule, { logger: false });
const token = await application.get(JwtService).sign({
  sub: "ada",
  roles: ["admin"],
  permissions: ["users:read"],
});
const response = await application.handle(
  new Request("http://localhost/users", { headers: { authorization: `Bearer ${token}` } }),
);
console.log(response.status, await response.json());
await application.close();
```

Set `JWT_SECRET` and run the file with `bun run src/main.ts`. The sample first
signs a token locally to exercise the guards. The request returns `200` and
`{ "userId": "ada" }` because `AuthGuard` puts the verified user in the request
context. The same request without a token returns `401`. A token without the
required role or permission returns `403`. Both failures use Problem Details.
`GET /users/health` returns `200` without credentials because of `@Public()`.

`@Roles()` requires at least one named role. `@Permissions()` requires every
named permission. `JwtService` checks the signature and any configured issuer,
audience, and algorithm restrictions. Invalid, expired, and revoked tokens
also return `401`. Use `PasswordService` to hash and verify passwords through
`Bun.password` in the application's sign-in flow.

A route that declares `@Roles()` or `@Permissions()` without a guard that reads
that metadata fails the boot with `INVALID_CONFIGURATION`: the metadata would
otherwise silently do nothing and the route would answer unprotected. `AuthGuard`
alone does not cover either key — a route declaring roles needs `RolesGuard`
(or a custom guard stating `authorizationMetadata: ["roles"]`), and a route
declaring permissions needs `PermissionsGuard` (or a custom guard stating
`authorizationMetadata: ["permissions"]`). A `@Public()` route is exempt.

## OpenID Connect

If an identity provider issues access tokens, configure OpenID Connect (OIDC)
with the trusted issuer and audience. Each registration takes exactly one of
`jwt` and `oidc`.

```ts
AuthModule.forRoot({
  oidc: {
    issuer: "https://login.example.com",
    audience: "my-api",
    algorithms: ["RS256", "ES256"],
  },
});
```

`OidcService` reads `<issuer>/.well-known/openid-configuration` and verifies
access tokens against the provider's published key set. It caches discovery
and the key set until `clear()`. A redirect, a non-JSON response, an issuer
mismatch, or a missing `jwks_uri` raises `OIDC_DISCOVERY_FAILED` in the service.
The guard maps verification failures to `401`.

## Token transport

`AuthGuard` reads `Authorization: Bearer <token>` by default. Set
`token.cookieName` when the application stores its access token in an
`HttpOnly` cookie.

```ts
AuthModule.forRoot({
  jwt: { secret: process.env.JWT_SECRET! },
  token: { cookieName: "aponia.at" },
});
```

A header with the configured scheme and a token takes precedence over the
cookie. Set `token.scheme` to select another header scheme, such as `Token`.
Browsers send cookies automatically. Apply cross-site request forgery (CSRF)
protection to unsafe requests even when the cookie sets `SameSite`.
[Security package README](../../packages/security/README.md)

Import the verified `AuthGuard` from `@aponiajs/auth`. The base `AuthGuard`
re-exported by `@aponiajs/platform-elysia` rejects tokens until a subclass
implements `validateToken`.

## Key rotation

Keep old keys in the verification list while issuing new tokens with the active
key. Use the JWT key ID (`kid`) to select a key.

```ts
AuthModule.forRoot({
  jwt: {
    secret: process.env.JWT_SECRET!,
    keys: [
      { kid: "2026-01", secret: process.env.JWT_SECRET_OLD! },
      { kid: "2026-06", secret: process.env.JWT_SECRET! },
    ],
    activeKid: "2026-06",
  },
});
```

`sign()` uses the active key and sets its `kid`. `verify()` uses that ID to
look up the signing key. An unrecognized ID yields `401` through the guard.
Keep the required `secret` for tokens issued without a `kid`. Verification tries
that secret first, followed by the rotation keys. To retire tokens signed by an
old key, remove its entry and update the default secret if it also uses that key.

## Refresh tokens

Use a refresh token when a client needs to obtain a new access token after login.
`RefreshTokenService` issues an opaque token and stores its SHA-256 digest.
`rotate(token)` consumes the token and issues a new one in the same family.

```ts
AuthModule.forRoot({
  jwt: { secret: process.env.JWT_SECRET! },
  refresh: { ttlMs: 30 * 24 * 60 * 60 * 1_000, maxTokens: 10_000 },
  revocation: { maxEntries: 10_000 },
});
```

Reusing a consumed token raises `INVALID_REFRESH_TOKEN` and revokes the family
when the store has a record of the prior use. `revoke(token)` removes one
refresh token. `revokeFamily(familyId)` removes the tokens descended from one
login. The memory and Redis stores implement atomic `consume(idHash)`. With a
custom store that uses the `find` and `delete` fallback, one concurrent rotation
wins. Reuse detection ends when that store deletes the record.

Access-token revocation uses the `jti` claim. Pass the expiry in epoch
milliseconds to `RevocationService.revoke(jti, expiresAt)`. If you use the
JWT's `exp` claim, multiply it by `1_000`. The guard checks revocation before
publishing the verified user to the request context. `JwtService.sign()`
assigns a `jti` when the caller supplies no non-empty ID and preserves a
supplied ID. The guard checks only tokens with a `jti`. Require the claim in
your verifier if every externally issued token must be revocable.

The default stores are process-local. The refresh store's `maxTokens` cap
includes consumed-token records used for reuse detection. After eviction, an
old token is rejected as unknown and its family is left intact. The memory
revocation store removes expired entries and evicts the oldest entry at
`maxEntries`, even if that entry has yet to expire. These caps apply only to
the default stores.

For multiple application instances, pass shared `RefreshTokenStore` and
`RevocationStore` implementations, such as `RedisRefreshTokenStore` and
`RedisRevocationStore` from `@aponiajs/redis`.

```ts
AuthModule.forRoot({
  jwt: { secret: process.env.JWT_SECRET! },
  refresh: { store: sharedRefreshStore },
  revocation: { store: sharedRevocationStore },
});
```

An incomplete store fails registration with `INVALID_AUTH_OPTIONS`.
[Redis API](../reference/api.md#aponiajsredis)

## Verification

```bash
bun test packages/auth
```

[Package README](../../packages/auth/README.md) ·
[Enhancers](../learn/08-enhancers.md) · [Request context](../build/request-context.md)
