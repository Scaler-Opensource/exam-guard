/** @jest-environment jsdom */
import { pendingForTests, resetTelemetryForTests } from '@/utils/telemetry';
import { startSystemMonitor } from '@/utils/systemMonitor';

const BASE = 'https://proctor.example.com';
const fetchMock = jest.fn();
const getUserMedia = jest.fn();

class FakeTrack extends EventTarget {
  kind = 'video';

  label = 'Integrated Webcam';

  readyState = 'live';

  muted = false;

  enabled = true;

  getSettings() { return { width: 640, height: 480, frameRate: 4, deviceId: 'cam-1' }; }
}

const names = () => pendingForTests().map((e) => e.name);
const last = (name: string) => [...pendingForTests()].reverse().find((e) => e.name === `diag_${name}`)?.data;

beforeAll(() => {
  (window as any).fetch = fetchMock;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => [], addEventListener: jest.fn() },
  });
  startSystemMonitor({ baseUrl: BASE });
});

beforeEach(() => {
  resetTelemetryForTests();
  fetchMock.mockReset();
  getUserMedia.mockReset();
});

describe('system monitor', () => {
  it('records a camera the browser refused, with the error', async () => {
    getUserMedia.mockRejectedValue(new DOMException('Could not start video source', 'NotReadableError'));
    await expect(navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: 'cam-1' } } })).rejects.toThrow();
    expect(last('media_request_failed')).toMatchObject({
      constraints: { video: true, deviceId: 'cam-1' }, error: { name: 'NotReadableError' },
    });
  });

  it('follows every stream until it ends', async () => {
    const t = new FakeTrack();
    getUserMedia.mockResolvedValue({ getTracks: () => [t] });
    await navigator.mediaDevices.getUserMedia({ video: true });
    t.readyState = 'ended';
    t.dispatchEvent(new Event('ended'));
    expect(names()).toEqual(expect.arrayContaining(['diag_media_track_started', 'diag_media_track_ended']));
    expect(last('media_track_ended')).toMatchObject({ label: 'Integrated Webcam', state: 'ended', size: '640x480@4' });
  });

  it('records failed proctoring requests by path, and leaves the host page alone', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await window.fetch(`${BASE}/api/v1/proctoring/identity/status?token=secret`);
    await window.fetch('https://host.example.com/api/answers');
    expect(pendingForTests().filter((e) => e.name === 'diag_request_failed')).toHaveLength(1);
    expect(last('request_failed')).toMatchObject({ path: '/api/v1/proctoring/identity/status', status: 503 });
    expect(JSON.stringify(pendingForTests())).not.toContain('secret');
  });

  it('records the page losing focus and the network dropping', () => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('offline'));
    expect(pendingForTests().filter((e) => e.name === 'diag_page').map((e) => e.data.event)).toEqual(['blur', 'offline']);
  });
});
