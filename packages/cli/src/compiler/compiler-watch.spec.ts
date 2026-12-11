import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchCompiler } from "./compiler-watch.ts";
import type { CompilerResult } from "./compiler-engine.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function createTemporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

const cleanService = `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  constructor() {
    this.count = 42;
  }
}
`;

const violatingService = `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`;

/** Waits until a predicate holds or the timeout elapses. */
async function waitFor(predicate: () => boolean, timeoutMs = 15000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) {
      return true;
    }
    await Bun.sleep(100);
  }
  return predicate();
}

test("reports the initial result, then a finding when a file turns violating", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);
  expect(results[0]?.issues).toEqual([]);

  await Bun.write(join(root, "src", "counter.service.ts"), violatingService);
  expect(await waitFor(() => results.length >= 2)).toBe(true);
  expect(results.at(-1)?.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);

  controller.abort();
  await watching;
}, 30000);

test("reports again when a violating file is fixed", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), violatingService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);
  expect(results[0]?.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);

  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);
  expect(await waitFor(() => results.length >= 2)).toBe(true);
  expect(results.at(-1)?.issues).toEqual([]);

  controller.abort();
  await watching;
}, 30000);

test("ignores a change to a file the compiler never reads", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);

  await Bun.write(join(root, "src", "counter.service.spec.ts"), violatingService);
  await Bun.sleep(600);
  expect(results).toHaveLength(1);

  controller.abort();
  await watching;
}, 30000);

test("drops a file that is deleted while watching", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);
  expect(results[0]?.filesChecked).toBe(1);

  await rm(join(root, "src", "counter.service.ts"));
  expect(await waitFor(() => results.length >= 2)).toBe(true);
  expect(results.at(-1)?.filesChecked).toBe(0);

  controller.abort();
  await watching;
}, 30000);

test("ignores a change to a file that is not TypeScript", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);

  await Bun.write(join(root, "src", "notes.json"), "{}\n");
  await Bun.sleep(600);
  expect(results).toHaveLength(1);

  controller.abort();
  await watching;
}, 30000);

test("re-schedules while a change is still debouncing", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "a.service.ts"), cleanService);
  await Bun.write(join(root, "src", "b.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 200,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);

  await Bun.write(join(root, "src", "a.service.ts"), violatingService);
  await Bun.write(join(root, "src", "b.service.ts"), violatingService);
  expect(await waitFor(() => results.length >= 2)).toBe(true);
  expect(results.at(-1)?.issues.map((issue) => issue.code)).toEqual(["APO-E102", "APO-E102"]);

  controller.abort();
  await watching;
}, 30000);

test("aborts while a change is still debouncing", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 500,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);

  await Bun.write(join(root, "src", "counter.service.ts"), violatingService);
  controller.abort();
  await watching;
  expect(results).toHaveLength(1);
}, 30000);

test("clears the pending debounce when abort arrives after the change was observed", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  const watching = watchCompiler({
    root,
    debounceMs: 5000,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(await waitFor(() => results.length >= 1)).toBe(true);

  await Bun.write(join(root, "src", "counter.service.ts"), violatingService);
  // The watcher observes the change and a debounce timer starts; aborting
  // now must clear that timer rather than letting the flush report after
  // the stop.
  await Bun.sleep(1000);
  controller.abort();
  await watching;
  expect(results).toHaveLength(1);
}, 30000);

test("resolves immediately when the signal is already aborted", async () => {
  const root = await createTemporaryDirectory("aponia-watch-");
  await mkdir(join(root, "src"), { recursive: true });
  await Bun.write(join(root, "src", "counter.service.ts"), cleanService);

  const results: CompilerResult[] = [];
  const controller = new AbortController();
  controller.abort();

  await watchCompiler({
    root,
    debounceMs: 50,
    onResult: (result) => {
      results.push(result);
    },
    signal: controller.signal,
  });

  expect(results[0]?.issues).toEqual([]);
}, 30000);
