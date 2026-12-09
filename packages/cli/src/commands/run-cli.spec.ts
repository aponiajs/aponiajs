import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../index.ts";
import { helpText } from "./help-text.ts";
import { aponiaVersion } from "../version.ts";

// The check and build paths run the compiler engine over the project, which
// parses every source with ts-morph and takes several seconds even on a
// one-file fixture.
setDefaultTimeout(30_000);

const initialWorkingDirectory = process.cwd();
const temporaryDirectories: string[] = [];

afterEach(async () => {
  process.chdir(initialWorkingDirectory);
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

test.serial("prints help and version output with successful exit codes", async () => {
  const output: string[] = [];
  const log = spyOn(console, "log").mockImplementation((message) => {
    output.push(String(message));
  });

  try {
    expect(await runCli([])).toBe(0);
    expect(await runCli(["--version"])).toBe(0);
    expect(output).toEqual([helpText, aponiaVersion]);
  } finally {
    log.mockRestore();
  }
});

test.serial("prints parser and generator failures without throwing", async () => {
  const temporaryDirectory = await createTemporaryDirectory("aponia-run-cli-error-");
  process.chdir(temporaryDirectory);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["unknown"])).toBe(1);
    expect(await runCli(["generate", "service", "users"])).toBe(1);
    expect(errors).toEqual([
      'error[APO-E300]: Unknown command "unknown".\n  = help: Fix the reported problem and run the command again.',
      'error[APO-E301]: Could not find "aponia-cli.json" (or a legacy "aponia.json").\n  = help: Run the command from an Aponia project root, or pass --config <path> to name the configuration file.',
    ]);
  } finally {
    error.mockRestore();
  }
});

test.serial("reports a new project dry-run without writing files", async () => {
  const temporaryDirectory = await createTemporaryDirectory("aponia-run-cli-dry-");
  process.chdir(temporaryDirectory);
  const output: string[] = [];
  const log = spyOn(console, "log").mockImplementation((message) => {
    output.push(String(message));
  });

  try {
    expect(await runCli(["new", "dry-api", "--dry-run"])).toBe(0);
    expect(output[0]).toBe(`CREATE ${join(temporaryDirectory, "dry-api")}`);
    expect(output).toContain("  src/main.ts");
    expect(await Bun.file(join(temporaryDirectory, "dry-api")).exists()).toBe(false);
  } finally {
    log.mockRestore();
  }
});

test.serial("creates a project and prints native next steps", async () => {
  const temporaryDirectory = await createTemporaryDirectory("aponia-run-cli-new-");
  process.chdir(temporaryDirectory);
  const output: string[] = [];
  const log = spyOn(console, "log").mockImplementation((message) => {
    output.push(String(message));
  });

  try {
    expect(
      await runCli(["new", "sample-api", "--skip-install", "--skip-skills", "--skip-git"]),
    ).toBe(0);
    expect(output).toEqual(["Created sample-api", "Next: cd sample-api && bun run dev"]);
    expect(await Bun.file(join(temporaryDirectory, "sample-api/src/main.ts")).exists()).toBe(true);
  } finally {
    log.mockRestore();
  }
});

test.serial("prints schematic CREATE and UPDATE changes", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-generate-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(
    join(projectRoot, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src" }, undefined, 2)}\n`,
  );
  await Bun.write(
    join(projectRoot, "src/app.module.ts"),
    'import { Module } from "@aponiajs/common";\n\n@Module({})\nexport class AppModule {}\n',
  );
  const output: string[] = [];
  const log = spyOn(console, "log").mockImplementation((message) => {
    output.push(String(message));
  });

  try {
    expect(await runCli(["generate", "service", "reports", "--dry-run"])).toBe(0);
    expect(output).toEqual(
      expect.arrayContaining([
        "CREATE src/reports/reports.service.ts",
        "CREATE src/reports/reports.service.spec.ts",
        "UPDATE src/app.module.ts",
      ]),
    );
    expect(await Bun.file(join(projectRoot, "src/reports/reports.service.ts")).exists()).toBe(
      false,
    );
  } finally {
    log.mockRestore();
  }
});

async function createTemporaryDirectory(prefix: string): Promise<string> {
  // `mkdtemp` reports the /var/folders spelling of the temporary directory,
  // while `process.cwd()` reports the canonical /private/var/folders spelling
  // after `chdir` on macOS. Resolving the path once keeps both spellings equal
  // so assertions can compare the directory the CLI reports.
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return directory;
}

test.serial("reports a clean project through aponia check", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-check-clean-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(
    join(projectRoot, "src", "counter.service.ts"),
    `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  constructor() {
    this.count = 42;
  }
}
`,
  );
  const output: string[] = [];
  const log = spyOn(console, "log").mockImplementation((message) => {
    output.push(String(message));
  });

  try {
    expect(await runCli(["check"])).toBe(0);
    expect(output).toEqual(["aponia check: 1 files, no safety issues."]);
  } finally {
    log.mockRestore();
  }
});

test.serial("reports findings through aponia check without failing by default", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-check-advisory-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(join(projectRoot, "src", "counter.service.ts"), violatingService);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["check"])).toBe(0);
    expect(errors.join("\n")).toContain("error[APO-E102]");
    expect(errors.join("\n")).toContain("src/counter.service.ts");
    expect(errors.at(-1)).toBe("aponia check: 1 safety issue in 1 files.");
  } finally {
    error.mockRestore();
  }
});

