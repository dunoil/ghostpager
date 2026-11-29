// Pure helpers for the LCD screen. No DOM, no clock: everything takes its inputs,
// so tests do not depend on real time or the machine timezone.

/** Characters per LCD line. The screen is small on purpose. */
export const LCD_COLUMNS = 24;

/** "HH:MM:SS" for a duration in milliseconds. Negative values show as zero. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(h)}:${two(m)}:${two(s)}`;
}

/** Spoken form of a duration, for screen readers, for example "2 hours 5 minutes". */
export function describeDuration(ms: number): string {
  const totalMin = Math.max(0, Math.ceil(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? "hour" : "hours"}`);
  if (m > 0 || h === 0) parts.push(`${m} ${m === 1 ? "minute" : "minutes"}`);
  return parts.join(" ");
}

/** "HH:MM" of an ISO instant in the pager timezone (R7.5). */
export function formatPagerTime(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/** "YYYY-MM-DD" of an ISO instant in the pager timezone. */
export function formatPagerDay(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "YYYY-MM-DD HH:MM" in pager time. */
export function formatPagerStamp(iso: string, timeZone: string): string {
  return `${formatPagerDay(iso, timeZone)} ${formatPagerTime(iso, timeZone)}`;
}

/** LCD text is uppercase pixel font (product.md). */
export function lcdText(text: string): string {
  return text.toUpperCase();
}

/** Cut a line to the LCD width, ending with a dot when it was shortened. */
export function fitLine(text: string, columns: number = LCD_COLUMNS): string {
  const t = lcdText(text).replace(/\s+/g, " ").trim();
  return t.length <= columns ? t : `${t.slice(0, Math.max(0, columns - 1))}.`;
}

/**
 * Break a message into LCD lines of at most `columns` characters.
 * Long words are split. Newlines count as spaces.
 */
export function wrapLcd(text: string, columns: number = LCD_COLUMNS): string[] {
  const words = lcdText(text).split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let line = "";
  for (let word of words) {
    while (word.length > columns) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(word.slice(0, columns));
      word = word.slice(columns);
    }
    if (line === "") line = word;
    else if (line.length + 1 + word.length <= columns) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export interface QueueView {
  queuedCount: number;
  nextBatchAt: string;
  timezone: string;
}

/** The idle LCD lines. They show only a count and a time, never queued text (R3.5). */
export function queueLines(view: QueueView, remainingMs: number): string[] {
  const label = view.queuedCount === 1 ? "MESSAGE" : "MESSAGES";
  return [
    fitLine(`${view.queuedCount} ${label} WAITING`),
    fitLine(`NEXT BATCH ${formatPagerTime(view.nextBatchAt, view.timezone)}`),
    fitLine(`IN ${formatCountdown(remainingMs)}`),
  ];
}

/** Text for the status line after a send: it makes clear nothing shows live (R3.1). */
export function sentNotice(
  result: { deliveredNow: boolean; urgentAccepted: boolean; queuedForAt: string | null },
  asked: { urgent: boolean },
  timeZone: string,
): string {
  if (result.deliveredNow) return "Urgent message delivered now. It was the one urgent message for today.";
  const when = result.queuedForAt ? formatPagerTime(result.queuedForAt, timeZone) : "the next batch";
  const base = `Sent. It is NOT on the pager yet. It waits for the ${when} batch.`;
  return asked.urgent && !result.urgentAccepted
    ? `${base} Urgent was already used today, so it was queued like a normal message.`
    : base;
}

/** Ids in `current` that are not in `seen`, in order. Used to decide when to beep (R7.2). */
export function newIds(seen: ReadonlySet<string>, current: readonly string[]): string[] {
  return current.filter((id) => !seen.has(id));
}

export interface DeliveredLike {
  id: string;
  batch: string;
  seq: number;
}

/** Group delivered messages by batch, newest batch last, messages in seq order. */
export function groupByBatch<T extends DeliveredLike>(items: readonly T[]): { batch: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const g = groups.get(item.batch);
    if (g) g.push(item);
    else groups.set(item.batch, [item]);
  }
  return [...groups.entries()].map(([batch, list]) => ({
    batch,
    items: [...list].sort((a, b) => a.seq - b.seq),
  }));
}
