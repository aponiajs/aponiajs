import commonManifest from "../package.json" with { type: "json" };

/**
 * The version of the framework release this process runs.
 *
 * Every publishable package shares one synchronized version, so this package's
 * own version is the framework version: the version a plugin manifest checks
 * its `@aponiajs/*` peers against, and the version a generated artifact is
 * stamped with. It is read from the manifest rather than a constant somebody
 * keeps in step by hand.
 */
export const frameworkVersion = commonManifest.version;