test.serial("fails aponia check --strict-safety on a finding", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-check-strict-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(join(projectRoot, "src", "counter.service.ts"), violatingService);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["check", "--strict-safety"])).toBe(1);
    expect(errors.join("\n")).toContain("error[APO-E102]");
    expect(errors.join("\n")).toContain("= help:");
  } finally {
    error.mockRestore();
  }
});

test.serial("refuses aponia build when the safety gate reports a finding", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-build-gate-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src", "users"), { recursive: true });
  await Bun.write(join(projectRoot, "aponia.json"), `${JSON.stringify({ sourceRoot: "src" })}\n`);
  await Bun.write(
    join(projectRoot, "src", "users", "users.controller.ts"),
    `import { Controller, Get, Param } from "@aponiajs/common";

@Controller("users")
export class UsersController {
  @Get(":id")
  read(@Param("id") id: string): string {
    return id;
  }
}
`,
  );
  await Bun.write(
    join(projectRoot, "src", "users", "users.module.ts"),
    `import { Module } from "@aponiajs/common";
import { UsersController } from "./users.controller.ts";
import { UsersService } from "./users.service.ts";

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
`,
  );
  await Bun.write(join(projectRoot, "src", "users", "users.service.ts"), violatingService);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["build"])).toBe(1);
    expect(errors.join("\n")).toContain("The build is refused");
    expect(errors.join("\n")).toContain("APO-E102");
    expect(await Bun.file(join(projectRoot, "src", "invokers.generated.ts")).exists()).toBe(false);
  } finally {
    error.mockRestore();
  }
});

test.serial("builds through an existing --config file", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-build-config-ok-");
  process.chdir(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(
    join(projectRoot, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src" })}\n`,
  );
  await Bun.write(join(projectRoot, "custom.json"), `${JSON.stringify({ sourceRoot: "src" })}\n`);
  await Bun.write(
    join(projectRoot, "src", "app.controller.ts"),
    `import { Controller, Get } from "@aponiajs/common";\n\n@Controller("app")\nexport class AppController {\n  @Get()\n  read(): string {\n    return "ok";\n  }\n}\n`,
  );
  await Bun.write(
    join(projectRoot, "src", "app.module.ts"),
    `import { Module } from "@aponiajs/common";\nimport { AppController } from "./app.controller.ts";\n\n@Module({ controllers: [AppController] })\nexport class AppModule {}\n`,
  );
  const log = spyOn(console, "log").mockImplementation(() => {});

  try {
    expect(await runCli(["build", "--config", "custom.json"])).toBe(0);
  } finally {
    log.mockRestore();
  }
});

test.serial("starts through an existing --config file", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-start-config-ok-");
  process.chdir(projectRoot);
  await Bun.write(join(projectRoot, "custom.json"), `${JSON.stringify({ sourceRoot: "src" })}\n`);
  const spawn = spyOn(Bun, "spawn").mockReturnValue({
    exited: Promise.resolve(0),
  } as ReturnType<typeof Bun.spawn>);

  try {
    expect(await runCli(["start", "--config", "custom.json"])).toBe(0);
    expect(spawn).toHaveBeenCalledTimes(1);
  } finally {
    spawn.mockRestore();
  }
});

test.serial("refuses aponia build --all when no projects are configured", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-build-all-");
  process.chdir(projectRoot);
  await Bun.write(
    join(projectRoot, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src", projects: {} })}\n`,
  );
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["build", "--all"])).toBe(1);
    expect(errors.join("\n")).toContain(
      'error[APO-E301]: No projects are configured; "--all" has nothing to build.',
    );
  } finally {
    error.mockRestore();
  }
});

test.serial("refuses aponia build --project for an unknown project", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-build-project-");
  process.chdir(projectRoot);
  await Bun.write(
    join(projectRoot, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src", projects: {} })}\n`,
  );
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["build", "--project", "nope"])).toBe(1);
    expect(errors.join("\n")).toContain(
      'error[APO-E301]: Unknown project "nope" in aponia-cli.json.',
    );
  } finally {
    error.mockRestore();
  }
});

test.serial("refuses aponia build --config for a missing configuration file", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-build-config-");
  process.chdir(projectRoot);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["build", "--config", "missing.json"])).toBe(1);
    expect(errors.join("\n")).toContain(
      'error[APO-E301]: Could not find configuration "missing.json".',
    );
  } finally {
    error.mockRestore();
  }
});

test.serial("refuses aponia start --config for a missing configuration file", async () => {
  const projectRoot = await createTemporaryDirectory("aponia-run-cli-start-config-");
  process.chdir(projectRoot);
  const errors: string[] = [];
  const error = spyOn(console, "error").mockImplementation((message) => {
    errors.push(String(message));
  });

  try {
    expect(await runCli(["start", "--config", "missing.json"])).toBe(1);
    expect(errors.join("\n")).toContain(
      'error[APO-E301]: Could not find configuration "missing.json".',
    );
  } finally {
    error.mockRestore();
  }
});

const violatingService = `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`;
