import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  describeMachine,
  formatColdStartResult,
  formatMachine,
  measureColdStart,
  measureColdStartSpawn,
  parseColdStartArguments,
  runColdStartEntry,
} from "./cold-start.ts";
import { parseColdStartAppArguments, runColdStartApp } from "./cold-start-app.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aponia-cold-start-"));
  temporaryDirectories.push(directory);
  return directory;
}

describe("cold-start child entry", () => {
  test("parses the platform and the single-pass flag", () => {
    expect(parseColdStartAppArguments([])).toEqual({ platform: "hono", singlePass: false });
    expect(parseColdStartAppArguments(["--platform=elysia", "--single-pass"])).toEqual({
      platform: "elysia",
      singlePass: true,
    });
    expect(parseColdStartAppArguments(["--platform", "h3"])).toEqual({
      platform: "h3",
      singlePass: false,
    });
    expect(() => parseColdStartAppArguments(["--platform=node"])).toThrow(
      "Unknown cold-start platform: node.",
    );
    expect(() => parseColdStartAppArguments(["--platform"])).toThrow(
      "Missing value for --platform.",
    );
    expect(() => parseColdStartAppArguments(["--bogus"])).toThrow(
      "Unknown cold-start argument: --bogus.",
    );
  });

  test("boots the listen module, reports READY, and answers the plain route", async () => {
    const lines: string[] = [];
    const application = await runColdStartApp({
      platform: "hono",
      singlePass: true,
      report: (line) => lines.push(line),
    });
    try {
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^READY \d+$/);
      const response = await fetch(`${application.url}/bench/plain`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      await application.close();
    }
  });

  test("boots the listen module on Elysia and on H3", async () => {
    for (const platform of ["elysia", "h3"] as const) {
      const lines: string[] = [];
      const application = await runColdStartApp({
        platform,
        singlePass: false,
        report: (line) => lines.push(line),
      });
      try {
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/^READY \d+$/);
        const response = await fetch(`${application.url}/bench/plain`);
        expect(response.status).toBe(200);
      } finally {
        await application.close();
      }
    }
  });

  test("refuses an unknown platform", async () => {
    expect(
      runColdStartApp({
        platform: "node" as "hono",
        singlePass: false,
      }),
    ).rejects.toThrow("Unknown cold-start platform: node.");
  });
});

