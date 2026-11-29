import { describe, expect, it } from "vitest";
import { Router } from "../../src/server/router.ts";

function build(): Router<string> {
  return new Router<string>()
    .get("/api/health", "health")
    .post("/api/pagers", "create")
    .get("/api/pagers/:id", "state")
    .post("/api/pagers/:id/messages", "send")
    .get("/api/pagers/:id/digests/:batchKey", "digest");
}

describe("Router", () => {
  it("matches a static route", () => {
    expect(build().match("GET", "/api/health")).toEqual({ kind: "found", handler: "health", params: {} });
  });

  it("extracts path parameters", () => {
    expect(build().match("POST", "/api/pagers/ABC123/messages")).toEqual({
      kind: "found",
      handler: "send",
      params: { id: "ABC123" },
    });
  });

  it("extracts several parameters and decodes them", () => {
    const m = build().match("GET", "/api/pagers/ABC/digests/2027-01-10T08%3A00");
    expect(m).toEqual({
      kind: "found",
      handler: "digest",
      params: { id: "ABC", batchKey: "2027-01-10T08:00" },
    });
  });

  it("ignores a trailing slash", () => {
    expect(build().match("GET", "/api/health/").kind).toBe("found");
  });

  it("returns not_found for an unknown path", () => {
    expect(build().match("GET", "/api/nothing")).toEqual({ kind: "not_found" });
    expect(build().match("GET", "/api/pagers/A/messages/extra")).toEqual({ kind: "not_found" });
  });

  it("returns method_not_allowed with the allowed methods", () => {
    expect(build().match("GET", "/api/pagers/ABC/messages")).toEqual({
      kind: "method_not_allowed",
      allowed: ["POST"],
    });
    expect(build().match("DELETE", "/api/pagers")).toEqual({
      kind: "method_not_allowed",
      allowed: ["POST"],
    });
  });

  it("returns bad_path for broken percent encoding", () => {
    expect(build().match("GET", "/api/pagers/%E0%A4%A")).toEqual({ kind: "bad_path" });
  });

  it("rejects a pattern that does not start with a slash", () => {
    expect(() => new Router<string>().get("api", "x")).toThrow("must start");
  });
});
