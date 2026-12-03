// The camera's real failure in words the candidate can act on, from the browser's error name. Anything not listed
// still names the error, so a support request carries the cause instead of a generic "blocked".
const MESSAGES: Record<string, string> = {
  NotAllowedError: 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.',
  PermissionDeniedError: 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.',
  NotFoundError: 'No camera was found. Connect a camera, then try again.',
  DevicesNotFoundError: 'No camera was found. Connect a camera, then try again.',
  NotReadableError: 'Your camera could not be started. Close other apps that use the camera (Zoom, Teams, Meet), then try again. If it persists, restart your computer.',
  TrackStartError: 'Your camera could not be started. Close other apps that use the camera (Zoom, Teams, Meet), then try again. If it persists, restart your computer.',
  OverconstrainedError: 'The selected camera is no longer available. Pick another camera from the list.',
  AbortError: 'Your camera stopped while starting. Unplug and reconnect it, or restart your browser, then try again.',
  SecurityError: 'This page is not allowed to use the camera. Open the test directly in your browser, not inside another app.',
  TypeError: 'This browser cannot use the camera. Use the latest Chrome or Edge.',
};

// Allowed for the site but still refused: the operating system is blocking the browser.
const SYSTEM_BLOCKED = 'Your computer is blocking the camera for this browser. Allow it in your system privacy settings (Windows: Settings > Privacy > Camera; macOS: System Settings > Privacy & Security > Camera), then restart the browser.';

export const BLACK_FRAME = 'Your camera shows a black picture. Open the camera shutter or remove anything covering it, then try again.';

export const cameraErrorMessage = (error: any, permission?: PermissionState | null): string => {
  const name = String(error?.name || 'Error');
  const denied = name === 'NotAllowedError' || name === 'PermissionDeniedError';
  // Chrome says "Permission denied by system" when the OS blocks it
  if (denied && (permission === 'granted' || /by system/i.test(String(error?.message)))) return SYSTEM_BLOCKED;
  if (/black video feed/i.test(String(error?.message))) return BLACK_FRAME;
  return MESSAGES[name] ?? `Your camera could not be started (${name}${error?.message ? `: ${String(error.message).slice(0, 120)}` : ''}). Try again, or restart your browser.`;
};

export const cameraPermission = async (): Promise<PermissionState | null> => {
  try {
    return (await navigator.permissions.query({ name: 'camera' as PermissionName })).state;
  } catch {
    return null; // Firefox and older Safari can't query the camera permission
  }
};
