// Time zone helpers. All zone math goes through Intl.DateTimeFormat, never
// manual offset tables (steering/tech.md). Pure: no clock access.
// See design.md section 5.

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const BATCH_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// IANA names look like "Europe/Berlin", "UTC" or "America/Argentina/Buenos_Aires".
const IANA_SHAPE_RE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True when the name is an IANA timezone the runtime knows (R1.5). */
export function isValidTimezone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || !IANA_SHAPE_RE.test(timeZone)) return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** True for "HH:MM" with 00 to 23 and 00 to 59. */
export function isValidBatchTime(value: unknown): value is string {
  return typeof value === "string" && BATCH_TIME_RE.test(value);
}

/** Wall clock parts of an instant in a timezone. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const out: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out["year"] as number,
    month: out["month"] as number,
    day: out["day"] as number,
    hour: out["hour"] as number,
    minute: out["minute"] as number,
    second: out["second"] as number,
  };
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** "YYYY-MM-DD" of an instant in a timezone. */
export function localDay(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** The wall clock of an instant, read as if it were UTC, in milliseconds. */
function wallAsUtcMs(instantMs: number, timeZone: string): number {
  const p = localParts(new Date(instantMs), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Offset of the zone from UTC at an instant, in ms. Positive east of UTC. */
export function offsetMs(instantMs: number, timeZone: string): number {
  const whole = Math.floor(instantMs / 1000) * 1000;
  return wallAsUtcMs(whole, timeZone) - whole;
}

/** Add whole calendar days to a "YYYY-MM-DD" string. Pure calendar math. */
export function addDays(day: string, days: number): string {
  const m = DAY_RE.exec(day);
  if (!m) throw new RangeError(`Invalid day: ${day}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * The UTC instant of a wall time on a local day (R3.4).
 * - A time that does not exist (DST gap) maps to the first valid instant after
 *   the gap.
 * - A time that happens twice (DST overlap) maps to its first occurrence.
 */
export function batchInstant(day: string, time: string, timeZone: string): Date {
  const d = DAY_RE.exec(day);
  const t = BATCH_TIME_RE.exec(time);
  if (!d || !t) throw new RangeError(`Invalid batch slot: ${day} ${time}`);
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));

  // Offsets a day before and after bracket any transition near the wall time.
  const oBefore = offsetMs(wall - 86_400_000, timeZone);
  const oAfter = offsetMs(wall + 86_400_000, timeZone);
  const candidates = [...new Set([wall - oBefore, wall - oAfter])].sort((a, b) => a - b);
  const valid = candidates.filter((c) => wallAsUtcMs(c, timeZone) === wall);
  if (valid.length > 0) return new Date(valid[0] as number);

  // Gap: find the first instant where the offset changes.
  let lo = wall - oAfter;
  let hi = wall - oBefore;
  if (lo > hi) [lo, hi] = [hi, lo];
  const loOffset = offsetMs(lo, timeZone);
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (offsetMs(mid, timeZone) === loOffset) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

/** Batch key "YYYY-MM-DDTHH:MM" for a local day and time. */
export function batchKey(day: string, time: string): string {
  return `${day}T${time}`;
}

/** Split a batch key into its day and time, or null if it is not one. */
export function parseBatchKey(key: string): { day: string; time: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(key);
  if (!m) return null;
  const day = m[1] as string;
  const time = m[2] as string;
  return DAY_RE.test(day) && BATCH_TIME_RE.test(time) ? { day, time } : null;
}
