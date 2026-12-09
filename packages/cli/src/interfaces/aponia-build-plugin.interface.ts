/**
 * Options for {@link buildPlugin}.
 *
 * Both mirror the matching `aponia build` option, because the plugin runs the
 * same generator the command does.
 */
export interface BuildPluginOptions {
  /**
   * Directory to resolve the project from. Defaults to the working directory the
   * bundler runs in, which is the project root for a build script.
   */
  readonly cwd?: string;
  /** Select a configured project from `aponia-cli.json`. */
  readonly project?: string;
  /**
   * Whether safety findings fail the build. Defaults to `true`: the plugin
   * runs the same strict gate `aponia build` runs. Pass `false` to bundle
   * without the gate.
   */
  readonly strictSafety?: boolean;
}
