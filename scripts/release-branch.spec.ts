import { describe, expect, test } from "bun:test";
import { assertReleaseBranch, releaseBranchTags } from "./release-branch.ts";

describe("release branches", () => {
  test("maps every persistent release branch to its primary distribution tags", () => {
    expect(releaseBranchTags).toEqual({
      tanya: ["alpha", "beta"],
      main: ["latest"],
      "release/rc": ["rc"],
    });
  });

  test("accepts a version only on a branch that publishes its channel", () => {
    expect(assertReleaseBranch("tanya", "1.2.3-alpha.4")).toBe("alpha");
    expect(assertReleaseBranch("tanya", "1.2.3-beta.2")).toBe("beta");
    expect(assertReleaseBranch("main", "1.2.3")).toBe("latest");
    expect(assertReleaseBranch("release/rc", "1.2.3-rc.1")).toBe("rc");
  });

  test("rejects cross-channel releases", () => {
    expect(() => assertReleaseBranch("main", "1.2.3-alpha.1")).toThrow(
      'Branch "main" publishes "latest"',
    );
    expect(() => assertReleaseBranch("tanya", "1.2.3")).toThrow(
      'Branch "tanya" publishes "alpha" and "beta"',
    );
    expect(() => assertReleaseBranch("tanya", "1.2.3-rc.1")).toThrow(
      'version 1.2.3-rc.1 resolves to "rc"',
    );
    expect(() => assertReleaseBranch("release/rc", "1.2.3-beta.1")).toThrow(
      'version 1.2.3-beta.1 resolves to "beta"',
    );
  });

  test("keeps aliases and ephemeral canaries branchless", () => {
    expect(() => assertReleaseBranch("release/next", "1.2.3-alpha.1")).toThrow(
      "is not a release branch",
    );
    expect(() =>
      assertReleaseBranch("release/canary", "1.2.3-canary.20260728120000.abc1234"),
    ).toThrow("is not a release branch");
    expect(() => assertReleaseBranch("release/alpha", "1.2.3-alpha.1")).toThrow(
      "is not a release branch",
    );
    expect(() => assertReleaseBranch("release/beta", "1.2.3-beta.1")).toThrow(
      "is not a release branch",
    );
  });
});
