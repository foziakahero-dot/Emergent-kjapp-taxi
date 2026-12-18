export type StudioKind = 'ai-first' | 'premium' | 'suv' | 'trygg';
export function studioFrame(value: number) {
  return Number.isFinite(value) ? ((Math.round(value) % 64) + 64) % 64 : 0;
}
// The 8×8 sheet consists of four 4×4 quadrants, each covering 90 degrees.
export function studioCell(value: number) {
  const n = studioFrame(value);
  return { col: 4 * ((n >> 4) & 1) + n % 4, row: 4 * (n >> 5) + ((n >> 2) & 3) };
}
