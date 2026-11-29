/** @jest-environment jsdom */
import {
  configureTelemetry, details, flush, pendingForTests, resetTelemetryForTests, track,
} from '@/utils/telemetry';

const fetchMock = jest.fn();

beforeEach(() => {
  resetTelemetryForTests();
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  (global as any).fetch = fetchMock;
  (window as any).PROCTORING_SESSION_TOKEN = 'tok';
});

const sentEvents = () => JSON.parse(fetchMock.mock.calls[0][1].body).events;

describe('details', () => {
  it('keeps an error as its name, message and stack', () => {
    const error = new DOMException('Could not start video source', 'NotReadableError');
    expect(details({ error })).toEqual({ error: expect.objectContaining({ name: 'NotReadableError', message: 'Could not start video source' }) });
  });

  it('turns a code into {code} and drops images to their size', () => {
    expect(details('FULL_MONITOR_NOT_SHARED')).toEqual({ code: 'FULL_MONITOR_NOT_SHARED' });
    expect(details({ blob: new Blob(['abc']) })).toEqual({ blob: { blob: 3 } });
  });
});

describe('track and flush', () => {
  it('sends desktop_client events with the session token to the events endpoint', async () => {
    configureTelemetry({ baseUrl: 'https://proctor.example.com' });
    track('onWebcamDisabled', { error: new DOMException('denied', 'NotAllowedError') });
    await flush();

    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe('https://proctor.example.com/api/v1/proctoring/events');
    expect(JSON.parse(request.body).token).toBe('tok');
    const names = sentEvents().map((e: any) => e.name);
    expect(names).toEqual(['diag_device', 'diag_onWebcamDisabled']);
    expect(sentEvents()[1]).toMatchObject({ type: 'desktop_client', data: { error: { name: 'NotAllowedError' }, seq: 1 } });
  });

  it('holds events until the session has a token', async () => {
    (window as any).PROCTORING_SESSION_TOKEN = undefined;
    configureTelemetry({ baseUrl: 'https://proctor.example.com' });
    track('camera_error', { error: new Error('x') });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pendingForTests()).toHaveLength(2);
  });

  it('sends a repeated identical event once a minute', () => {
    track('onCompatibilityCheckFail', { passedChecks: { webcam: false } });
    track('onCompatibilityCheckFail', { passedChecks: { webcam: false } });
    track('onCompatibilityCheckFail', { passedChecks: { webcam: true } });
    expect(pendingForTests().map((e) => e.data.passedChecks)).toEqual([{ webcam: false }, { webcam: true }]);
  });

  it('keeps the events when the request fails, to retry', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502 });
    configureTelemetry({ baseUrl: 'https://proctor.example.com' });
    track('onScreenShareFailure', 'SCREEN_SHARE_DENIED');
    await flush();
    expect(pendingForTests().map((e) => e.name)).toEqual(['diag_device', 'diag_onScreenShareFailure']);
  });
});
