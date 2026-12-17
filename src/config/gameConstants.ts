export const WORLD_CONFIG = {
  /** Initial playable sector size in meters (150m x 150m). */
  SIZE_METERS: 150,
  HALF_SIZE_METERS: 75,
  ROAD_WIDTH_METERS: 7.5,
  GRAVITY_Y: -9.81,
  /** Maximum physics/logic step clamp (seconds) to avoid tunneling on mobile frame drops. */
  MAX_DELTA_SECONDS: 0.05,
} as const;

export const PERFORMANCE_TARGETS = {
  MIN_FPS_MOBILE: 30,
  GOAL_FPS_MOBILE: 45,
  ADAPTIVE_CHECK_INTERVAL_MS: 2000,
  MIN_DYNAMIC_SCALE: 0.65,
  MAX_DYNAMIC_SCALE: 1.0,
} as const;

export const STORAGE_KEYS = {
  SETTINGS: 'deadfall.v1.settings',
} as const;
