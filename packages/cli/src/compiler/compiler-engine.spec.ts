import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompilerEngine, compileProject, formatCompilerIssue } from "./compiler-engine.ts";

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

const fixedService = `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  constructor() {
    this.count = 42;
  }
}
`;

async function createProject(files: Record<string, string>): Promise<string> {
  const root = await createTemporaryDirectory("aponia-engine-");
  for (const [file, source] of Object.entries(files)) {
    const path = join(root, file);
    await mkdir(join(path, ".."), { recursive: true });
    await Bun.write(path, source);
  }
  return root;
}

test("compiles a clean project with no findings", async () => {
  const root = await createProject({ "src/counter.service.ts": cleanService });

  const result = await compileProject({ root });

  expect(result.ok).toBe(true);
  expect(result.filesChecked).toBe(1);
  expect(result.issues).toEqual([]);
});

test("compiles a violating project and reports the finding", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });

  const result = await compileProject({ root });

  expect(result.ok).toBe(true);
  expect(result.filesChecked).toBe(1);
  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
  expect(result.issues[0]?.file).toBe("src/counter.service.ts");
});

test("fails a violating project under strict safety and passes it otherwise", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });

  expect((await compileProject({ root, strictSafety: true })).ok).toBe(false);
  expect((await compileProject({ root, strictSafety: false })).ok).toBe(true);
});

test("refuses a path that is not a directory", async () => {
  const compileError = await compileProject({ root: "/definitely/not/a/directory" }).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect((compileError as Error).message).toContain("is not a directory");
  const engineError = await CompilerEngine.create({ root: "/definitely/not/a/directory" }).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect((engineError as Error).message).toContain("is not a directory");
});

test("formats a finding as a rustc-style diagnostic", () => {
  const formatted = formatCompilerIssue({
    code: "APO-E102",
    title:
      'mutable shared state in long-lived class "CounterService": field "count" is written outside the constructor',
    file: "src/counter.service.ts",
    line: 8,
    column: 5,
    length: 16,
    snippet: "    this.count += 1;",
    help: 'guard "count" with RwCell or SharedStateService from @aponiajs/lifetimes, or move the state into a request-scoped provider.',
  });

  expect(formatted).toBe(
    [
      'error[APO-E102]: mutable shared state in long-lived class "CounterService": field "count" is written outside the constructor',
      "  --> src/counter.service.ts:8:5",
      "  |",
      "8 |     this.count += 1;",
      "  |     ^^^^^^^^^^^^^^^^",
      "  |",
      '  = help: guard "count" with RwCell or SharedStateService from @aponiajs/lifetimes, or move the state into a request-scoped provider.',
    ].join("\n"),
  );
});

test("the incremental engine reports the initial findings", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });

  const engine = await CompilerEngine.create({ root });

  expect(engine.result().issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
  expect(engine.result().filesChecked).toBe(1);
});

test("the incremental engine drops a finding when the file is fixed", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });
  const engine = await CompilerEngine.create({ root });
  expect(engine.result().issues).toHaveLength(1);

  const result = engine.updateFile("src/counter.service.ts", fixedService);

  expect(result.issues).toEqual([]);
  expect(result.filesChecked).toBe(1);
});

test("the incremental engine adds a finding when a clean file turns violating", async () => {
  const root = await createProject({ "src/counter.service.ts": cleanService });
  const engine = await CompilerEngine.create({ root });
  expect(engine.result().issues).toEqual([]);

  const result = engine.updateFile("src/counter.service.ts", violatingService);

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
});

test("the incremental engine re-analyzes other files when the model set moves", async () => {
  const controller = `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`;
  const model = `import { Validation } from "@aponiajs/common";

const createUserSchema = { name: "string" };

@Validation(createUserSchema)
class CreateUser {}
`;
  const root = await createProject({
    "src/users.controller.ts": controller,
    "src/create-user.model.ts": model,
  });
  const engine = await CompilerEngine.create({ root });
  expect(engine.result().issues).toEqual([]);

  // Removing the model file moves the model set, so the controller's body
  // is unvalidated again and APO-E104 returns.
  const result = engine.removeFile("src/create-user.model.ts");

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E104"]);
  expect(result.filesChecked).toBe(1);
});

test("the incremental engine re-analyzes every file through check()", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });
  const engine = await CompilerEngine.create({ root });

  const result = engine.check();

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
  expect(result.filesChecked).toBe(1);
});

test("the incremental engine re-analyzes other files when an update renames a model", async () => {
  const controller = `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`;
  const model = `import { Validation } from "@aponiajs/common";

const createUserSchema = { name: "string" };

@Validation(createUserSchema)
class CreateUser {}
`;
  const renamedModel = `import { Validation } from "@aponiajs/common";

const createUserSchema = { name: "string" };

@Validation(createUserSchema)
class CreateUserDto {}
`;
  const root = await createProject({
    "src/users.controller.ts": controller,
    "src/create-user.model.ts": model,
  });
  const engine = await CompilerEngine.create({ root });
  expect(engine.result().issues).toEqual([]);

  // Renaming the model keeps the set size but changes its member, so the
  // engine re-analyzes every file and the controller's body is unvalidated.
  const result = engine.updateFile("src/create-user.model.ts", renamedModel);

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E104"]);
  expect(result.filesChecked).toBe(2);
});

test("the incremental engine keeps other findings when a removal moves no model", async () => {
  const root = await createProject({
    "src/counter.service.ts": violatingService,
    "src/plain.ts": "export const plain = 1;\n",
  });
  const engine = await CompilerEngine.create({ root });
  expect(engine.result().issues.map((issue) => issue.code)).toEqual(["APO-E102"]);

  const result = engine.removeFile("src/plain.ts");

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
  expect(result.filesChecked).toBe(1);
});

test("the incremental engine ignores removing a file it never tracked", async () => {
  const root = await createProject({ "src/counter.service.ts": violatingService });
  const engine = await CompilerEngine.create({ root });

  const result = engine.removeFile("src/missing.ts");

  expect(result.issues.map((issue) => issue.code)).toEqual(["APO-E102"]);
  expect(result.filesChecked).toBe(1);
});
