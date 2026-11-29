import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HttpError,
  SECURITY_HEADERS,
  createRequestHandler,
  errorBody,
  json,
} from "../../src/server/http.ts";
import type { Handler, Logger } from "../../src/server/http.ts";
import { Router } from "../../src/server/router.ts";

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}

function send(
  port: number,
  method: string,
  path: string,
  options: { body?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: options.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }),
      );
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

const JSON_HEADERS = { "Content-Type": "application/json" };

describe("http helper", () => {
  let server: Server;
  let port: number;
  let parentDir: string;
  let staticDir: string;
  let logged: string[];

  beforeEach(async () => {
    parentDir = await mkdtemp(join(tmpdir(), "ghostpager-static-"));
    staticDir = join(parentDir, "public");
    await mkdir(staticDir);
    await writeFile(join(staticDir, "index.html"), "<!doctype html><title>GP</title>");
    await mkdir(join(staticDir, "assets"));
    await writeFile(join(staticDir, "assets", "app.js"), "console.log(1)");
    await writeFile(join(parentDir, "ghostpager-secret.txt"), "outside");

    logged = [];
    const logger: Logger = { error: (m) => void logged.push(m) };

    const echo: Handler = async (ctx) => json(200, { body: await ctx.readJson() });
    const boom: Handler = () => {
      throw new Error("database password is hunter2");
    };
    const teapot: Handler = () => {
      throw new HttpError(400, "invalid_field", "Bad field.", { field: "body" });
    };
    const whoami: Handler = (ctx) => json(200, { ip: ctx.ip, q: ctx.query.get("x"), id: ctx.params["id"] });

    const router = new Router<Handler>()
      .post("/api/echo", echo)
      .get("/api/boom", boom)
      .get("/api/invalid", teapot)
      .get("/api/who/:id", whoami)
      .get("/api/empty", () => ({ status: 204 }));

    const handler = createRequestHandler({
      router,
      staticDir,
      maxBodyBytes: 64,
      trustProxyHops: 0,
      logger,
    });
    server = createServer(handler);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(parentDir, { recursive: true, force: true });
  });

  it("routes a request and returns JSON with security headers", async () => {
    const r = await send(port, "GET", "/api/who/ABC?x=1");
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({ ip: "127.0.0.1", q: "1", id: "ABC" });
    expect(r.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(r.headers["cache-control"]).toBe("no-store");
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(r.headers[name.toLowerCase()]).toBe(value);
    }
  });

  it("sets the required security headers", () => {
    expect(SECURITY_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
    expect(SECURITY_HEADERS["Referrer-Policy"]).toBe("no-referrer");
    expect(SECURITY_HEADERS["Content-Security-Policy"]).toContain("default-src 'self'");
  });

  it("supports empty responses", async () => {
    const r = await send(port, "GET", "/api/empty");
    expect(r.status).toBe(204);
    expect(r.text).toBe("");
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const r = await send(port, "GET", "/api/missing");
    expect(r.status).toBe(404);
    expect(JSON.parse(r.text)).toEqual(errorBody("not_found", "Not found."));
  });

  it("returns 405 with an Allow header for a wrong method", async () => {
    const r = await send(port, "GET", "/api/echo");
    expect(r.status).toBe(405);
    expect(r.headers["allow"]).toBe("POST");
    expect(JSON.parse(r.text).error.code).toBe("method_not_allowed");
  });

  it("returns 400 for a malformed path", async () => {
    const r = await send(port, "GET", "/api/who/%E0%A4%A");
    expect(r.status).toBe(400);
  });

  it("maps an HttpError to its status, code and field", async () => {
    const r = await send(port, "GET", "/api/invalid");
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text)).toEqual(errorBody("invalid_field", "Bad field.", "body"));
  });

  it("hides unexpected errors behind a generic 500 and logs them", async () => {
    const r = await send(port, "GET", "/api/boom");
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toEqual(errorBody("internal_error", "Something went wrong."));
    expect(r.text).not.toContain("hunter2");
    expect(logged).toHaveLength(1);
  });

  it("keeps serving after a handler error", async () => {
    await send(port, "GET", "/api/boom");
    const r = await send(port, "GET", "/api/who/ABC");
    expect(r.status).toBe(200);
  });

  it("reads a JSON body", async () => {
    const r = await send(port, "POST", "/api/echo", { body: '{"a":1}', headers: JSON_HEADERS });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({ body: { a: 1 } });
  });

  it("accepts a content type with a charset", async () => {
    const r = await send(port, "POST", "/api/echo", {
      body: "{}",
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
    expect(r.status).toBe(200);
  });

  it("rejects a body that is not JSON", async () => {
    const r = await send(port, "POST", "/api/echo", { body: "{nope", headers: JSON_HEADERS });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text).error.code).toBe("invalid_json");
  });

  it("rejects an empty body", async () => {
    const r = await send(port, "POST", "/api/echo", { headers: JSON_HEADERS });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text).error.code).toBe("empty_body");
  });

  it("rejects a wrong content type", async () => {
    const r = await send(port, "POST", "/api/echo", { body: "{}", headers: { "Content-Type": "text/plain" } });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text).error.code).toBe("invalid_content_type");
  });

  it("returns 413 when the body is over the cap", async () => {
    const big = JSON.stringify({ text: "x".repeat(200) });
    const r = await send(port, "POST", "/api/echo", { body: big, headers: JSON_HEADERS });
    expect(r.status).toBe(413);
    expect(JSON.parse(r.text).error.code).toBe("payload_too_large");
  });

  it("accepts a body exactly at the cap", async () => {
    const body = JSON.stringify({ t: "x".repeat(64 - '{"t":""}'.length) });
    expect(Buffer.byteLength(body)).toBe(64);
    const r = await send(port, "POST", "/api/echo", { body, headers: JSON_HEADERS });
    expect(r.status).toBe(200);
  });

  it("serves index.html at the root with no-cache", async () => {
    const r = await send(port, "GET", "/");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(r.headers["cache-control"]).toBe("no-cache");
    expect(r.text).toContain("<title>GP</title>");
    expect(r.headers["content-security-policy"]).toBeDefined();
  });

  it("serves built assets with a long cache and the right type", async () => {
    const r = await send(port, "GET", "/assets/app.js");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(r.headers["cache-control"]).toContain("immutable");
    expect(r.text).toBe("console.log(1)");
  });

  it("falls back to index.html for pager links", async () => {
    const r = await send(port, "GET", "/p/ABC123");
    expect(r.status).toBe(200);
    expect(r.text).toContain("<title>GP</title>");
  });

  it("returns 404 for a missing asset with an extension", async () => {
    const r = await send(port, "GET", "/assets/missing.js");
    expect(r.status).toBe(404);
  });

  it("answers HEAD without a body", async () => {
    const r = await send(port, "HEAD", "/assets/app.js");
    expect(r.status).toBe(200);
    expect(r.text).toBe("");
    expect(r.headers["content-length"]).toBe("14");
  });

  it("does not serve files outside the static folder", async () => {
    for (const path of ["/../ghostpager-secret.txt", "/%2e%2e/ghostpager-secret.txt", "/..%2fghostpager-secret.txt"]) {
      const r = await send(port, "GET", path);
      expect(r.text).not.toContain("outside");
    }
  });

  it("rejects POST to a static path", async () => {
    const r = await send(port, "POST", "/index.html", { body: "x" });
    expect(r.status).toBe(405);
    expect(r.headers["allow"]).toBe("GET, HEAD");
  });
});

describe("http helper without a built app", () => {
  it("returns 404 JSON when the static folder has no index.html", async () => {
    const router = new Router<Handler>();
    const server = createServer(
      createRequestHandler({
        router,
        staticDir: join(tmpdir(), "ghostpager-does-not-exist"),
        maxBodyBytes: 64,
        trustProxyHops: 0,
        logger: { error: () => undefined },
      }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const r = await send(port, "GET", "/");
    server.closeAllConnections();
    await new Promise<void>((res) => server.close(() => res()));
    expect(r.status).toBe(404);
    expect(JSON.parse(r.text).error.code).toBe("not_found");
  });
});
