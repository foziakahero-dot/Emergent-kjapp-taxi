export type StudioKind = 'ai-first' | 'premium' | 'suv' | 'trygg';
export const STUDIO_FRAMES = 192;
export const STUDIO_FPS = 30;
export function studioFrame(value: number) {
  return Number.isFinite(value)
    ? ((Math.round(value) % STUDIO_FRAMES) + STUDIO_FRAMES) % STUDIO_FRAMES
    : 0;
}
