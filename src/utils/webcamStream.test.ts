import { isOnDevice, isPlayingLiveFeed } from './webcamStream';

const streamOn = (deviceId?: string) => ({
  getVideoTracks: () => [{ getSettings: () => ({ deviceId }) }],
}) as unknown as MediaStream;

describe('isOnDevice', () => {
  it('reuses the open stream when no camera is requested', () => {
    expect(isOnDevice(streamOn('cam-a'), '')).toBe(true);
  });

  it('reuses the open stream for the same camera', () => {
    expect(isOnDevice(streamOn('cam-a'), 'cam-a')).toBe(true);
  });

  it('does not reuse it after the candidate picks another camera', () => {
    expect(isOnDevice(streamOn('cam-a'), 'cam-b')).toBe(false);
  });

  it('has nothing to reuse without a stream', () => {
    expect(isOnDevice(null, 'cam-a')).toBe(false);
  });
});

const video = ({ paused = false, readyState = 4, trackState = 'live' as string | null } = {}) => ({
  paused,
  readyState,
  srcObject: trackState ? { getVideoTracks: () => [{ readyState: trackState }] } : null,
}) as unknown as HTMLVideoElement;

describe('isPlayingLiveFeed', () => {
  it('is true for a video playing a live camera', () => {
    expect(isPlayingLiveFeed(video())).toBe(true);
  });

  it('is false before the first frame has loaded', () => {
    expect(isPlayingLiveFeed(video({ readyState: 1 }))).toBe(false);
  });

  it('is false for a paused video', () => {
    expect(isPlayingLiveFeed(video({ paused: true }))).toBe(false);
  });

  it('is false once the camera track has ended', () => {
    expect(isPlayingLiveFeed(video({ trackState: 'ended' }))).toBe(false);
  });

  it('is false with no stream attached', () => {
    expect(isPlayingLiveFeed(video({ trackState: null }))).toBe(false);
  });

  it('is false without a video element', () => {
    expect(isPlayingLiveFeed(null)).toBe(false);
  });
});
