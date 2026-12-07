// UI element ids that tutorial steps and the assistant may point at. FROZEN before the timer.
// The UI agent puts data-ui="<id>" on these elements.

export const UI_IDS = [
  'tool-select',
  'tool-tower',
  'tool-solar',
  'tool-wind',
  'tool-gas',
  'tool-battery',
  'tool-demolish',
  'speed-pause',
  'speed-1',
  'speed-2',
  'speed-4',
  'hud-cash',
  'hud-balance',
  'hud-clock',
  'forecast',
  'objectives',
  'menu-button',
  'mascot',
] as const;

export type UiId = (typeof UI_IDS)[number];

export const HOTKEYS: Record<string, UiId> = {
  ' ': 'speed-pause',
  '1': 'tool-select',
  '2': 'tool-tower',
  '3': 'tool-solar',
  '4': 'tool-wind',
  '5': 'tool-gas',
  '6': 'tool-battery',
  '7': 'tool-demolish',
};

/** localStorage key and shape for saved progress. */
export const PROGRESS_KEY = 'minigrid.progress.v1';
export type Progress = Record<string /* level id */, 0 | 1 | 2 | 3>;
