// Whether the camera and screen APIs are still the browser's own, and whether a stream comes from a real device.
// An extension or injected script that fakes or blocks the camera has to replace these, or feed a synthetic track;
// both show here. Recorded as telemetry for the proctoring service to weigh, never blocked: a modified browser can
// still hide a function behind a Proxy, so these are hints, like utils/cameraIntegrity.
import { isVirtualCameraLabel } from './cameraIntegrity';

const MEDIA_APIS = ['getUserMedia', 'getDisplayMedia', 'enumerateDevices'];

type Stringify = (fn: unknown) => string;

// Native, by a toString the page can't have replaced, and still under its own name (a wrapper renames or rewrites it).
export const isNative = (fn: unknown, name: string, stringify: Stringify): boolean => {
  if (typeof fn !== 'function') return false;
  try {
    return /\{\s*\[native code\]\s*\}\s*$/.test(stringify(fn)) && fn.name === name;
  } catch {
    return false;
  }
};

// Function.prototype.toString from a fresh frame: a script that also fakes toString in this page doesn't reach it.
const withCleanToString = <T>(use: (stringify: Stringify) => T): T => {
  let frame: HTMLIFrameElement | null = null;
  try {
    frame = document.createElement('iframe');
    frame.style.display = 'none';
    document.documentElement.appendChild(frame);
    const clean = (frame.contentWindow as any)?.Function?.prototype?.toString;
    return use((fn) => (clean ?? Function.prototype.toString).call(fn));
  } finally {
    frame?.remove();
  }
};

// Run before exam-guard wraps these APIs itself (systemMonitor), so only someone else's replacement shows.
export const mediaApiIntegrity = () => withCleanToString((stringify) => {
  const media = navigator.mediaDevices as any;
  const proto = media ? Object.getPrototypeOf(media) : null;
  const apis = Object.fromEntries(MEDIA_APIS.map((name) => {
    if (!media?.[name]) return [name, 'missing'];
    if (Object.prototype.hasOwnProperty.call(media, name)) return [name, 'replaced'];
    return [name, isNative(proto?.[name], name, stringify) ? 'native' : 'replaced'];
  }));
  return {
    ...apis,
    toString: isNative(Function.prototype.toString, 'toString', stringify) ? 'native' : 'replaced',
    webdriver: (navigator as any).webdriver === true,
  };
});

// A track no camera or screen stands behind: drawn on a canvas, or with no device and no captured surface.
export const trackIntegrity = (track: MediaStreamTrack) => {
  if (track.kind !== 'video') return {};
  const settings = (track.getSettings?.() ?? {}) as any;
  const Canvas = (window as any).CanvasCaptureMediaStreamTrack;
  return {
    canvas: Boolean(Canvas && track instanceof Canvas),
    noDevice: !settings.deviceId && !settings.displaySurface,
    virtualCamera: isVirtualCameraLabel(track.label),
  };
};
