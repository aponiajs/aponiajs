interface PublicApiEntry {
  readonly name: string;
  readonly kind: "type" | "value";
}

interface PublicApiPackage {
  readonly name: string;
  readonly exports: readonly PublicApiEntry[];
}

interface PublicApiSnapshot {
  readonly contractVersion: number;
  readonly packages: readonly PublicApiPackage[];
}

/** Code-unit ordering, so the page reads the same on every machine. */
function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Renders the API reference from the frozen public-surface snapshot.
 *
 * The snapshot records names and distinguishes runtime values from types.
 * The page links to the separately built TypeDoc reference for signatures and
 * to the package catalog for install commands.
 *
 * @param snapshot - The parsed `docs/public-api.json`.
 * @returns The Markdown page.
 *
 * @internal
 */
export function renderApiReference(snapshot: PublicApiSnapshot): string {
  const packages = [...snapshot.packages].toSorted((left, right) => compare(left.name, right.name));
  const lines = [
    "# API Reference",
    "",
    "Find importable names by package. Each entry identifies a runtime value or a",
    "TypeScript type from the snapshot in `docs/public-api.json`.",
    "",
    "For signatures and JSDoc, open the TypeDoc reference at `/api/` on the",
    "published site. For usage examples, start with the [Learning path](../learn/README.md).",
    "",
    `Snapshot contract version ${snapshot.contractVersion}.`,
    "",
  ];

  for (const pkg of packages) {
    lines.push(`## \`${pkg.name}\``, "");
    const exports = [...pkg.exports].toSorted((left, right) => compare(left.name, right.name));
    if (exports.length === 0) {
      lines.push("No public exports.", "");
      continue;
    }
    for (const entry of exports) {
      lines.push(`- \`${entry.name}\` (${entry.kind})`);
    }
    lines.push("");
  }

  lines.push("See [Packages](./packages.md) for what npm serves today.", "");
  return lines.join("\n");
}

/**
 * Writes the API reference, or checks that the committed page is current.
 *
 * @param options - `check` compares instead of writing; `output` names the file.
 * @returns The exit code: `0` on success, `1` for a stale page in check mode.
 *
 * @internal
 */
export async function writeApiReference(
  options: { readonly check?: boolean; readonly output?: string } = {},
): Promise<number> {
  const snapshot = (await Bun.file("docs/public-api.json").json()) as PublicApiSnapshot;
  const rendered = renderApiReference(snapshot);
  const output = options.output ?? "docs/reference/api.md";

  if (options.check === true) {
    const existing = await Bun.file(output).text();
    if (existing !== rendered) {
      console.error(`${output} is stale; run bun run docs:api.`);
      return 1;
    }
    console.log(`${output} is current.`);
    return 0;
  }

  await Bun.write(output, rendered);
  console.log(`Wrote ${output}.`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = await writeApiReference({ check: process.argv.includes("--check") });
}
