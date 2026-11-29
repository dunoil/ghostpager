// Small typed client for the JSON API (design section 4).

export interface PagerInfo {
  id: string;
  name: string;
  timezone: string;
  batchTimes: string[];
  createdAt: string;
}

export interface DeliveredMessage {
  id: string;
  seq: number;
  body: string;
  sentAt: string;
  deliveredAt: string;
  urgent: boolean;
  batch: string;
}

export interface PagerState {
  pager: PagerInfo;
  now: string;
  queuedCount: number;
  nextBatchAt: string;
  nextBatchKey: string;
  urgentAvailable: boolean;
  delivered: DeliveredMessage[];
}

export interface SendResult {
  messageId: string;
  queuedFor: string | null;
  queuedForAt: string | null;
  deliveredNow: boolean;
  urgentAccepted: boolean;
  urgentAvailable: boolean;
}

export interface DigestItem {
  messageId: string;
  sentAt: string;
  deliveredAt: string;
  body: string;
  urgent: boolean;
}

export interface DigestView {
  batchKey: string;
  generatedAt: string;
  count: number;
  urgentCount: number;
  items: DigestItem[];
  headline: string;
}

export interface DailyTotal {
  day: string;
  count: number;
  urgentCount: number;
}

export interface DigestList {
  digests: DigestView[];
  dailyTotals: DailyTotal[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | undefined;

  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export type Fetch = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface Api {
  createPager(input: { name?: string; timezone?: string; batchTimes?: string[] }): Promise<{ id: string; link: string; pager: PagerInfo }>;
  getPager(id: string): Promise<PagerState>;
  send(id: string, input: { body: string; urgent: boolean }): Promise<SendResult>;
  triggerBatch(id: string): Promise<{ fired: string[] }>;
  listDigests(id: string): Promise<DigestList>;
}

export function createApiClient(doFetch: Fetch): Api {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const init: { method: string; headers?: Record<string, string>; body?: string } = { method };
    if (body !== undefined) {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await doFetch(path, init);
    } catch {
      throw new ApiError(0, "network", "Cannot reach the server. Check your connection.");
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const e = (data as { error?: { code?: string; message?: string; field?: string } } | null)?.error;
      throw new ApiError(res.status, e?.code ?? "error", e?.message ?? `Request failed (${res.status}).`, e?.field);
    }
    return data as T;
  }

  const enc = encodeURIComponent;
  return {
    createPager: (input) => call("POST", "/api/pagers", input),
    getPager: (id) => call("GET", `/api/pagers/${enc(id)}`),
    send: (id, input) => call("POST", `/api/pagers/${enc(id)}/messages`, input),
    triggerBatch: (id) => call("POST", `/api/pagers/${enc(id)}/batch`),
    listDigests: (id) => call("GET", `/api/pagers/${enc(id)}/digests`),
  };
}
