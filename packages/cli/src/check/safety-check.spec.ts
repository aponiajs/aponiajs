import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatSafetyIssue, runSafetyCheck } from "./safety-check.ts";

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

async function createProject(files: Record<string, string>): Promise<string> {
  const root = await createTemporaryDirectory("aponia-check-");
  for (const [file, source] of Object.entries(files)) {
    const path = join(root, file);
    await mkdir(join(path, ".."), { recursive: true });
    await Bun.write(path, source);
  }
  return root;
}

test("passes a clean project and counts its files", async () => {
  const root = await createProject({ "src/counter.service.ts": cleanService });

  const result = await runSafetyCheck({ path: root, strictSafety: true });

  expect(result.ok).toBe(true);
  expect(result.filesChecked).toBe(1);
  expect(result.issues).toEqual([]);
});

test("reports findings without failing unless strict safety is on", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });

  const advisory = await runSafetyCheck({ path: root });
  expect(advisory.ok).toBe(true);
  expect(advisory.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);

  const strict = await runSafetyCheck({ path: root, strictSafety: true });
  expect(strict.ok).toBe(false);
  expect(strict.issues).toHaveLength(1);
});

test("checks the directory itself when it has no src directory", async () => {
  const root = await createProject({ "counter.service.ts": violatingService });

  const result = await runSafetyCheck({ path: root });

  expect(result.filesChecked).toBe(1);
  expect(result.issues[0]?.file).toBe("counter.service.ts");
});

test("refuses a path that is not a directory", async () => {
  const error = await runSafetyCheck({ path: "/definitely/not/a/directory" }).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect((error as Error).message).toContain("is not a directory");
});

test("formats a finding as a rustc-style diagnostic", () => {
  const formatted = formatSafetyIssue({
    code: "APO-E101",
    title: 'request-scoped value stored in long-lived field "lastUser" of "UsersService"',
    file: "src/users/users.service.ts",
    line: 42,
    column: 5,
    length: 12,
    snippet: "    this.lastUser = user;",
    help: 'read the value through RequestContextService.scoped() on every use instead of storing it in "lastUser".',
  });

  expect(formatted).toBe(
    [
      'error[APO-E101]: request-scoped value stored in long-lived field "lastUser" of "UsersService"',
      "  --> src/users/users.service.ts:42:5",
      "   |",
      "42 |     this.lastUser = user;",
      "   |     ^^^^^^^^^^^^",
      "   |",
      '   = help: read the value through RequestContextService.scoped() on every use instead of storing it in "lastUser".',
    ].join("\n"),
  );
});
