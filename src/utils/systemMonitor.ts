// The candidate's PC and browser state through the test, recorded as telemetry (utils/telemetry): every change the
// browser reports, and a heartbeat each minute, so any failure can be lined up with what changed on the machine.
// Covers every module at once by hooking the browser APIs they all use: camera, microphone and screen streams
// (getUserMedia, getDisplayMedia), devices, permissions, network, battery, CPU pressure, screens and monitors,
// focus and visibility, memory, script errors, and failed requests to the proctoring service or S3.
import { describeError, track } from './telemetry';
import { mediaApiIntegrity, trackIntegrity } from './mediaIntegrity';

const HEARTBEAT_MS = 60_000;
const SLOW_REQUEST_MS = 5000;

let started = false;
const live = new Set<MediaStreamTrack>();

const nav = () => navigator as any;

const trackFacts = (track_: MediaStreamTrack) => {
  const settings = (track_.getSettings?.() ?? {}) as any;
  return {
    kind: track_.kind,
    label: track_.label,
    state: track_.readyState,
    muted: track_.muted,
    enabled: track_.enabled,
    size: settings.width ? `${settings.width}x${settings.height}@${Math.round(settings.frameRate ?? 0)}` : undefined,
    surface: settings.displaySurface,
    deviceId: settings.deviceId,
    ...trackIntegrity(track_),
  };
};

const connection = () => {
  const c = nav().connection;
  return c ? { type: c.type, effectiveType: c.effectiveType, downlinkMbps: c.downlink, rttMs: c.rtt, saveData: c.saveData } : undefined;
};

const memory = () => {
  const m = (performance as any).memory;
  return m ? { usedMb: Math.round(m.usedJSHeapSize / 1e6), limitMb: Math.round(m.jsHeapSizeLimit / 1e6) } : undefined;
};

const screens = () => ({
  size: `${window.screen.width}x${window.screen.height}`,
  available: `${window.screen.availWidth}x${window.screen.availHeight}`,
  window: `${window.innerWidth}x${window.innerHeight}`,
  pixelRatio: window.devicePixelRatio,
  extended: (window.screen as any).isExtended, // more than one monitor (Chrome)
  orientation: window.screen.orientation?.type,
});

const page = () => ({
  visibility: document.visibilityState,
  focused: document.hasFocus(),
  fullscreen: Boolean(document.fullscreenElement),
  online: nav().onLine,
});

// Every stream any module opens is followed until it ends: what it is, and every mute, unmute and end.
const watchStream = (source: string, stream: MediaStream) => {
  stream.getTracks().forEach((t) => {
    live.add(t);
    track(`${source}_track_started`, trackFacts(t));
    ['mute', 'unmute', 'ended'].forEach((event) => t.addEventListener(event, () => {
      if (event === 'ended') live.delete(t);
      track(`${source}_track_${event}`, trackFacts(t));
    }));
  });
};

const constraintFacts = (constraints: any) => ({
  video: Boolean(constraints?.video),
  audio: Boolean(constraints?.audio),
  deviceId: constraints?.video?.deviceId?.exact ?? constraints?.video?.deviceId ?? undefined,
});

const hookMedia = () => {
  const media = navigator.mediaDevices as any;
  if (!media) return;
  (['getUserMedia', 'getDisplayMedia'] as const).forEach((method) => {
    const original = media[method]?.bind(media);
    if (!original) return;
    const source = method === 'getUserMedia' ? 'media' : 'screen';
    media[method] = async (constraints?: any) => {
      try {
        const stream = await original(constraints);
        try {
          watchStream(source, stream);
        } catch {
          // the stream is the module's; telemetry never stands in its way
        }
        return stream;
      } catch (error) {
        track(`${source}_request_failed`, { constraints: constraintFacts(constraints), error: describeError(error) });
        throw error;
      }
    };
  });
  const devices = async () => {
    const list: MediaDeviceInfo[] = await media.enumerateDevices().catch(() => []);
    const of = (kind: string) => list.filter((d) => d.kind === kind).map((d) => d.label || '(no permission yet)');
    return { cameras: of('videoinput'), microphones: of('audioinput'), speakers: of('audiooutput') };
  };
  devices().then((facts) => track('devices', facts));
  media.addEventListener?.('devicechange', async () => track('devices_changed', await devices()));
};

