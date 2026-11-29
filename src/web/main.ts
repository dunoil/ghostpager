// GhostPager single-page app (R1, R2, R3, R6, R7).
// All text from the server is written with textContent, never innerHTML (R2.5).

import { ApiError, createApiClient } from "./api.ts";
import type { Api, DeliveredMessage, DigestList, PagerState } from "./api.ts";
import { browserAudio, createBeeper } from "./beep.ts";
import type { Beeper } from "./beep.ts";
import {
  describeDuration,
  fitLine,
  formatPagerStamp,
  formatPagerTime,
  newIds,
  queueLines,
  sentNotice,
  wrapLcd,
} from "./lcd.ts";
import { applyTheme, initTheme, saveTheme, toggleTheme } from "./theme.ts";
import type { Theme } from "./theme.ts";

const POLL_MS = 10_000;
const MAX_LENGTH = 500;
const DEFAULT_TIMES = "08:00, 13:00, 18:00";

type Child = Node | string | null;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c !== null) el.append(c);
  return el;
}

const api: Api = createApiClient((input, init) => fetch(input, init));
const beeper: Beeper = createBeeper(() => browserAudio());
let theme: Theme = initTheme();

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app");
const app: HTMLElement = root;

/** Stops timers of the view that is being replaced. */
let teardown: (() => void) | null = null;

// ---------------------------------------------------------------------------
// Shared chrome: wordmark, theme and mute buttons
// ---------------------------------------------------------------------------

function header(): { el: HTMLElement; muteButton: HTMLButtonElement } {
  const home = h("a", { class: "wordmark", href: "/", "aria-label": "GhostPager home" }, "GHOST", h("span", {}, "PAGER"));
  home.addEventListener("click", (e) => {
    e.preventDefault();
    go("/");
  });

  const themeButton = h("button", { type: "button", class: "chip", "aria-pressed": String(theme === "dark") });
  const renderTheme = (): void => {
    themeButton.textContent = theme === "dark" ? "THEME: DARK" : "THEME: LIGHT";
    themeButton.setAttribute("aria-pressed", String(theme === "dark"));
    themeButton.setAttribute("aria-label", `Dark theme, currently ${theme === "dark" ? "on" : "off"}. Press to switch.`);
  };
  renderTheme();
  themeButton.addEventListener("click", () => {
    theme = applyTheme(toggleTheme(theme));
    saveTheme(theme);
    renderTheme();
  });

  const muteButton = h("button", { type: "button", class: "chip" });
  const renderMute = (): void => {
    muteButton.textContent = beeper.muted ? "BEEP: OFF" : "BEEP: ON";
    muteButton.setAttribute("aria-pressed", String(beeper.muted));
    muteButton.setAttribute("aria-label", beeper.muted ? "Beep is muted. Press to unmute." : "Beep is on. Press to mute.");
  };
  renderMute();
  muteButton.addEventListener("click", () => {
    beeper.unlock(); // a click is a user gesture (R7.6)
    beeper.setMuted(!beeper.muted);
    renderMute();
  });

  const el = h("header", { class: "top" }, home, h("div", { class: "chips" }, muteButton, themeButton));
  return { el, muteButton };
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function go(path: string): void {
  history.pushState(null, "", path);
  render();
}

function render(): void {
  teardown?.();
  teardown = null;
  app.replaceChildren();
  const match = /^\/p\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname);
  if (match?.[1]) renderPager(match[1]);
  else renderCreate();
  document.getElementById("main")?.focus();
}

window.addEventListener("popstate", render);

// ---------------------------------------------------------------------------
// Create view (R1)
// ---------------------------------------------------------------------------

