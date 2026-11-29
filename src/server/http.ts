import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { HttpMethod, Router } from "./router.ts";

// ---------------------------------------------------------------------------
// Errors and response shape (design section 8)
// ---------------------------------------------------------------------------

export interface ErrorBody {
  error: { code: string; message: string; field?: string };
}

/** An error that maps to a specific HTTP status. Handlers throw these. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | undefined;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { field?: string; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.field = options.field;
    this.headers = options.headers ?? {};
  }
}

export function errorBody(code: string, message: string, field?: string): ErrorBody {
  return { error: field === undefined ? { code, message } : { code, message, field } };
}

/** What a handler returns. The helper turns it into an HTTP response. */
export interface HttpResult {
  status: number;
  json?: unknown;
  headers?: Record<string, string>;
}

export function json(status: number, body: unknown, headers?: Record<string, string>): HttpResult {
  return headers === undefined ? { status, json: body } : { status, json: body, headers };
}

// ---------------------------------------------------------------------------
// Request context
// ---------------------------------------------------------------------------

export interface RequestContext {
  method: string;
  pathname: string;
  query: URLSearchParams;
  params: Record<string, string>;
  /** Client IP, honoring trustProxyHops. Used for rate limiting. */
  ip: string;
  /** Read and parse the JSON body. Rejects with HttpError 400 or 413. */
  readJson(): Promise<unknown>;
}

export type Handler = (ctx: RequestContext) => Promise<HttpResult> | HttpResult;

export interface Logger {
  error(message: string, err?: unknown): void;
}

export const consoleLogger: Logger = {
  error(message, err) {
    // Log the message and the error only. Never log request bodies.
    console.error(message, err instanceof Error ? (err.stack ?? err.message) : (err ?? ""));
  },
};

// ---------------------------------------------------------------------------
// Security headers (design section 9)
// ---------------------------------------------------------------------------

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

// ---------------------------------------------------------------------------
// JSON body reader with a size cap (R2, design section 8)
// ---------------------------------------------------------------------------

export async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    throw new HttpError(400, "invalid_content_type", "Content-Type must be application/json.");
  }

  const declared = req.headers["content-length"];
  if (declared !== undefined && Number(declared) > maxBytes) {
    throw tooLarge(maxBytes);
  }

  // Read with plain events instead of "for await". Leaving an async iterator
  // early destroys the socket, and then the 413 reply could never be sent.
  const body = await new Promise<Buffer>((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const cleanup = (): void => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAborted);
    };
    const onData = (chunk: Buffer | string): void => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      received += buf.length;
      if (received > maxBytes) {
        cleanup();
        req.pause();
        rejectBody(tooLarge(maxBytes));
        return;
      }
      chunks.push(buf);
    };
    const onEnd = (): void => {
      cleanup();
      resolveBody(Buffer.concat(chunks));
    };
    const onError = (err: Error): void => {
      cleanup();
      rejectBody(err);
    };
    const onAborted = (): void => {
      cleanup();
      rejectBody(new HttpError(400, "aborted", "Request was aborted."));
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
  });
  const total = body.length;

  if (total === 0) {
    throw new HttpError(400, "empty_body", "Request body is empty.");
  }
  try {
    return JSON.parse(body.toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON.");
  }
}

function tooLarge(maxBytes: number): HttpError {
  return new HttpError(413, "payload_too_large", `Request body is larger than ${maxBytes} bytes.`, {
    headers: { Connection: "close" },
  });
}

// ---------------------------------------------------------------------------
// Client IP
// ---------------------------------------------------------------------------

/**
 * The client IP for rate limiting. With trustProxyHops = 0 the socket address
 * is used. With N hops, the entry N places from the right of X-Forwarded-For
 * is used, because each trusted proxy appends the address it saw. Entries to
 * the left can be forged by the client and are ignored.
 */
export function clientIp(req: IncomingMessage, trustProxyHops: number): string {
  const socketIp = req.socket.remoteAddress ?? "unknown";
  if (trustProxyHops <= 0) return socketIp;
  const header = req.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header.join(",") : (header ?? "");
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const picked = parts[parts.length - trustProxyHops];
  return picked ?? socketIp;
}

// ---------------------------------------------------------------------------
// Static file serving for the built SPA
// ---------------------------------------------------------------------------

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wav": "audio/wav",
  ".map": "application/json; charset=utf-8",
};

interface StaticFile {
  path: string;
  size: number;
}

