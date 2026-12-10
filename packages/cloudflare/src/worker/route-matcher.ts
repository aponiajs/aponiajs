/**
 * Matches one request path against a route pattern.
 *
 * A pattern is the path the boot mounted: literal segments match themselves,
 * `:name` captures one segment, and a trailing `*` captures the rest of the
 * path under the key `*`. This is the matcher the Cloudflare platform owns because
 * no shared general route matcher exists in the repository — the middleware
 * matcher answers booleans only — and the mounted routes arrive in boot order,
 * already sorted by specificity, so the first match wins.
 *
 * @param pattern - The mounted route path, for example `/users/:id`.
 * @returns A matcher returning the decoded parameters, or `undefined` on a miss.
 */
export function compileRouteMatcher(
  pattern: string,
): (pathname: string) => Readonly<Record<string, string>> | undefined {
  const segments = pattern.split("/").filter((segment) => segment !== "");
  const hasWildcard = segments.length > 0 && segments[segments.length - 1] === "*";
  const fixed = hasWildcard ? segments.slice(0, -1) : segments;

  return (pathname: string): Readonly<Record<string, string>> | undefined => {
    const parts = pathname.split("/").filter((segment) => segment !== "");
    if (hasWildcard) {
      if (parts.length < fixed.length) {
        return undefined;
      }
    } else if (parts.length !== segments.length) {
      return undefined;
    }

    const params: Record<string, string> = {};
    for (let index = 0; index < fixed.length; index += 1) {
      const segment = fixed[index]!;
      const part = parts[index]!;
      if (segment.startsWith(":")) {
        params[segment.slice(1)] = decodeSegment(part);
        continue;
      }
      if (segment !== part) {
        return undefined;
      }
    }
    if (hasWildcard) {
      params["*"] = parts
        .slice(fixed.length)
        .map((part) => decodeSegment(part))
        .join("/");
    }
    return Object.freeze(params);
  };
}

/**
 * Percent-decodes one path segment, keeping the raw segment when the escape
 * is invalid, so a malformed request still routes rather than failing the
 * request.
 */
function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
