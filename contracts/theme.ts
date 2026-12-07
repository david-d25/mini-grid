// The one palette. Every colour in the game comes from here: world, UI and mascot. FROZEN before the timer.
// Side faces use shade(colour); light comes from the upper left.

export const INK = '#2B2D42'; // the 2 px outline of everything, and body text
export const PAPER = '#FAF7F0'; // UI cards, mascot body

export const C = {
  // map
  grass: '#A8C686',
  grassLight: '#B7D195',
  grassDark: '#96B676',
  hill: '#BFC48C',
  contour: '#8F9A63',
  water: '#7FB3D5',
  shore: '#B5D6EA',
  forest: '#5E8C61',
  city: '#BDB8AE',
  road: '#D9CBA4',
  // objects
  solar: '#3D5A80',
  metal: '#D9DEE3',
  concrete: '#A7A9AC',
  wood: '#9C6B43',
  brick: '#C8553D',
  roof: '#6F6A66',
  // signals
  power: '#F2B33D', // energy, lit windows, sparks
  danger: '#D7263D', // unpowered, saturated, invalid ghost
  money: '#2E9E62', // income, valid ghost
} as const;

export type ColourName = keyof typeof C;

/** Night and dawn/dusk tints, drawn over the world with globalCompositeOperation 'multiply'. */
export const TINT = { night: '#3A4A8C', dusk: '#F4A766' } as const;

export const OUTLINE_PX = 2;
export const RADIUS_PX = 8;
export const FONT = `Inter, system-ui, -apple-system, 'Segoe UI', sans-serif`;
export const FONT_SIZES = { small: 12, body: 14, title: 18, hero: 28 } as const;

/** Darker tone of a #rrggbb colour for side faces and shadows. amount 0..1. */
export function shade(hex: string, amount = 0.18): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * (1 - amount)).toString(16).padStart(2, '0');
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}
