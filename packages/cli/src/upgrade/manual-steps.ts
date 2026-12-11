/**
 * The v2 breaking changes no codemod can apply, as a printed report.
 *
 * Each entry names the change, the file or surface to review, and what to
 * check. The codemod prints the list with its change lines; it never
 * edits a file for one of these, because each needs a human decision.
 */
export interface ManualStep {
  readonly change: string;
  readonly review: string;
}

/** The manual steps for every v2 breaking change the codemod cannot apply. */
export const v2ManualSteps: readonly ManualStep[] = Object.freeze([
  {
    change: "Guard semantics: any falsy value rejects",
    review:
      "Review every custom guard: a guard returning `false`, `null`, or `0` now rejects the request on every path. A guard that returned a falsy value to mean 'no opinion' must return a truthy value or throw.",
  },
  {
    change: "ValidationPipe and unknown validators throw at boot",
    review:
      "Review every custom validator and `ValidationPipe` usage: a validator of an unknown kind now throws while the application boots instead of passing the value through unvalidated.",
  },
  {
    change: "Rate-limit default key is per-user/IP",
    review:
      "Review rate-limit configuration: the default key changed from one global bucket to one bucket per user or IP. A deployment that relied on the global bucket must set its key explicitly.",
  },
  {
    change: "GraphQL guard chain and introspection off in production",
    review:
      "Review the GraphQL endpoint: it now runs through the guard chain, and introspection and GraphiQL are off in production. A client that relied on unauthenticated introspection must authenticate or be served another way.",
  },
  {
    change: "Elysia-only APIs removed from the neutral surface",
    review:
      "Review imports of Elysia-only APIs from neutral packages: they are removed or moved to `@aponiajs/platform-elysia`. Replace each with the neutral equivalent the migration guide names.",
  },
  {
    change: "Evaluate strictCodegen before enabling it",
    review:
      "The global `strictCodegen` default is unchanged in v2. Evaluate `strictCodegen: true` per application with `bun run check:strict-codegen` before enabling it; a decorated route without a generated invoker is refused under strict code generation.",
  },
  {
    change: "Fill the empty `aponiajs` barrel with direct package imports",
    review:
      "Review imports from the `aponiajs` facade: v2 fills the barrel with re-exports of the settled surface. Prefer importing each package directly so the dependency stays explicit.",
  },
]);

/** Renders the manual steps as the report the codemod prints. */
export function renderManualSteps(steps: readonly ManualStep[] = v2ManualSteps): string {
  const lines: string[] = ["Manual steps — review these by hand:"];
  for (const step of steps) {
    lines.push(`- ${step.change}: ${step.review}`);
  }
  return lines.join("\n");
}
