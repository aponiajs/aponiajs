import { describe, expect, test } from "bun:test";
import { AponiaError } from "../exceptions/aponia-error.ts";
import { defineModule } from "../modules/module.ts";
import type { ModuleDefinition } from "../interfaces/module.interface.ts";
import type { PluginMetadata } from "./plugin.interface.ts";
import {
  assertPluginManifests,
  resolveFrameworkPeerVersion,
  validatePluginManifest,
} from "./plugin-manifest.ts";
import { frameworkVersion } from "../version.ts";

/** Resolves peer versions from a literal map, as a test double for the boot. */
function versions(map: Readonly<Record<string, string>>): (peer: string) => string | undefined {
  return (peer) => map[peer];
}

function manifest(
  name: string,
  peerDependencies: Readonly<Record<string, string>>,
): PluginMetadata {
  return { name, version: "1.0.0", peerDependencies };
}

describe("validatePluginManifest", () => {
  test("passes a manifest with no peerDependencies", () => {
    expect(validatePluginManifest({ name: "plain", version: "1.0.0" }, versions({}))).toEqual([]);
  });

  test("passes an empty peerDependencies record", () => {
    expect(validatePluginManifest(manifest("plain", {}), versions({}))).toEqual([]);
  });

  test.each([
    ["^1.0.0", "1.0.3"],
    ["~1.0.0", "1.0.3"],
    [">=1.0.0", "1.0.3"],
    [">1.0.0", "1.0.3"],
    ["<=1.0.3", "1.0.3"],
    ["<2.0.0", "1.0.3"],
    ["=1.0.3", "1.0.3"],
    ["1.0.3", "1.0.3"],
    ["*", "1.0.3"],
    // The `semver` package reads x-ranges too, so `>=x` means any version
    // rather than a malformed range.
    [">=x", "1.0.3"],
    [">=1.0.0 <2.0.0", "1.0.3"],
    ["^1", "1.0.3"],
    ["~1.0", "1.0.3"],
    ["^2.0.0-alpha.0", "2.0.0-alpha.0"],
    ["^2.0.0-alpha.0", "2.0.0-alpha.1"],
    ["^2.0.0-alpha.0", "2.0.0"],
  ])("passes range %s against installed version %s", (range, version) => {
    expect(
      validatePluginManifest(
        manifest("satisfied", { "@aponiajs/core": range }),
        versions({ "@aponiajs/core": version }),
      ),
    ).toEqual([]);
  });

  test.each([
    ["^2.0.0", "1.0.3"],
    ["~1.1.0", "1.0.3"],
    ["<1.0.3", "1.0.3"],
    [">2.0.0", "1.0.3"],
    ["1.0.4", "1.0.3"],
    [">=1.0.0 <1.0.3", "1.0.3"],
    ["^2.0.0", "2.0.0-alpha.0"],
  ])("reports range %s as unsatisfied against installed version %s", (range, version) => {
    const [issue] = validatePluginManifest(
      manifest("unsatisfied", { "@aponiajs/core": range }),
      versions({ "@aponiajs/core": version }),
    );

    expect(issue?.reason).toBe("unsatisfied-range");
    expect(issue?.plugin).toBe("unsatisfied");
    expect(issue?.peer).toBe("@aponiajs/core");
    expect(issue?.requiredRange).toBe(range);
    expect(issue?.actualVersion).toBe(version);
    // The message names the plugin, the peer, the required range, and the
    // actual version, so the boot failure states the whole mismatch.
    expect(issue?.message).toContain('"unsatisfied"');
    expect(issue?.message).toContain('"@aponiajs/core"');
    expect(issue?.message).toContain(range);
    expect(issue?.message).toContain(version);
    expect(Object.isFrozen(issue)).toBe(true);
  });

  test("a prerelease does not satisfy a range that names no prerelease", () => {
    const [issue] = validatePluginManifest(
      manifest("prerelease", { "@aponiajs/core": "^2.0.0" }),
      versions({ "@aponiajs/core": "2.0.0-alpha.0" }),
    );

    expect(issue?.reason).toBe("unsatisfied-range");
    expect(issue?.actualVersion).toBe("2.0.0-alpha.0");
  });

  test("reports a missing peer when no version resolves", () => {
    const [issue] = validatePluginManifest(
      manifest("needs-core", { "@aponiajs/core": "^1.0.0" }),
      versions({}),
    );

    expect(issue?.reason).toBe("missing-peer");
    expect(issue?.plugin).toBe("needs-core");
    expect(issue?.peer).toBe("@aponiajs/core");
    expect(issue?.requiredRange).toBe("^1.0.0");
    expect(issue?.actualVersion).toBeUndefined();
    expect(issue?.message).toContain('"needs-core"');
    expect(issue?.message).toContain('"@aponiajs/core"');
    expect(issue?.message).toContain("^1.0.0");
  });

  test.each(["banana", "", "  ", "=>1.0.0", "^^1.0.0", "1.0.0 ||| 2.0.0"])(
    "reports range %s as malformed",
    (range) => {
      const [issue] = validatePluginManifest(
        manifest("malformed", { "@aponiajs/core": range }),
        versions({ "@aponiajs/core": "1.0.3" }),
      );

      expect(issue?.reason).toBe("malformed-range");
      expect(issue?.requiredRange).toBe(range);
      expect(issue?.actualVersion).toBeUndefined();
    },
  );

  test("reports a non-string peer value as malformed", () => {
    const [issue] = validatePluginManifest(
      manifest("non-string", {
        "@aponiajs/core": undefined,
      } as unknown as Record<string, string>),
      versions({ "@aponiajs/core": "1.0.3" }),
    );

    expect(issue?.reason).toBe("malformed-range");
    expect(issue?.peer).toBe("@aponiajs/core");
    expect(issue?.actualVersion).toBeUndefined();
  });

  test("reports an installed version that is not valid SemVer", () => {
    const [issue] = validatePluginManifest(
      manifest("bad-version", { "@aponiajs/core": "^1.0.0" }),
      versions({ "@aponiajs/core": "not-a-version" }),
    );

    expect(issue?.reason).toBe("malformed-version");
    expect(issue?.actualVersion).toBe("not-a-version");
    expect(issue?.message).toContain("not-a-version");
  });

  test("reports every peer, in peer-name order", () => {
    const issues = validatePluginManifest(
      manifest("multi", {
        "@aponiajs/core": "^2.0.0",
        "@aponiajs/cache": "^2.0.0",
      }),
      versions({ "@aponiajs/core": "1.0.3", "@aponiajs/cache": "1.0.3" }),
    );

    expect(issues.map((issue) => issue.peer)).toEqual(["@aponiajs/cache", "@aponiajs/core"]);
    expect(issues.map((issue) => issue.reason)).toEqual(["unsatisfied-range", "unsatisfied-range"]);
  });
});

