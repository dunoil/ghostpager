import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_CONFIG, loadConfig } from "../../src/server/config.ts";

describe("loadConfig", () => {
  it("uses safe defaults when nothing is set", () => {
    expect(loadConfig({})).toEqual(DEFAULT_CONFIG);
  });

  it("defaults match the design", () => {
    const c = loadConfig({});
    expect(c.port).toBe(3000);
    expect(c.tickMs).toBe(15_000);
    expect(c.maxBodyBytes).toBe(4096);
    expect(c.sendLimitPerMinuteIp).toBe(10);
    expect(c.sendLimitPerHourPager).toBe(60);
    expect(c.batchLimitPerMinuteIp).toBe(30);
    expect(c.trustProxyHops).toBe(0);
  });

  it("treats empty values as unset", () => {
    expect(loadConfig({ PORT: "", DATA_FILE: "  ", TICK_MS: "" })).toEqual(DEFAULT_CONFIG);
  });

  it("reads values from the environment", () => {
    const c = loadConfig({
      PORT: "8080",
      DATA_FILE: "/tmp/pagers.json",
      TICK_MS: "500",
      STATIC_DIR: "public",
      SEND_LIMIT_PER_MINUTE_IP: "5",
      SEND_LIMIT_PER_HOUR_PAGER: "20",
      CREATE_LIMIT_PER_HOUR_IP: "3",
      BATCH_LIMIT_PER_MINUTE_IP: "7",
      TRUST_PROXY_HOPS: "1",
    });
    expect(c.port).toBe(8080);
    expect(c.dataFile).toBe("/tmp/pagers.json");
    expect(c.tickMs).toBe(500);
    expect(c.staticDir).toBe("public");
    expect(c.sendLimitPerMinuteIp).toBe(5);
    expect(c.sendLimitPerHourPager).toBe(20);
    expect(c.createLimitPerHourIp).toBe(3);
    expect(c.batchLimitPerMinuteIp).toBe(7);
    expect(c.trustProxyHops).toBe(1);
  });

  it("rejects values that are not whole numbers", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: "80.5" })).toThrow("PORT");
    expect(() => loadConfig({ TICK_MS: "-5" })).toThrow("TICK_MS");
  });

  it("rejects values out of range", () => {
    expect(() => loadConfig({ PORT: "70000" })).toThrow("PORT");
    expect(() => loadConfig({ TICK_MS: "5" })).toThrow("TICK_MS");
    expect(() => loadConfig({ SEND_LIMIT_PER_MINUTE_IP: "0" })).toThrow("SEND_LIMIT_PER_MINUTE_IP");
  });

  it("reports every problem at once", () => {
    try {
      loadConfig({ PORT: "x", TICK_MS: "y" });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err instanceof ConfigError).toBe(true);
      expect((err as ConfigError).problems).toHaveLength(2);
    }
  });

  it("has no secret-looking settings", () => {
    const keys = Object.keys(DEFAULT_CONFIG).join(" ").toLowerCase();
    expect(keys).not.toMatch(/key|secret|token|password/);
  });
});
