/**
 * Server configuration from environment variables.
 *
 * Every value is non-secret. A missing or empty variable uses its default.
 * A variable that is set but invalid is an error, so a typo fails at start
 * instead of silently running with a surprising value.
 */
export interface Config {
  /** TCP port. Render sets PORT. */
  port: number;
  /** Path of the JSON store file. */
  dataFile: string;
  /** Scheduler tick in milliseconds. */
  tickMs: number;
  /** Folder with the built single-page app. */
  staticDir: string;
  /** Max sends per client IP per minute (R2, design section 9). */
  sendLimitPerMinuteIp: number;
  /** Max sends per pager per hour. */
  sendLimitPerHourPager: number;
  /** Max batch trigger calls per client IP per minute. */
  batchLimitPerMinuteIp: number;
  /** Max pager creations per client IP per hour. */
  createLimitPerHourIp: number;
  /** Number of trusted reverse proxies in front of the server (0 = none). */
  trustProxyHops: number;
  /** Largest accepted request body in bytes (design section 8: 4 KB). */
  maxBodyBytes: number;
}

export type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid configuration: ${problems.join("; ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

export const DEFAULT_CONFIG: Readonly<Config> = {
  port: 3000,
  dataFile: "data/ghostpager.json",
  tickMs: 15_000,
  staticDir: "dist/web",
  sendLimitPerMinuteIp: 10,
  sendLimitPerHourPager: 60,
  batchLimitPerMinuteIp: 30,
  createLimitPerHourIp: 10,
  trustProxyHops: 0,
  maxBodyBytes: 4096,
};

interface IntSpec {
  name: string;
  min: number;
  max: number;
}

export function loadConfig(env: Env = process.env): Config {
  const problems: string[] = [];

  const int = (spec: IntSpec, fallback: number): number => {
    const raw = env[spec.name]?.trim();
    if (raw === undefined || raw === "") return fallback;
    if (!/^\d+$/.test(raw)) {
      problems.push(`${spec.name} must be a whole number, got "${raw}"`);
      return fallback;
    }
    const value = Number(raw);
    if (value < spec.min || value > spec.max) {
      problems.push(`${spec.name} must be between ${spec.min} and ${spec.max}, got ${value}`);
      return fallback;
    }
    return value;
  };

  const text = (name: string, fallback: string): string => {
    const raw = env[name]?.trim();
    return raw === undefined || raw === "" ? fallback : raw;
  };

  const d = DEFAULT_CONFIG;
  const config: Config = {
    port: int({ name: "PORT", min: 0, max: 65535 }, d.port),
    dataFile: text("DATA_FILE", d.dataFile),
    tickMs: int({ name: "TICK_MS", min: 100, max: 3_600_000 }, d.tickMs),
    staticDir: text("STATIC_DIR", d.staticDir),
    sendLimitPerMinuteIp: int({ name: "SEND_LIMIT_PER_MINUTE_IP", min: 1, max: 10_000 }, d.sendLimitPerMinuteIp),
    sendLimitPerHourPager: int({ name: "SEND_LIMIT_PER_HOUR_PAGER", min: 1, max: 100_000 }, d.sendLimitPerHourPager),
    batchLimitPerMinuteIp: int({ name: "BATCH_LIMIT_PER_MINUTE_IP", min: 1, max: 10_000 }, d.batchLimitPerMinuteIp),
    createLimitPerHourIp: int({ name: "CREATE_LIMIT_PER_HOUR_IP", min: 1, max: 10_000 }, d.createLimitPerHourIp),
    trustProxyHops: int({ name: "TRUST_PROXY_HOPS", min: 0, max: 5 }, d.trustProxyHops),
    maxBodyBytes: d.maxBodyBytes,
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
