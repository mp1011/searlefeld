/** Media query for which the full-screen comic view is available (desktop with a hover-capable pointer). */
export const FULLSCREEN_QUERY = '(min-width: 50rem) and (hover: hover)';

/** Next full-screen state after a click on the strip; never enters when unavailable (mobile). */
export function nextFullscreen(current: boolean, available: boolean): boolean {
  if (!available) return false;
  return !current;
}

/** Whether a key press should exit full-screen. */
export function exitsFullscreen(key: string, active: boolean): boolean {
  return active && key === 'Escape';
}