describe("resolveFrameworkPeerVersion", () => {
  test("resolves a framework peer to the running framework version", () => {
    // A prerelease (2.0.0-alpha.0) is a valid framework version, not a
    // malformed one: the pattern accepts the optional prerelease/build suffix.
    expect(frameworkVersion).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    expect(resolveFrameworkPeerVersion("@aponiajs/core")).toBe(frameworkVersion);
    expect(resolveFrameworkPeerVersion("@aponiajs/cache")).toBe(frameworkVersion);
  });

  test("cannot resolve a peer outside the framework", () => {
    expect(resolveFrameworkPeerVersion("elysia")).toBeUndefined();
    expect(resolveFrameworkPeerVersion("@aponiajs")).toBeUndefined();
  });
});

describe("assertPluginManifests", () => {
  test("passes a graph with no manifests", () => {
    const plain = defineModule({ id: "PlainModule" }) as ModuleDefinition;
    expect(() => assertPluginManifests([plain])).not.toThrow();
  });

  test("passes a graph whose manifests are satisfied by the framework version", () => {
    // The peer range tracks the running framework version: a hardcoded
    // ^1.0.0 stops being satisfied once the framework leaves the 1.x line,
    // and a prerelease only satisfies a range carrying a prerelease on the
    // same major.minor.patch (semver rule), so the caret is built from the
    // running version itself.
    const satisfied = defineModule({
      id: "SatisfiedPlugin",
      pluginMetadata: {
        name: "satisfied",
        version: "1.0.0",
        peerDependencies: { "@aponiajs/core": `^${frameworkVersion}` },
      },
    }) as ModuleDefinition;

    expect(() => assertPluginManifests([satisfied])).not.toThrow();
  });

  test("throws INVALID_CONFIGURATION naming every unsatisfied manifest", () => {
    const first = defineModule({
      id: "FirstPlugin",
      pluginMetadata: {
        name: "first",
        version: "1.0.0",
        peerDependencies: { "@aponiajs/core": "^2.0.0" },
      },
    }) as ModuleDefinition;
    const second = defineModule({
      id: "SecondPlugin",
      pluginMetadata: {
        name: "second",
        version: "1.0.0",
        peerDependencies: { "@aponiajs/cache": "^2.0.0" },
      },
    }) as ModuleDefinition;

    let caught: unknown;
    try {
      assertPluginManifests([first, second]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AponiaError);
    const failure = caught as AponiaError;
    expect(failure.code).toBe("INVALID_CONFIGURATION");
    // All issues are reported in one failure rather than one boot per issue.
    const issues = failure.details.issues as readonly { readonly plugin: string }[];
    expect(issues.map((issue) => issue.plugin)).toEqual(["first", "second"]);
    expect(failure.message).toContain('"first"');
    expect(failure.message).toContain('"second"');
  });

  test("accepts a custom resolver", () => {
    const custom = defineModule({
      id: "CustomPlugin",
      pluginMetadata: {
        name: "custom",
        version: "1.0.0",
        peerDependencies: { "some-peer": "^1.0.0" },
      },
    }) as ModuleDefinition;

    expect(() => assertPluginManifests([custom], versions({ "some-peer": "1.2.3" }))).not.toThrow();
    expect(() => assertPluginManifests([custom], versions({}))).toThrow(AponiaError);
  });
});
