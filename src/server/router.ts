/** A tiny method plus path router with ":name" path parameters. */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

interface Route<H> {
  method: HttpMethod;
  segments: string[];
  handler: H;
}

export type RouteMatch<H> =
  | { kind: "found"; handler: H; params: Record<string, string> }
  | { kind: "not_found" }
  | { kind: "method_not_allowed"; allowed: HttpMethod[] }
  | { kind: "bad_path" };

export class Router<H> {
  private readonly routes: Route<H>[] = [];

  add(method: HttpMethod, pattern: string, handler: H): this {
    if (!pattern.startsWith("/")) throw new Error(`Route pattern must start with "/": ${pattern}`);
    this.routes.push({ method, segments: split(pattern), handler });
    return this;
  }

  get(pattern: string, handler: H): this {
    return this.add("GET", pattern, handler);
  }

  post(pattern: string, handler: H): this {
    return this.add("POST", pattern, handler);
  }

  match(method: string, pathname: string): RouteMatch<H> {
    const parts = split(pathname);
    const allowed = new Set<HttpMethod>();

    for (const route of this.routes) {
      const params = matchSegments(route.segments, parts);
      if (params === "bad") return { kind: "bad_path" };
      if (params === null) continue;
      if (route.method === method) {
        return { kind: "found", handler: route.handler, params };
      }
      allowed.add(route.method);
    }

    if (allowed.size > 0) {
      return { kind: "method_not_allowed", allowed: [...allowed].sort() };
    }
    return { kind: "not_found" };
  }
}

function split(path: string): string[] {
  return path.split("/").filter((s) => s !== "");
}

/** Returns params on a match, null on no match, "bad" on malformed encoding. */
function matchSegments(pattern: string[], actual: string[]): Record<string, string> | null | "bad" {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i] as string;
    const a = actual[i] as string;
    if (p.startsWith(":")) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(a);
      } catch {
        return "bad";
      }
      params[p.slice(1)] = decoded;
    } else if (p !== a) {
      return null;
    }
  }
  return params;
}
