// The proctoring snapshot stream is kept open and reused; it may only be reused for the camera that
// was asked for, or switching cameras would leave snapshots on the old one.
export const isOnDevice = (stream: MediaStream | null, deviceId?: string | null): boolean => {
  if (!stream) return false;
  if (!deviceId) return true;
  return stream.getVideoTracks()[0]?.getSettings().deviceId === deviceId;
};

const HAVE_CURRENT_DATA = 2;

// Attaching the stream again blanks the video until it reloads. A webcam check from another
// Proctor instance that is waiting to read its frame then sees an empty one and reports a black
// feed. So a video that is already playing a live camera is checked as it is.
export const isPlayingLiveFeed = (video: HTMLVideoElement | null): boolean => {
  if (!video || video.paused || video.readyState < HAVE_CURRENT_DATA) return false;
  const stream = video.srcObject as MediaStream | null;
  return stream?.getVideoTracks?.()[0]?.readyState === 'live';
};