/** The next default batch time (18:00) from a given moment, local time. */
function nextDefaultBatch(from: Date): Date {
  const d = new Date(from.getTime());
  d.setHours(18, 0, 0, 0);
  if (d.getTime() <= from.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

/** "IN 04:12:33" for a remaining duration in milliseconds. */
function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `IN ${h}:${m}:${s}`;
}

/** Static preview of a pager device on the landing page. No live data, but the
 * countdown ticks toward the next default batch time (18:00 local). */
function landingPreview(): HTMLElement {
  const countdown = h("div", { class: "lcd-line lcd-countdown", id: "preview-countdown" }, formatCountdown(nextDefaultBatch(new Date()).getTime() - Date.now()));
  return h(
    "figure",
    { class: "preview" },
    h(
      "div",
      { class: "pager", role: "img", "aria-label": "Preview of a GhostPager device: 2 messages waiting, next batch at 18:00" },
      h("div", { class: "pager-brand" }, "GHOSTPAGER"),
      h(
        "div",
        { class: "lcd", "aria-hidden": "true" },
        h(
          "div",
          { class: "lcd-status" },
          h("div", { class: "lcd-line" }, "2 MESSAGES WAITING"),
          h("div", { class: "lcd-line" }, "NEXT BATCH 18:00"),
          countdown,
        ),
        h("hr", { class: "lcd-rule" }),
        h(
          "div",
          { class: "lcd-message" },
          h("div", { class: "lcd-line" }, "NOTHING DELIVERED YET."),
          h("div", { class: "lcd-line" }, "SENT MESSAGES WAIT"),
          h("div", { class: "lcd-line" }, "FOR THE NEXT BATCH."),
        ),
      ),
      h(
        "div",
        { class: "keys", "aria-hidden": "true" },
        h("button", { type: "button", class: "key", disabled: "", tabindex: "-1" }, "◀ PREV"),
        h("button", { type: "button", class: "key", disabled: "", tabindex: "-1" }, "DIGEST"),
        h("button", { type: "button", class: "key", disabled: "", tabindex: "-1" }, "NEXT ▶"),
      ),
    ),
    h("figcaption", { class: "hint" }, "A pager, waiting for its next batch."),
  );
}

function renderCreate(): void {
  document.title = "GhostPager";
  const { el } = header();

  const zone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  })();

  const error = h("p", { class: "error", role: "alert", id: "create-error" });
  const name = h("input", { id: "pager-name", name: "name", type: "text", maxlength: "40", autocomplete: "off" });
  const tz = h("input", { id: "pager-tz", name: "timezone", type: "text", value: zone, autocomplete: "off", spellcheck: "false" });
  const times = h("input", { id: "pager-times", name: "batchTimes", type: "text", value: DEFAULT_TIMES, autocomplete: "off", spellcheck: "false" });
  const submit = h("button", { type: "submit", class: "key key-primary" }, "CREATE PAGER");

  const form = h(
    "form",
    { class: "card", novalidate: "" },
    h("h2", { id: "create-title" }, "Get a pager"),
    h("p", { class: "hint" }, "No account. You get a link. Anyone with the link can send you messages."),
    h("label", { for: "pager-name" }, "Name (optional)"),
    name,
    h("label", { for: "pager-tz" }, "Timezone (pager time)"),
    tz,
    h("label", { for: "pager-times" }, "Batch times, 1 to 6, HH:MM, comma separated"),
    times,
    error,
    submit,
  );
  form.setAttribute("aria-labelledby", "create-title");

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    beeper.unlock();
    error.textContent = "";
    submit.disabled = true;
    const batchTimes = times.value.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
    const input: { name?: string; timezone?: string; batchTimes?: string[] } = { timezone: tz.value.trim(), batchTimes };
    if (name.value.trim()) input.name = name.value.trim();
    api
      .createPager(input)
      .then((res) => go(res.link))
      .catch((err: unknown) => {
        submit.disabled = false;
        const field = err instanceof ApiError ? err.field : undefined;
        error.textContent = err instanceof Error ? err.message : "Could not create the pager.";
        const target = field === "timezone" ? tz : field === "batchTimes" ? times : field === "name" ? name : null;
        if (target) {
          target.setAttribute("aria-invalid", "true");
          target.setAttribute("aria-describedby", "create-error");
          target.focus();
        }
      });
  });

  const main = h(
    "main",
    { id: "main", tabindex: "-1" },
    h(
      "section",
      { class: "intro" },
      h("h1", {}, "Messages that wait."),
      h("p", {}, "A message you send does not show up live. It waits for the next batch, then the pager beeps."),
      h("p", { class: "hint" }, "Default batches: 08:00, 13:00, 18:00. One urgent message per day."),
      landingPreview(),
    ),
    form,
  );
  app.append(el, main);

  // Keep the preview countdown ticking toward the next default batch.
  const previewTimer = window.setInterval(() => {
    const node = document.getElementById("preview-countdown");
    if (node) node.textContent = formatCountdown(nextDefaultBatch(new Date()).getTime() - Date.now());
  }, 1000);
  teardown = () => window.clearInterval(previewTimer);
}

// ---------------------------------------------------------------------------
// Pager view (R2, R3, R6, R7)
// ---------------------------------------------------------------------------

