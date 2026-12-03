import { BLACK_FRAME, cameraErrorMessage } from '@/utils/cameraError';

const error = (name: string, message = '') => ({ name, message });

describe('cameraErrorMessage', () => {
  it('says the site is blocked when the browser permission is denied', () => {
    expect(cameraErrorMessage(error('NotAllowedError'), 'denied')).toMatch(/browser settings/);
  });

  it('points to the system settings when the site is allowed but the OS blocks it', () => {
    expect(cameraErrorMessage(error('NotAllowedError'), 'granted')).toMatch(/system privacy settings/);
    expect(cameraErrorMessage(error('NotAllowedError', 'Permission denied by system'))).toMatch(/system privacy settings/);
  });

  it('tells apart a busy camera, a missing one and a vanished one', () => {
    expect(cameraErrorMessage(error('NotReadableError'))).toMatch(/Close other apps/);
    expect(cameraErrorMessage(error('NotFoundError'))).toMatch(/No camera was found/);
    expect(cameraErrorMessage(error('OverconstrainedError'))).toMatch(/Pick another camera/);
  });

  it('recognises a covered camera', () => {
    expect(cameraErrorMessage(new Error('Mostly black video feed detected'))).toBe(BLACK_FRAME);
  });

  it('names an unknown error instead of calling it blocked', () => {
    expect(cameraErrorMessage(error('WeirdDriverError', 'device lost'))).toBe(
      'Your camera could not be started (WeirdDriverError: device lost). Try again, or restart your browser.',
    );
  });
});