describe("cold-start harness", () => {
  test("describes the machine the run was recorded on", () => {
    const machine = describeMachine();

    expect(machine.bunVersion).toBe(Bun.version);
    expect(machine.platform).toBe(process.platform);
    expect(machine.arch).toBe(process.arch);
    expect(machine.cpu.length).toBeGreaterThan(0);
    expect(machine.cpuCount).toBeGreaterThan(0);
    expect(Object.isFrozen(machine)).toBe(true);
    expect(formatMachine(machine)).toContain(`Bun ${Bun.version}`);
  });

  test("measures one spawn from process start to READY and to the first response", async () => {
    const sample = await measureColdStartSpawn(
      join(import.meta.dir, "cold-start-app.ts"),
      "hono",
      false,
      30_000,
    );

    expect(sample.bootMs).toBeGreaterThan(0);
    expect(sample.firstResponseMs).toBeGreaterThanOrEqual(sample.bootMs);
    expect(Object.isFrozen(sample)).toBe(true);
  });

  test("fails a spawn that never reports READY", async () => {
    const directory = await temporaryDirectory();
    const entry = join(directory, "silent.ts");
    await writeFile(entry, "await new Promise(() => {});\n");

    expect(measureColdStartSpawn(entry, "hono", false, 50)).rejects.toThrow(
      "timed out after 50ms waiting for READY.",
    );
  });

  test("fails a spawn that exits before reporting READY", async () => {
    const directory = await temporaryDirectory();
    const entry = join(directory, "exits.ts");
    await writeFile(entry, "process.exit(0);\n");

    expect(measureColdStartSpawn(entry, "hono", false, 30_000)).rejects.toThrow(
      "exited before reporting READY.",
    );
  });

  test("fails a spawn that reports an invalid port", async () => {
    const directory = await temporaryDirectory();
    const entry = join(directory, "bad-port.ts");
    await writeFile(entry, "console.log('READY nope');\nawait new Promise(() => {});\n");

    expect(measureColdStartSpawn(entry, "hono", false, 30_000)).rejects.toThrow(
      "reported an invalid port: READY nope.",
    );
  });

  test("skips non-READY lines, then fails waiting for the first response", async () => {
    const directory = await temporaryDirectory();
    const entry = join(directory, "junk-then-ready.ts");
    await writeFile(
      entry,
      "console.log('WARMING UP');\nconsole.log('READY 1');\nawait new Promise(() => {});\n",
    );

    expect(measureColdStartSpawn(entry, "hono", false, 200)).rejects.toThrow(
      "timed out after 200ms waiting for the first response.",
    );
  });

  test("fails a spawn whose entry does not exist", async () => {
    expect(
      measureColdStartSpawn(join(import.meta.dir, "no-such-entry.ts"), "hono", false, 30_000),
    ).rejects.toThrow("Cold-start spawn failed on hono");
  });

  test("measures one round per mode on Hono with medians inside their ranges", async () => {
    const measurement = await measureColdStart({ platforms: ["hono"], rounds: 1 });

    expect(measurement.rounds).toBe(1);
    expect(measurement.machine.bunVersion).toBe(Bun.version);
    expect(measurement.results).toHaveLength(2);
    expect(measurement.results.map((result) => result.mode)).toEqual(["decorated", "single-pass"]);
    for (const result of measurement.results) {
      expect(result.boot.samples).toHaveLength(1);
      expect(result.boot.median).toBe(result.boot.samples[0]);
      expect(result.firstResponse.median).toBeGreaterThanOrEqual(result.boot.median);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(Object.isFrozen(measurement)).toBe(true);
  });

  test("measures Elysia in decorated mode only", async () => {
    const measurement = await measureColdStart({ platforms: ["elysia"], rounds: 1 });

    expect(measurement.results).toHaveLength(1);
    expect(measurement.results[0]?.platform).toBe("elysia");
    expect(measurement.results[0]?.mode).toBe("decorated");
  });

  test("refuses zero rounds and a sub-millisecond timeout", async () => {
    expect(measureColdStart({ rounds: 0 })).rejects.toThrow(
      "measureColdStart requires at least one round.",
    );
    expect(measureColdStart({ timeoutMs: 0 })).rejects.toThrow(
      "measureColdStart requires a timeout of at least 1ms.",
    );
  });

  test("formats one mode result as a single line with both ranges", () => {
    const line = formatColdStartResult({
      platform: "hono",
      mode: "single-pass",
      boot: { median: 120.5, min: 110.2, max: 140.8, samples: [110.2, 120.5, 140.8] },
      firstResponse: { median: 130.5, min: 120.2, max: 150.8, samples: [120.2, 130.5, 150.8] },
    });

    expect(line).toContain("hono (single-pass)");
    expect(line).toContain("boot median   120.5ms (110.2–140.8)");
    expect(line).toContain("first response median   130.5ms (120.2–150.8)");
  });
});

describe("cold-start entry", () => {
  test("parses rounds, platforms, timeout, and JSON output", () => {
    expect(parseColdStartArguments([])).toEqual({
      rounds: 5,
      platforms: ["elysia", "hono", "h3"],
      timeoutMs: 30_000,
      json: false,
    });
    expect(
      parseColdStartArguments(["--rounds=2", "--platforms=hono", "--timeout-ms=5000", "--json"]),
    ).toEqual({ rounds: 2, platforms: ["hono"], timeoutMs: 5000, json: true });
    expect(parseColdStartArguments(["--rounds", "2", "--platforms", "h3"])).toEqual({
      rounds: 2,
      platforms: ["h3"],
      timeoutMs: 30_000,
      json: false,
    });
    expect(() => parseColdStartArguments(["--rounds"])).toThrow("Missing value for --rounds.");
    expect(() => parseColdStartArguments(["--rounds=0"])).toThrow(
      "Invalid --rounds value: --rounds=0.",
    );
    expect(() => parseColdStartArguments(["--platforms=node"])).toThrow(
      "Unknown cold-start platform: node.",
    );
    expect(() => parseColdStartArguments(["--timeout-ms=0"])).toThrow(
      "Invalid --timeout-ms value: --timeout-ms=0.",
    );
    expect(() => parseColdStartArguments(["--bogus"])).toThrow(
      "Unknown cold-start argument: --bogus.",
    );
  });

  test("runs one Hono round and returns zero", async () => {
    const exitCode = await runColdStartEntry(["--rounds=1", "--platforms=hono", "--json"]);

    expect(exitCode).toBe(0);
  });

  test("prints the table without --json and returns zero", async () => {
    const exitCode = await runColdStartEntry(["--rounds=1", "--platforms=hono"]);

    expect(exitCode).toBe(0);
  });
});
