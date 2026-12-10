import { relative } from "node:path";
import { formatDiagnostic } from "@aponiajs/common";
import { compileProject, formatCompilerIssue } from "../compiler/compiler-engine.ts";
import { analyzeBuildProject, invokerModuleFileName } from "./build-project-analysis.ts";
import {
  descriptorModuleFileName,
  emitEmptyModuleDescriptorArtifact,
} from "./descriptor-emitter.ts";
import { buildDiPlans } from "./di-plan.ts";
import { routeMapModuleFileName } from "./route-map.ts";
import { writePendingFiles } from "./file-writer.ts";
import { formatGeneratedSource } from "./generated-source-formatter.ts";
import type {
  GenerateInvokersOptions,
  GenerateInvokersResult,
} from "../interfaces/invoker-generator.interface.ts";
import type { PendingFile } from "../interfaces/schematic.interface.ts";

export { invokerModuleFileName } from "./build-project-analysis.ts";

/**
 * Analyzes source without running the application, formats both artifacts, and
 * writes them beside the configured source root. Declined handlers retain the
 * platform's compile path; declined modules retain decorated lowering.
 * An existing descriptor is replaced with an empty record when none can be
 * emitted, so a graph the source no longer declares is not left on disk.
 *
 * The build is the compiler's strict gate: it runs the same safety analysis
 * `aponia check` runs, over the same source root, before writing anything,
 * and refuses the build when it finds `APO-E101`–`APO-E105`. Strict safety
 * is the default; `strictSafety: false` (`--no-strict-safety`) is the
 * explicit opt-out. A refused build writes nothing, so no artifact from
 * unsafe source reaches a bundle.
 *
 * @param options - Working directory, named project, dry-run flag, and strict flag.
 * @returns Written files and descriptor declines.
 * @example
 * ```ts
 * await generateInvokers({ cwd: projectRoot, dryRun: false });
 * ```
 */
export async function generateInvokers(
  options: GenerateInvokersOptions,
): Promise<GenerateInvokersResult> {
  const analysis = await analyzeBuildProject(options);
  const {
    projectRoot,
    sourceRoot,
    provenance,
    invokers: emitted,
    descriptors,
    routeMap,
    invokerPath: outputPath,
    descriptorPath,
    routeMapPath,
  } = analysis;
  const safety = await compileProject({
    root: projectRoot,
    sourceRoot,
    strictSafety: options.strictSafety ?? true,
  });
  if (!safety.ok) {
    throw new Error(
      [
        formatDiagnostic(
          {
            severity: "error",
            code: "APO-E206",
            title: `The build is refused: ${safety.issues.length} safety issue${safety.issues.length === 1 ? "" : "s"} in ${safety.filesChecked} files.`,
            help: "Pass --no-strict-safety to build without the safety gate, or fix the safety issues below.",
          },
          { stream: "stderr" },
        ),
        ...safety.issues.map((issue) => formatCompilerIssue(issue, { stream: "stderr" })),
      ].join("\n\n"),
    );
  }
  if (analysis.controllers.length === 0) {
    throw new Error(
      formatDiagnostic(
        {
          severity: "error",
          code: "APO-E302",
          title: `No class decorated with @Controller() was found under "${relative(projectRoot, sourceRoot)}".`,
          help: "Add a controller class decorated with @Controller(), or point the build at the directory that holds one.",
        },
        { stream: "stderr" },
      ),
    );
  }
  if (emitted.source === undefined) {
    const [first] = emitted.declined;
    throw new Error(
      formatDiagnostic(
        {
          severity: "error",
          code: "APO-E302",
          title: `No handler could be generated for. The first was "${first?.controller}.${first?.method}": ${first?.reason}.`,
          help: "Change the handler so the build can prove it safe, or leave it on the platform's own compile path by removing it from the generated module.",
        },
        { stream: "stderr" },
      ),
    );
  }
  const pending: PendingFile[] = [
    {
      path: outputPath,
      content: await formatGeneratedSource(projectRoot, invokerModuleFileName, emitted.source),
      kind: (await Bun.file(outputPath).exists()) ? "UPDATE" : "CREATE",
      type: "content",
    },
  ];
  const descriptorExists = await Bun.file(descriptorPath).exists();
  const descriptorSource =
    descriptors.source ??
    (descriptorExists ? emitEmptyModuleDescriptorArtifact(provenance) : undefined);
  if (descriptorSource !== undefined) {
    pending.push({
      path: descriptorPath,
      content: await formatGeneratedSource(projectRoot, descriptorModuleFileName, descriptorSource),
      kind: descriptorExists ? "UPDATE" : "CREATE",
      type: "content",
    });
  }
  // The route map is always written: an application with no emittable
  // controller still gets a map with no routes, so the client refuses it loudly
  // against the live route table instead of reading a file the previous build
  // left behind.
  pending.push({
    path: routeMapPath,
    content: await formatGeneratedSource(projectRoot, routeMapModuleFileName, routeMap.source),
    kind: (await Bun.file(routeMapPath).exists()) ? "UPDATE" : "CREATE",
    type: "content",
  });
  const result = await writePendingFiles(projectRoot, pending, options.dryRun);
  return {
    ...result,
    declined: descriptors.declined,
    routeMapDeclined: routeMap.declined,
    diPlans: buildDiPlans(analysis.dynamicModules),
  };
}
