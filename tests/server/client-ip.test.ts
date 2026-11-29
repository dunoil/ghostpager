import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { clientIp } from "../../src/server/http.ts";

function fakeReq(remote: string | undefined, xff?: string | string[]): IncomingMessage {
  return {
    socket: { remoteAddress: remote },
    headers: xff === undefined ? {} : { "x-forwarded-for": xff },
  } as unknown as IncomingMessage;
}

describe("clientIp", () => {
  it("uses the socket address when no proxy is trusted", () => {
    expect(clientIp(fakeReq("10.0.0.1", "1.2.3.4"), 0)).toBe("10.0.0.1");
  });

  it("uses the rightmost forwarded entry for one trusted proxy", () => {
    expect(clientIp(fakeReq("10.0.0.1", "6.6.6.6, 1.2.3.4"), 1)).toBe("1.2.3.4");
  });

  it("ignores forged entries on the left", () => {
    expect(clientIp(fakeReq("10.0.0.1", "9.9.9.9, 6.6.6.6, 1.2.3.4"), 1)).toBe("1.2.3.4");
  });

  it("counts hops from the right for two proxies", () => {
    expect(clientIp(fakeReq("10.0.0.1", "9.9.9.9, 1.2.3.4, 172.16.0.1"), 2)).toBe("1.2.3.4");
  });

  it("falls back to the socket when the header is missing or too short", () => {
    expect(clientIp(fakeReq("10.0.0.1"), 1)).toBe("10.0.0.1");
    expect(clientIp(fakeReq("10.0.0.1", "1.2.3.4"), 2)).toBe("10.0.0.1");
  });

  it("handles a repeated header", () => {
    expect(clientIp(fakeReq("10.0.0.1", ["6.6.6.6", "1.2.3.4"]), 1)).toBe("1.2.3.4");
  });

  it("returns unknown when nothing is available", () => {
    expect(clientIp(fakeReq(undefined), 0)).toBe("unknown");
  });
});