async function findStaticFile(root: string, pathname: string): Promise<StaticFile | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;

  const rootAbs = resolve(root);
  const wanted = resolve(rootAbs, "." + decoded);
  if (wanted !== rootAbs && !wanted.startsWith(rootAbs + sep)) return null;

  const direct = await statFile(wanted);
  if (direct) return direct;

  // Single-page app fallback: unknown paths without a file extension
  // (for example /p/ABC123) get index.html. Missing assets stay 404.
  if (extname(decoded) === "") {
    return statFile(resolve(rootAbs, "index.html"));
  }
  return null;
}

async function statFile(path: string): Promise<StaticFile | null> {
  try {
    const s = await stat(path);
    return s.isFile() ? { path, size: s.size } : null;
  } catch {
    return null;
  }
}

async function serveStatic(
  res: ServerResponse,
  method: string,
  root: string,
  pathname: string,
): Promise<boolean> {
  const file = await findStaticFile(root, pathname);
  if (!file) return false;

  const isHtml = extname(file.path) === ".html";
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": MIME[extname(file.path).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": String(file.size),
    // Built assets have hashed names and never change. HTML must be revalidated.
    "Cache-Control": isHtml ? "no-cache" : "public, max-age=31536000, immutable",
  });
  if (method === "HEAD") {
    res.end();
    return true;
  }
  try {
    await pipeline(createReadStream(file.path), res);
  } catch {
    // The client went away or the file changed mid-read. Nothing to send.
    res.destroy();
  }
  return true;
}

// ---------------------------------------------------------------------------
// Request handler with one error boundary (design section 8)
// ---------------------------------------------------------------------------

export interface RequestHandlerOptions {
  router: Router<Handler>;
  /** Folder with the built SPA. If it has no index.html, static requests 404. */
  staticDir: string;
  maxBodyBytes: number;
  trustProxyHops: number;
  logger?: Logger;
}

export function createRequestHandler(
  options: RequestHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => void {
  const logger = options.logger ?? consoleLogger;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      throw new HttpError(400, "bad_request", "Malformed request URL.");
    }
    const pathname = url.pathname;

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      const match = options.router.match(method, pathname);
      switch (match.kind) {
        case "bad_path":
          throw new HttpError(400, "bad_request", "Malformed path.");
        case "not_found":
          throw new HttpError(404, "not_found", "Not found.");
        case "method_not_allowed":
          throw new HttpError(405, "method_not_allowed", "Method not allowed.", {
            headers: { Allow: match.allowed.join(", ") },
          });
        case "found": {
          const ctx: RequestContext = {
            method,
            pathname,
            query: url.searchParams,
            params: match.params,
            ip: clientIp(req, options.trustProxyHops),
            readJson: () => readJsonBody(req, options.maxBodyBytes),
          };
          const result = await match.handler(ctx);
          sendResult(res, result);
          return;
        }
      }
    }

    if (method !== "GET" && method !== "HEAD") {
      throw new HttpError(405, "method_not_allowed", "Method not allowed.", {
        headers: { Allow: "GET, HEAD" },
      });
    }
    if (await serveStatic(res, method, options.staticDir, pathname)) return;
    throw new HttpError(404, "not_found", "Not found.");
  };

  return (req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (res.headersSent) {
        // Too late for an error response. Close the connection.
        logger.error("Error after headers were sent", err);
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendError(res, err.status, errorBody(err.code, err.message, err.field), err.headers);
        if (err.status === 413) {
          // Stop reading the rest of an oversized body once the reply is out.
          res.once("finish", () => req.destroy());
        }
        return;
      }
      logger.error(`Unhandled error on ${req.method ?? "?"} ${req.url ?? "?"}`, err);
      sendError(res, 500, errorBody("internal_error", "Something went wrong."), {});
    });
  };
}

// ---------------------------------------------------------------------------
// Response writers
// ---------------------------------------------------------------------------

function sendResult(res: ServerResponse, result: HttpResult): void {
  if (result.json === undefined) {
    res.writeHead(result.status, {
      ...SECURITY_HEADERS,
      "Cache-Control": "no-store",
      ...result.headers,
    });
    res.end();
    return;
  }
  const payload = JSON.stringify(result.json);
  res.writeHead(result.status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(payload)),
    "Cache-Control": "no-store",
    ...result.headers,
  });
  res.end(payload);
}

function sendError(
  res: ServerResponse,
  status: number,
  body: ErrorBody,
  headers: Readonly<Record<string, string>>,
): void {
  sendResult(res, { status, json: body, headers: { ...headers } });
}

export type { HttpMethod };