function renderPager(id: string): void {
  const { el } = header();

  const statusLines = [h("div", { class: "lcd-line" }), h("div", { class: "lcd-line" }), h("div", { class: "lcd-line lcd-countdown", "aria-hidden": "true" })];
  const messageBox = h("div", { class: "lcd-message", "aria-hidden": "true" });
  const lcd = h(
    "div",
    { class: "lcd", role: "region", "aria-label": "Pager screen" },
    h("div", { class: "lcd-status", "aria-hidden": "true" }, ...statusLines),
    h("hr", { class: "lcd-rule", "aria-hidden": "true" }),
    messageBox,
  );

  // Screen reader text. Only changes on events, not every second.
  const live = h("p", { class: "sr-only", role: "status", "aria-live": "polite" });
  const summary = h("p", { class: "sr-only", id: "pager-summary" });
  lcd.setAttribute("aria-describedby", "pager-summary");

  const prev = h("button", { type: "button", class: "key", "aria-label": "Previous message" }, "\u25C0 PREV");
  const next = h("button", { type: "button", class: "key", "aria-label": "Next message" }, "NEXT \u25B6");
  const digestButton = h("button", { type: "button", class: "key", "aria-expanded": "false", "aria-controls": "digest-panel" }, "DIGEST");

  const notice = h("p", { class: "notice", role: "status", "aria-live": "polite" });
  const field = h("textarea", { id: "msg-body", name: "body", rows: "3", maxlength: String(MAX_LENGTH), "aria-describedby": "msg-count msg-rule" });
  const count = h("span", { id: "msg-count", class: "count" }, `0/${MAX_LENGTH}`);
  const urgent = h("input", { type: "checkbox", id: "msg-urgent", name: "urgent" });
  const urgentNote = h("span", { id: "urgent-note", class: "hint" });
  const sendError = h("p", { class: "error", role: "alert" });
  const sendButton = h("button", { type: "submit", class: "key key-primary" }, "SEND");
  const form = h(
    "form",
    { class: "card", novalidate: "", "aria-labelledby": "send-title" },
    h("h2", { id: "send-title" }, "Send a message"),
    h("p", { id: "msg-rule", class: "rule" }, "It will NOT appear live. It waits for the next batch."),
    h("label", { for: "msg-body" }, "Message (plain text, 1 to 500 characters)"),
    field,
    count,
    h("div", { class: "row" }, urgent, h("label", { for: "msg-urgent", class: "inline" }, "Urgent"), urgentNote),
    sendError,
    sendButton,
    notice,
  );
  urgent.setAttribute("aria-describedby", "urgent-note");

  const linkInput = h("input", { id: "pager-link", type: "text", readonly: "", value: `${location.origin}/p/${id}`, "aria-label": "Pager link" });
  const copyButton = h("button", { type: "button", class: "chip" }, "COPY LINK");
  const linkRow = h("div", { class: "card link-row" }, h("label", { for: "pager-link" }, "Share this link to get messages"), h("div", { class: "row" }, linkInput, copyButton));

  const digestPanel = h("section", { id: "digest-panel", class: "card", hidden: "", "aria-labelledby": "digest-title" }, h("h2", { id: "digest-title" }, "Daily digest"));
  const loadError = h("p", { class: "error", role: "alert" });

  const device = h(
    "div",
    { class: "pager", role: "group", "aria-label": "GhostPager device" },
    h("div", { class: "pager-brand" }, "GHOSTPAGER"),
    lcd,
    h("div", { class: "keys" }, prev, digestButton, next),
  );
  const main = h("main", { id: "main", tabindex: "-1" }, loadError, device, summary, live, form, linkRow, digestPanel);
  app.append(el, main);

  // ---- state ----
  let state: PagerState | null = null;
  let offsetMs = 0; // server time minus browser time
  let shown = -1; // index into delivered, -1 = newest
  let seen: Set<string> | null = null; // null until the first load, so we never beep on load
  let triggering = false;
  let retryOnPoll = false;
  let pendingTrigger = false; // a batch time passed and the trigger has not run yet
  let digestOpen = false;
  let stopped = false;

  const delivered = (): DeliveredMessage[] => [...(state?.delivered ?? [])].sort((a, b) => a.seq - b.seq);
  const serverNow = (): number => Date.now() + offsetMs;

  function drawStatus(): void {
    if (!state) return;
    const remaining = Date.parse(state.nextBatchAt) - serverNow();
    const lines = queueLines({ queuedCount: state.queuedCount, nextBatchAt: state.nextBatchAt, timezone: state.pager.timezone }, remaining);
    statusLines.forEach((node, i) => {
      node.textContent = lines[i] ?? "";
    });
  }

  function drawMessage(): void {
    if (!state) return;
    const list = delivered();
    messageBox.replaceChildren();
    if (list.length === 0) {
      for (const line of ["NOTHING DELIVERED YET.", "SENT MESSAGES WAIT", "FOR THE NEXT BATCH."]) messageBox.append(h("div", { class: "lcd-line" }, line));
      prev.disabled = true;
      next.disabled = true;
      return;
    }
    const index = shown < 0 || shown >= list.length ? list.length - 1 : shown;
    const m = list[index] as DeliveredMessage;
    const tz = state.pager.timezone;
    messageBox.append(
      h("div", { class: "lcd-line lcd-meta" }, fitLine(`${index + 1}/${list.length} ${formatPagerTime(m.deliveredAt, tz)}${m.urgent ? " URGENT" : ""}`)),
    );
    for (const line of wrapLcd(m.body).slice(0, 8)) messageBox.append(h("div", { class: "lcd-line" }, line));
    prev.disabled = index === 0;
    next.disabled = index === list.length - 1;
  }

  function drawSummary(): void {
    if (!state) return;
    const remaining = Date.parse(state.nextBatchAt) - serverNow();
    const n = state.queuedCount;
    summary.textContent = `${n} ${n === 1 ? "message" : "messages"} waiting. Next batch at ${formatPagerTime(state.nextBatchAt, state.pager.timezone)} pager time, in about ${describeDuration(remaining)}.`;
  }

  function drawStatic(): void {
    if (!state) return;
    const name = state.pager.name.trim();
    document.title = `${name || "Pager"} | GhostPager`;
    urgentNote.textContent = state.urgentAvailable ? "1 urgent message per day: available." : "Urgent already used today. It would be queued.";
    drawStatus();
    drawMessage();
    drawSummary();
  }

  function apply(next: PagerState, announce: boolean): void {
    const prevKey = state?.nextBatchKey;
    const prevAt = state ? Date.parse(state.nextBatchAt) : null;
    state = next;
    offsetMs = Date.parse(next.now) - Date.now();
    // The server moves nextBatchAt past a batch time as soon as it has passed,
    // so remember that the old time went by and ask for the batch to be fired.
    if (prevAt !== null && prevAt <= serverNow()) pendingTrigger = true;
    const ids = next.delivered.map((m) => m.id);
    if (seen === null) {
      seen = new Set(ids);
    } else {
      const fresh = newIds(seen, ids);
      for (const x of ids) seen.add(x);
      if (fresh.length > 0) {
        shown = -1; // jump to the newest message
        const played = beeper.beep();
        if (announce) {
          live.textContent = `${fresh.length} new ${fresh.length === 1 ? "message" : "messages"} delivered.${played ? "" : " Beep is off or not unlocked."}`;
        }
        if (digestOpen) void loadDigest();
      }
    }
    if (prevKey !== undefined && prevKey !== next.nextBatchKey && announce) {
      live.textContent = `${live.textContent ?? ""} Next batch at ${formatPagerTime(next.nextBatchAt, next.pager.timezone)}.`.trim();
    }
    drawStatic();
  }

  async function refresh(announce = true): Promise<void> {
    try {
      const s = await api.getPager(id);
      if (stopped) return;
      loadError.textContent = "";
      apply(s, announce);
    } catch (err) {
      if (stopped) return;
      if (err instanceof ApiError && err.status === 404) {
        loadError.textContent = "This pager does not exist. Check the link.";
        device.hidden = true;
        form.hidden = true;
        linkRow.hidden = true;
        stopped = true;
        teardown?.();
        return;
      }
      loadError.textContent = "Cannot reach the pager. Retrying.";
    }
  }

  async function dueCheck(): Promise<void> {
    if (!state || triggering) return;
    if (Date.parse(state.nextBatchAt) - serverNow() <= 0) pendingTrigger = true;
    if (!pendingTrigger) return;
    triggering = true;
    pendingTrigger = false;
    try {
      await api.triggerBatch(id);
    } catch {
      retryOnPoll = true; // try again on the next poll, not every second
    } finally {
      triggering = false;
    }
    await refresh();
  }

  // ---- digest (R6) ----
  async function loadDigest(): Promise<void> {
    let data: DigestList;
    try {
      data = await api.listDigests(id);
    } catch {
      digestPanel.replaceChildren(h("h2", { id: "digest-title" }, "Daily digest"), h("p", { class: "error" }, "Could not load the digest."));
      return;
    }
    const tz = state?.pager.timezone ?? "UTC";
    const children: Child[] = [h("h2", { id: "digest-title" }, "Daily digest")];
    if (data.digests.length === 0) {
      children.push(h("p", { class: "hint" }, "Nothing delivered yet. A digest appears when a batch delivers messages."));
    }
    if (data.dailyTotals.length > 0) {
      const list = h("ul", { class: "totals", "aria-label": "Totals per day" });
      for (const t of data.dailyTotals) {
        list.append(h("li", {}, `${t.day}: ${t.count} ${t.count === 1 ? "message" : "messages"}, ${t.urgentCount} urgent`));
      }
      children.push(list);
    }
    for (const d of [...data.digests].reverse()) {
      const when = d.items[0] ? formatPagerStamp(d.items[0].deliveredAt, tz) : formatPagerStamp(d.generatedAt, tz);
      const items = h("ol", { class: "digest-items" });
      for (const item of d.items) {
        items.append(
          h(
            "li",
            {},
            h("span", { class: "meta" }, `sent ${formatPagerStamp(item.sentAt, tz)}, delivered ${formatPagerTime(item.deliveredAt, tz)}${item.urgent ? ", urgent" : ""}`),
            h("span", { class: "text" }, item.body),
          ),
        );
      }
      children.push(h("article", { class: "digest" }, h("h3", {}, `${when} pager time: ${d.headline}`), items));
    }
    digestPanel.replaceChildren(...children.filter((c): c is Node => c !== null));
    digestPanel.setAttribute("aria-labelledby", "digest-title");
  }

  digestButton.addEventListener("click", () => {
    beeper.unlock();
    digestOpen = !digestOpen;
    digestPanel.hidden = !digestOpen;
    digestButton.setAttribute("aria-expanded", String(digestOpen));
    digestButton.textContent = digestOpen ? "CLOSE" : "DIGEST";
    if (digestOpen) void loadDigest().then(() => digestPanel.scrollIntoView?.({ block: "nearest" }));
  });

  // ---- controls ----
  const step = (delta: number): void => {
    const list = delivered();
    if (list.length === 0) return;
    const current = shown < 0 || shown >= list.length ? list.length - 1 : shown;
    shown = Math.min(list.length - 1, Math.max(0, current + delta));
    drawMessage();
  };
  prev.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));

  copyButton.addEventListener("click", () => {
    beeper.unlock();
    linkInput.select();
    const done = (ok: boolean): void => {
      copyButton.textContent = ok ? "COPIED" : "PRESS CTRL+C";
      setTimeout(() => {
        copyButton.textContent = "COPY LINK";
      }, 2000);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(linkInput.value).then(() => done(true), () => done(false));
    else done(false);
  });

  field.addEventListener("input", () => {
    count.textContent = `${field.value.length}/${MAX_LENGTH}`;
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    beeper.unlock(); // user gesture (R7.6)
    sendError.textContent = "";
    notice.textContent = "";
    field.removeAttribute("aria-invalid");
    const body = field.value;
    if (body.trim().length === 0) {
      sendError.textContent = "Write a message first.";
      field.setAttribute("aria-invalid", "true");
      field.focus();
      return;
    }
    if (body.length > MAX_LENGTH) {
      sendError.textContent = `Too long. Use at most ${MAX_LENGTH} characters.`;
      field.setAttribute("aria-invalid", "true");
      field.focus();
      return;
    }
    sendButton.disabled = true;
    const asked = { urgent: urgent.checked };
    api
      .send(id, { body, urgent: asked.urgent })
      .then((r) => {
        field.value = "";
        count.textContent = `0/${MAX_LENGTH}`;
        urgent.checked = false;
        notice.textContent = sentNotice(r, asked, state?.pager.timezone ?? "UTC");
        return refresh();
      })
      .catch((err: unknown) => {
        sendError.textContent = err instanceof Error ? err.message : "Could not send.";
        if (err instanceof ApiError && err.field === "body") field.setAttribute("aria-invalid", "true");
      })
      .finally(() => {
        sendButton.disabled = false;
      });
  });

  // ---- timers ----
  const tick = setInterval(() => {
    drawStatus();
    void dueCheck();
  }, 1000);
  const poll = setInterval(() => {
    if (retryOnPoll) {
      retryOnPoll = false;
      pendingTrigger = true;
    }
    void refresh().then(() => dueCheck());
  }, POLL_MS);
  const speak = setInterval(drawSummary, 60_000);
  teardown = () => {
    stopped = true;
    clearInterval(tick);
    clearInterval(poll);
    clearInterval(speak);
  };

  digestPanel.hidden = true;
  drawMessage();
  void refresh(false);
}

render();
