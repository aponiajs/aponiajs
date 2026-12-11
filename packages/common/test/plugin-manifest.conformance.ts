import {
  assertPluginManifests,
  defineModule,
  frameworkVersion,
  resolveFrameworkPeerVersion,
  validatePluginManifest,
  type ModuleDefinition,
  type PluginManifestIssueReason,
  type PluginMetadata,
} from "../src/index.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

type Equals<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;
type Expect<TAssertion extends true> = TAssertion;

/**
 * The manifest's peer map is a readonly record of range strings: a plugin
 * declares the peers it needs and nothing else.
 */
type PeerDependenciesAssertions = [
  Expect<Equals<PluginMetadata["peerDependencies"], Readonly<Record<string, string>> | undefined>>,
  Expect<
    Equals<
      PluginManifestIssueReason,
      "missing-peer" | "unsatisfied-range" | "malformed-range" | "malformed-version"
    >
  >,
];

test("the Vite+ lane pins the manifest's peer map type", () => {
  // The tuple is the assertion: a false `Expect` makes it unassignable, so
  // the type contract is checked by compiling this file.
  const assertions: PeerDependenciesAssertions = [true, true];
  expect(assertions).toEqual([true, true]);
});

test("the Vite+ lane checks a plugin manifest against installed versions", () => {
  const satisfied: PluginMetadata = {
    name: "satisfied",
    version: "1.0.0",
    peerDependencies: { "@aponiajs/core": "^1.0.0" },
  };
  const resolve = (peer: string) => (peer === "@aponiajs/core" ? "1.0.3" : undefined);

  expect(validatePluginManifest(satisfied, resolve)).toEqual([]);
  expect(validatePluginManifest({ name: "plain", version: "1.0.0" }, resolve)).toEqual([]);

  const [unsatisfied] = validatePluginManifest(
    { name: "future", version: "1.0.0", peerDependencies: { "@aponiajs/core": "^2.0.0" } },
    resolve,
  );
  expect(unsatisfied?.reason).toBe("unsatisfied-range");
  expect(unsatisfied?.actualVersion).toBe("1.0.3");

  const [missing] = validatePluginManifest(
    { name: "needs-core", version: "1.0.0", peerDependencies: { "@aponiajs/core": "^1.0.0" } },
    () => undefined,
  );
  expect(missing?.reason).toBe("missing-peer");

  const [malformed] = validatePluginManifest(
    { name: "malformed", version: "1.0.0", peerDependencies: { "@aponiajs/core": "banana" } },
    resolve,
  );
  expect(malformed?.reason).toBe("malformed-range");
});

test("the Vite+ lane resolves framework peers to the running framework version", () => {
  // A prerelease (2.0.0-alpha.0) is a valid framework version, not a
  // malformed one: the pattern accepts the optional prerelease/build suffix.
  expect(frameworkVersion).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
  expect(resolveFrameworkPeerVersion("@aponiajs/core")).toBe(frameworkVersion);
  expect(resolveFrameworkPeerVersion("elysia")).toBeUndefined();
});

test("the Vite+ lane refuses a graph whose plugin manifest is unsatisfied", () => {
  const plugin = defineModule({
    id: "conformance-future-plugin",
    pluginMetadata: {
      name: "future",
      version: "1.0.0",
      peerDependencies: { "@aponiajs/core": "^2.0.0" },
    },
  }) as ModuleDefinition;
  const root = defineModule({
    id: "conformance-manifest-root",
    imports: [plugin],
  }) as ModuleDefinition;

  expect(root.imports).toContain(plugin);
  expect(() => assertPluginManifests([plugin])).toThrow();
});
