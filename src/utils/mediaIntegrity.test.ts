/** @jest-environment jsdom */
import { isNative, mediaApiIntegrity, trackIntegrity } from '@/utils/mediaIntegrity';

const nativeLooking: (fn: unknown) => string = (fn) => `function ${(fn as Function).name}() { [native code] }`;

describe('isNative', () => {
  it('accepts a native function under its own name', () => {
    function getUserMedia() {}
    expect(isNative(getUserMedia, 'getUserMedia', nativeLooking)).toBe(true);
  });

  it('rejects a script, and a wrapper under another name', () => {
    expect(isNative(() => {}, 'getUserMedia', (fn) => String(fn))).toBe(false);
    function bound() {}
    expect(isNative(bound, 'getUserMedia', nativeLooking)).toBe(false);
  });
});

describe('mediaApiIntegrity', () => {
  class MediaDevices {
    getUserMedia() { return this; }
    enumerateDevices() { return this; }
  }

  it('reports an API replaced on the page, which an extension faking the camera has to do', () => {
    const media = new MediaDevices() as any;
    media.getUserMedia = async () => 'fake stream';
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });

    const result = mediaApiIntegrity();
    expect(result.getUserMedia).toBe('replaced');
    expect(result.getDisplayMedia).toBe('missing');
    // jsdom's own methods are scripts too, so the prototype one reads as replaced here; in a browser it is native
    expect(['native', 'replaced']).toContain(result.enumerateDevices);
  });
});

describe('trackIntegrity', () => {
  const videoTrack = (label: string, settings: object) => ({ kind: 'video', label, getSettings: () => settings }) as unknown as MediaStreamTrack;

  it('passes a real camera', () => {
    expect(trackIntegrity(videoTrack('Integrated Webcam', { deviceId: 'cam-1' }))).toEqual({ canvas: false, noDevice: false, virtualCamera: false });
  });

  it('flags a track with no device behind it, and a virtual camera', () => {
    expect(trackIntegrity(videoTrack('', {})).noDevice).toBe(true);
    expect(trackIntegrity(videoTrack('OBS Virtual Camera', { deviceId: 'v' })).virtualCamera).toBe(true);
  });

  it('flags a track drawn on a canvas', () => {
    class CanvasCaptureMediaStreamTrack {}
    (window as any).CanvasCaptureMediaStreamTrack = CanvasCaptureMediaStreamTrack;
    const fake = Object.assign(new CanvasCaptureMediaStreamTrack(), { kind: 'video', label: '', getSettings: () => ({}) });
    expect(trackIntegrity(fake as unknown as MediaStreamTrack).canvas).toBe(true);
    delete (window as any).CanvasCaptureMediaStreamTrack;
  });
});