const hookPermissions = () => {
  ['camera', 'microphone', 'notifications'].forEach(async (name) => {
    try {
      const status = await navigator.permissions.query({ name: name as PermissionName });
      track(`permission_${name}`, { state: status.state });
      status.addEventListener('change', () => track(`permission_${name}`, { state: status.state, changed: true }));
    } catch {
      // not queryable in this browser
    }
  });
};

// Only requests to the proctoring service and S3: never the host page's own traffic. Paths only, no query strings.
const hookFetch = (baseUrl: string) => {
  const original = window.fetch?.bind(window);
  if (!original) return;
  const ours = (url: string) => (baseUrl && url.startsWith(baseUrl)) || /\.amazonaws\.com\//.test(url);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = '';
    try {
      url = typeof input === 'string' ? input : (input as any).url ?? String(input);
    } catch {
      return original(input, init);
    }
    if (!ours(url) || url.includes('/proctoring/events')) return original(input, init);
    const started_ = Date.now();
    const facts = () => ({ method: init?.method ?? 'GET', path: url.split('?')[0].replace(baseUrl, ''), ms: Date.now() - started_ });
    try {
      const response = await original(input, init);
      if (!response.ok) track('request_failed', { ...facts(), status: response.status });
      else if (Date.now() - started_ > SLOW_REQUEST_MS) track('request_slow', { ...facts(), status: response.status });
      return response;
    } catch (error) {
      track('request_failed', { ...facts(), error: describeError(error) });
      throw error;
    }
  };
};

const hookBattery = async () => {
  try {
    const battery = await nav().getBattery?.();
    if (!battery) return;
    const facts = () => ({ level: Math.round(battery.level * 100), charging: battery.charging });
    track('battery', facts());
    battery.addEventListener('chargingchange', () => track('battery', facts()));
    battery.addEventListener('levelchange', () => {
      if (Math.round(battery.level * 100) % 10 === 0) track('battery', facts()); // every 10%
    });
  } catch {
    // no Battery API (Firefox, Safari)
  }
};

const hookCpuPressure = () => {
  const Observer = (window as any).PressureObserver;
  if (!Observer) return;
  try {
    const observer = new Observer((records: any[]) => {
      const latest = records[records.length - 1];
      if (latest) track('cpu_pressure', { state: latest.state }); // nominal, fair, serious, critical
    });
    observer.observe('cpu', { sampleInterval: 5000 }).catch(() => {});
  } catch {
    // not allowed here
  }
};

const hookPage = () => {
  const on = (target: EventTarget, events: string[], name: string, facts: () => unknown) => events.forEach(
    (event) => target.addEventListener(event, () => track(name, { event, ...(facts() as object) })),
  );
  on(document, ['visibilitychange', 'fullscreenchange', 'freeze', 'resume'], 'page', page);
  on(window, ['focus', 'blur', 'pageshow', 'pagehide', 'online', 'offline'], 'page', page);
  nav().connection?.addEventListener?.('change', () => track('connection', connection()));
  window.screen.orientation?.addEventListener?.('change', () => track('screens', screens()));
  (window.screen as any).addEventListener?.('change', () => track('screens', screens())); // monitor plugged or moved
  window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`)?.addEventListener?.('change', () => track('screens', screens()));
  let resize: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('resize', () => {
    clearTimeout(resize);
    resize = setTimeout(() => track('screens', screens()), 1000);
  });
  window.addEventListener('error', (event) => track('script_error', {
    error: describeError(event.error ?? { name: 'Error', message: event.message }),
    source: `${event.filename}:${event.lineno}`,
  }));
  window.addEventListener('unhandledrejection', (event) => track('unhandled_rejection', { error: describeError(event.reason) }));
};

export const heartbeat = () => ({
  ...page(),
  connection: connection(),
  memory: memory(),
  screens: screens(),
  tracks: Array.from(live).map(trackFacts),
});

export const startSystemMonitor = ({ baseUrl }: { baseUrl: string }): void => {
  if (started || typeof window === 'undefined') return;
  started = true;
  track('screens', screens());
  track('connection', connection());
  try {
    track('media_api_integrity', mediaApiIntegrity()); // before hookMedia wraps them
  } catch {
    // no DOM to check in
  }
  hookMedia();
  hookPermissions();
  hookFetch(baseUrl);
  hookBattery();
  hookCpuPressure();
  hookPage();
  setInterval(() => track('heartbeat', { ...heartbeat(), beat: Date.now() }), HEARTBEAT_MS);
};
