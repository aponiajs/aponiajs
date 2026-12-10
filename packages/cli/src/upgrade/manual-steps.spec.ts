import { describe, expect, test } from "bun:test";
import { renderManualSteps, v2ManualSteps } from "./manual-steps.ts";

describe("v2ManualSteps", () => {
  test("covers every breaking change the codemod cannot apply", () => {
    const changes = v2ManualSteps.map((step) => step.change);

    expect(changes).toContain("Guard semantics: any falsy value rejects");
    expect(changes).toContain("ValidationPipe and unknown validators throw at boot");
    expect(changes).toContain("Rate-limit default key is per-user/IP");
    expect(changes).toContain("GraphQL guard chain and introspection off in production");
    expect(changes).toContain("Elysia-only APIs removed from the neutral surface");
    expect(changes).toContain("Evaluate strictCodegen before enabling it");
    for (const step of v2ManualSteps) {
      expect(step.review.trim().length).toBeGreaterThan(0);
    }
  });

  test("renders as a printable report", () => {
    const report = renderManualSteps();

    expect(report).toContain("Manual steps");
    expect(report).toContain("Guard semantics");
  });
});
