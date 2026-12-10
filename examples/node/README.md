# example-node

An Aponia application booted onto the Node platform.

```bash
bun run example:node
```

`src/main.ts` boots `AppModule` with `@aponiajs/platform-node`, mounts every route
under `/api`, and starts a native Node `http` server on port 3003.
`test/node.e2e-spec.ts` boots the same module, answers a request in-process,
and answers the same route over a real listener.

The same application runs on Bun and on Node: build it for Node and run the
output with either runtime.

```bash
bun run --cwd examples/node build
node examples/node/dist/main.js
bun examples/node/dist/main.js
```
