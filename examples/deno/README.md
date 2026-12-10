# example-deno

An Aponia application booted onto the Deno platform.

```bash
deno run --allow-net --allow-env src/main.ts
```

`src/main.ts` boots `AppModule` with `@aponiajs/platform-deno`, mounts every route
under `/api`, and starts a native `Deno.serve` listener on port 3004.
`test/deno.e2e-spec.ts` boots the same module, answers a request in-process,
and answers the same route through an injected `Deno.serve` handler — there is
no Deno runtime on this machine, so the listener test runs against a fake
`serve` function and a real `deno run` is still the verification that counts.

The same application runs on Bun, Node, and Deno: the module is unchanged; only
the platform package and the entrypoint differ.
