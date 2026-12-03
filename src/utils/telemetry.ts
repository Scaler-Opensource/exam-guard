// Everything that happens in the proctoring flow (SDK callbacks, step changes, camera and identity errors), sent in
// batches as desktop_client events to the proctoring events endpoint, which stores them in ClickHouse. Candidates
// can't open a console, so this is how a failure on their machine is traced afterwards.
// Error names and messages, device facts and step changes only: never images, tokens or typed text.

export interface TelemetryEvent {
  type: 'desktop_client';
  name: string;
  data: Record<string, unknown>;
}

const FLUSH_MS = 5000;
const MAX_QUEUE = 200; // the newest are kept: they are closest to whatever went wrong
const BATCH = 50;
const KEEPALIVE_BYTES = 60_000; // browsers refuse keepalive bodies over 64 KB in flight
const MAX_DELAY_MS = 60_000; // backoff while the endpoint is down or blocked
const REPEAT_MS = 60_000; // the same event with the same details within a minute is sent once
const CAPS = { name: 100, message: 300, stack: 1000, text: 300 };

let config: { baseUrl: string; endpoint?: string } | null = null;
let queue: TelemetryEvent[] = [];
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;
let delay = FLUSH_MS;
const last = new Map<string, { key: string; at: number }>();

const token = (): string | undefined => (window as any).PROCTORING_SESSION_TOKEN || undefined;

export const describeError = (error: any) => ({
  name: String(error?.name ?? 'Error').slice(0, CAPS.name),
  message: String(error?.message ?? error ?? '').slice(0, CAPS.message),
  stack: String(error?.stack ?? '').slice(0, CAPS.stack),
});

const isError = (value: any) => value instanceof Error
  || (typeof DOMException !== 'undefined' && value instanceof DOMException)
  || (value && typeof value === 'object' && typeof value.name === 'string' && typeof value.message === 'string');

const plain = (value: any, depth: number): unknown => {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, CAPS.text);
  if (isError(value)) return describeError(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof Blob !== 'undefined' && value instanceof Blob) return { blob: value.size };
  if (typeof value !== 'object' || depth > 2) return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => plain(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).slice(0, 30).map(([k, v]) => [k, plain(v, depth + 1)]).filter(([, v]) => v !== undefined),
  );
};

// What an event carries: a string becomes {code}, an error {error}, an object its JSON-safe fields.
export const details = (value: unknown): Record<string, unknown> => {
  if (value === undefined) return {};
  if (typeof value === 'string') return { code: value.slice(0, CAPS.text) };
  if (isError(value)) return { error: describeError(value) };
  const result = plain(value, 0);
  return result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : { value: result };
};

const schedule = () => {
  if (!timer && queue.length) timer = setTimeout(() => { flush(); }, delay);
};

export const flush = async (): Promise<void> => {
  if (timer) clearTimeout(timer); // a flush on pagehide replaces the pending one
  timer = null;
  if (sending || !queue.length) return;
  const sessionToken = token();
  if (!config?.baseUrl || !sessionToken) {
    schedule(); // before the session starts there is no token yet: held until there is
    return;
  }
  const events = queue.splice(0, BATCH);
  sending = true;
  try {
    const body = JSON.stringify({ token: sessionToken, events });
    const response = await fetch(new URL(config.endpoint || 'api/v1/proctoring/events', config.baseUrl).toString(), {
      method: 'POST',
      keepalive: body.length < KEEPALIVE_BYTES,
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    delay = FLUSH_MS;
  } catch {
    queue = [...events, ...queue].slice(-MAX_QUEUE); // retried on the next flush
    delay = Math.min(delay * 2, MAX_DELAY_MS);
  } finally {
    sending = false;
    schedule();
  }
};

// Never throws: it runs inside the SDK's callbacks and the browser's event handlers, and a telemetry fault must not
// reach the test.
export const track = (name: string, value?: unknown): void => {
  try {
    record(name, value);
  } catch {
    // dropped
  }
};

const record = (name: string, value?: unknown): void => {
  const data = details(value);
  const key = JSON.stringify(data);
  const now = Date.now();
  const previous = last.get(name);
  if (previous && previous.key === key && now - previous.at < REPEAT_MS) return;
  last.set(name, { key, at: now });
  queue.push({ type: 'desktop_client', name: `diag_${name}`, data: { ...data, at: new Date(now).toISOString(), seq: seq++ } });
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  schedule();
};

export const deviceFacts = () => {
  const nav = navigator as any;
  return {
    userAgent: nav.userAgent,
    platform: nav.userAgentData?.platform ?? nav.platform,
    language: nav.language,
    cpus: nav.hardwareConcurrency,
    memoryGb: nav.deviceMemory,
    screen: `${window.screen?.width}x${window.screen?.height}@${window.devicePixelRatio}`,
    online: nav.onLine,
    connection: nav.connection?.effectiveType,
  };
};

export const configureTelemetry = (options: { baseUrl: string; endpoint?: string }): void => {
  const first = !config;
  config = options;
  if (!first) return;
  track('device', deviceFacts());
  window.addEventListener('pagehide', () => { flush(); });
};

export const resetTelemetryForTests = (): void => {
  config = null;
  queue = [];
  seq = 0;
  sending = false;
  delay = FLUSH_MS;
  last.clear();
  if (timer) clearTimeout(timer);
  timer = null;
};

export const pendingForTests = (): TelemetryEvent[] => queue;
