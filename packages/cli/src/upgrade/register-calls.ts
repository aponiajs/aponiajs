/**
 * The v1 registration aliases the v2 codemod rewrites.
 *
 * `register`/`registerAsync` were the deprecated aliases for
 * `forRoot`/`forRootAsync`. The rewrite applies to a call whose receiver
 * is a module class — a name ending in `Module` — because the same method
 * name on any other receiver is not a module registration.
 * `PluginModule.register` is the one exception: it is the native plugin
 * API, not a builder alias, and is left unchanged.
 */
export interface RegisterCallRewrite {
  readonly source: string;
  readonly changed: boolean;
  readonly rewritten: readonly string[];
  readonly skipped: readonly string[];
}

/**
 * Rewrites `.register(` to `.forRoot(` and `.registerAsync(` to
 * `.forRootAsync(` on module receivers, except `PluginModule`.
 */
export function rewriteRegisterCalls(source: string): RegisterCallRewrite {
  const rewritten: string[] = [];
  const skipped: string[] = [];
  let changed = false;

  const rewrittenSource = source.replace(
    /\b([A-Za-z_$][\w$]*Module)\.(registerAsync|register)\(/g,
    (match, receiver: string, method: string) => {
      if (receiver === "PluginModule") {
        skipped.push(`${receiver}.${method}`);
        return match;
      }
      changed = true;
      rewritten.push(`${receiver}.${method}`);
      return `${receiver}.${method === "registerAsync" ? "forRootAsync" : "forRoot"}(`;
    },
  );

  return {
    source: rewrittenSource,
    changed,
    rewritten: Object.freeze(rewritten),
    skipped: Object.freeze(skipped),
  };
}
