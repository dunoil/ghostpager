// Input validation for the API boundary (R1.5, R2.3, R2.4). Pure functions.

import { isValidBatchTime, isValidTimezone } from "./time.ts";
import {
  DEFAULT_BATCH_TIMES,
  MAX_BATCH_TIMES,
  MAX_MESSAGE_LENGTH,
  MAX_PAGER_NAME_LENGTH,
  MIN_BATCH_TIMES,
} from "./types.ts";

/** A field-level validation error. The API turns it into HTTP 400. */
export interface ValidationError {
  field: string;
  code: string;
  message: string;
}

export type Validated<T> = { ok: true; value: T } | { ok: false; error: ValidationError };

export interface CreatePagerInput {
  name: string;
  timezone: string;
  batchTimes: string[];
}

export interface SendInput {
  body: string;
  urgent: boolean;
}

/** Timezone used when the request names none. */
export const FALLBACK_TIMEZONE = "UTC";

function fail(field: string, code: string, message: string): { ok: false; error: ValidationError } {
  return { ok: false, error: { field, code, message } };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Number of characters as a person counts them (code points, not UTF-16 units). */
export function charCount(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

/**
 * Validate the body of POST /api/pagers. Missing fields use defaults (R1.4).
 * Unknown fields are ignored.
 */
export function validateCreatePager(input: unknown): Validated<CreatePagerInput> {
  if (input === undefined || input === null) {
    return { ok: true, value: defaults() };
  }
  if (!isRecord(input)) return fail("body", "invalid_body", "Body must be a JSON object.");

  let name = "";
  if (input["name"] !== undefined) {
    if (typeof input["name"] !== "string") return fail("name", "invalid_name", "name must be a string.");
    name = input["name"].trim();
    if (charCount(name) > MAX_PAGER_NAME_LENGTH) {
      return fail("name", "name_too_long", `name must be at most ${MAX_PAGER_NAME_LENGTH} characters.`);
    }
  }

  let timezone = FALLBACK_TIMEZONE;
  if (input["timezone"] !== undefined) {
    if (!isValidTimezone(input["timezone"])) {
      return fail("timezone", "invalid_timezone", "timezone must be an IANA timezone such as Europe/Berlin.");
    }
    timezone = input["timezone"];
  }

  let batchTimes: string[] = [...DEFAULT_BATCH_TIMES];
  if (input["batchTimes"] !== undefined) {
    const raw = input["batchTimes"];
    if (!Array.isArray(raw)) return fail("batchTimes", "invalid_batch_times", "batchTimes must be an array.");
    if (raw.length < MIN_BATCH_TIMES || raw.length > MAX_BATCH_TIMES) {
      return fail(
        "batchTimes",
        "invalid_batch_times",
        `batchTimes needs ${MIN_BATCH_TIMES} to ${MAX_BATCH_TIMES} entries.`,
      );
    }
    for (const t of raw) {
      if (!isValidBatchTime(t)) {
        return fail("batchTimes", "invalid_batch_time", "Each batch time must look like HH:MM (00:00 to 23:59).");
      }
    }
    const times = raw as string[];
    if (new Set(times).size !== times.length) {
      return fail("batchTimes", "duplicate_batch_times", "Batch times must be unique.");
    }
    batchTimes = [...times].sort();
  }

  return { ok: true, value: { name, timezone, batchTimes } };
}

function defaults(): CreatePagerInput {
  return { name: "", timezone: FALLBACK_TIMEZONE, batchTimes: [...DEFAULT_BATCH_TIMES] };
}

/** Validate the body of POST /api/pagers/:id/messages (R2.1, R2.3, R2.4). */
export function validateSend(input: unknown): Validated<SendInput> {
  if (!isRecord(input)) return fail("body", "invalid_body", "Body must be a JSON object.");

  const body = input["body"];
  if (typeof body !== "string") return fail("body", "invalid_body", "body must be a string.");
  if (body.trim() === "") return fail("body", "empty_message", "Message must not be empty.");
  if (charCount(body) > MAX_MESSAGE_LENGTH) {
    return fail("body", "message_too_long", `Message must be at most ${MAX_MESSAGE_LENGTH} characters.`);
  }

  const urgent = input["urgent"];
  if (urgent !== undefined && typeof urgent !== "boolean") {
    return fail("urgent", "invalid_urgent", "urgent must be true or false.");
  }
  return { ok: true, value: { body, urgent: urgent === true } };
}
