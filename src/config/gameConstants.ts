export const WORLD_CONFIG = {
  /** Initial playable sector size in meters (150m x 150m). */
  SIZE_METERS: 150,
  HALF_SIZE_METERS: 75,
  ROAD_WIDTH_METERS: 7.5,
  GRAVITY_Y: -9.81,
  /** Maximum physics/logic step clamp (seconds) to avoid tunneling on mobile frame drops. */
  MAX_DELTA_SECONDS: 0.05,
} as const;

export const HOUSE_CONFIG = {
  INTERIOR_MIN_X: 8.1,
  INTERIOR_MAX_X: 17.9,
  INTERIOR_MIN_Z: 8.1,
  INTERIOR_MAX_Z: 19.9,
  ROOF_MIN_X: 5.8,
  ROOF_MAX_X: 18.5,
  ROOF_MIN_Z: 7.5,
  ROOF_MAX_Z: 20.5,
  DOOR_INTERACT_RANGE: 2.6,
} as const;

export const COMBAT_CONFIG = {
  KNIFE_DAMAGE: 28,
  KNIFE_RANGE_METERS: 2.15,
  KNIFE_COOLDOWN_SEC: 0.46,
  KNIFE_SLASH_DURATION_SEC: 0.3,
  KNIFE_STAMINA_COST: 10,
  KNIFE_ARC_HALF_ANGLE_RAD: 0.95,
  PISTOL_DAMAGE: 35,
  /** Precision damage when firing through the 2X pistol scope. */
  PISTOL_SCOPED_DAMAGE: 50,
  PISTOL_RANGE_METERS: 58,
  PISTOL_SCOPED_RANGE_METERS: 78,
  PISTOL_COOLDOWN_SEC: 0.24,
  PISTOL_MAG_SIZE: 12,
  PISTOL_START_RESERVE: 24,
  PISTOL_RELOAD_SEC: 1.45,
  PISTOL_HIP_SPREAD_RAD: 0.034,
  /** Pinpoint accuracy when looking through the 2X pistol scope. */
  PISTOL_AIM_SPREAD_RAD: 0.002,
  PISTOL_RECOIL_PITCH_RAD: 0.028,
  PISTOL_RECOIL_YAW_RAD: 0.011,
  /** Back Study Desk top inside the Abandoned House East Wing. */
  STUDY_PISTOL_POS_X: 16.85,
  STUDY_PISTOL_POS_Y: 1.02,
  STUDY_PISTOL_POS_Z: 13.6,
  PICKUP_INTERACT_RANGE: 2.4,
} as const;

export const FLASHLIGHT_CONFIG = {
  INTENSITY: 40.0,
  RANGE_METERS: 34,
  CONE_ANGLE_RAD: 0.86,
  INNER_ANGLE_RAD: 0.34,
  EXPONENT: 6.5,
  AIM_SMOOTHNESS: 14,
} as const;

export const NIGHT_ATMOSPHERE_CONFIG = {
  /** Visible full moon placement in the front-right upper sky (frames road & abandoned house). */
  MOON_SKY_DIR_X: 0.26,
  MOON_SKY_DIR_Y: 0.34,
  MOON_SKY_DIR_Z: 0.9,
  MOON_DISTANCE: 145,
  MOON_DIAMETER: 24,
  /** Brighter moonlit night calibration readable at normal phone brightness without washing out horror mood. */
  MOBILE_EXPOSURE: 1.58,
  MOBILE_CONTRAST: 1.08,
  VIGNETTE_WEIGHT: 1.05,
} as const;

export const PLAYER_CONFIG = {
  CHARACTER_GLB_PATH: 'assets/models/survivor.glb',
  CHARACTER_REMOTE_FALLBACK_URLS: [
    'https://cdn.jsdelivr.net/gh/mrdoob/three.js@dev/examples/models/gltf/Soldier.glb',
    'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb',
  ] as readonly string[],
  STANDING_HEIGHT: 1.76,
  CROUCH_HEIGHT: 1.16,
  CAPSULE_RADIUS: 0.36,
  WALK_SPEED: 2.2,
  RUN_SPEED: 4.5,
  SPRINT_SPEED: 6.9,
  CROUCH_SPEED: 1.9,
  JUMP_SPEED: 6.1,
  GRAVITY_Y: -16.5,
  GROUND_ACCELERATION: 18,
  AIR_ACCELERATION: 6,
  TURN_SPEED: 12,
  COYOTE_TIME_SECONDS: 0.12,
  JUMP_BUFFER_SECONDS: 0.12,
  CAMERA_STAND_HEIGHT: 1.52,
  CAMERA_CROUCH_HEIGHT: 1.02,
  MAX_HEALTH: 100,
  MAX_STAMINA: 100,
  SPRINT_STAMINA_DRAIN_PER_SEC: 22,
  JUMP_STAMINA_COST: 14,
  STAMINA_REGEN_DELAY_SECONDS: 0.85,
  STAMINA_REGEN_IDLE_PER_SEC: 26,
  STAMINA_REGEN_MOVING_PER_SEC: 15,
  SPRINT_RECOVERY_THRESHOLD: 20,
  FALL_DAMAGE_MIN_SPEED: 11.5,
  FALL_DAMAGE_MULTIPLIER: 5.5,
} as const;

export const CAMERA_CONFIG = {
  DEFAULT_DISTANCE: 3.8,
  AIM_DISTANCE: 2.15,
  MIN_DISTANCE: 2.6,
  MAX_DISTANCE: 9.0,
  SHOULDER_RIGHT_OFFSET: 0.48,
  AIM_SHOULDER_RIGHT_OFFSET: 0.56,
  DEFAULT_FOV: 0.88,
  /** True 2.0X optical scope magnification (tan(0.88/2) / 2 -> 0.46 rad). */
  AIM_FOV: 0.46,
  MIN_PITCH_RAD: -0.55,
  MAX_PITCH_RAD: 1.05,
  LOOK_SENSITIVITY: 0.0052,
  FOLLOW_SMOOTHNESS: 14,
  COLLISION_BUFFER: 0.28,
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
