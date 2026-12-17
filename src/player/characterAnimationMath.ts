import type { PlayerLocomotionState } from '../types/events';

export interface AnimationClipMapping<T> {
  stateMap: Partial<Record<PlayerLocomotionState, T>>;
  hasNativeCrouch: boolean;
  hasNativeJump: boolean;
}

const CLIP_PATTERNS: Record<PlayerLocomotionState, RegExp[]> = {
  idle: [/^idle$/i, /^idle_loop$/i, /idle(?!.*crouch)/i, /stand/i],
  walk: [/^walk$/i, /^walk_loop$/i, /walk(?!.*crouch|.*back)/i],
  run: [/^run$/i, /^run_loop$/i, /jog_fwd/i, /jog/i, /run(?!.*back)/i],
  sprint: [/^sprint$/i, /sprint/i, /fast.*run/i, /^run$/i, /^run_loop$/i, /run/i],
  crouchIdle: [/crouch.*idle/i, /crouch_idle/i, /^crouch$/i],
  crouchWalk: [/crouch.*walk/i, /crouch.*fwd/i, /crouch.*move/i, /sneak/i],
  jump: [/jump.*start/i, /^jump$/i, /jump_loop/i, /jump/i],
  fall: [/fall/i, /jump_loop/i, /air/i, /^jump$/i],
};

const EXCLUDED_CLIP_PATTERN = /t-?pose|bind|rest/i;

/**
 * Matches animation clips from a loaded GLB (supporting both Soldier.glb and Quaternius UAL naming)
 * while explicitly excluding T-Pose/bind-pose clips.
 */
export function matchLocomotionClips<T extends { name: string }>(
  clips: readonly T[],
): AnimationClipMapping<T> {
  const usable = clips.filter((clip) => !EXCLUDED_CLIP_PATTERN.test(clip.name));
  const stateMap: Partial<Record<PlayerLocomotionState, T>> = {};

  const states = Object.keys(CLIP_PATTERNS) as PlayerLocomotionState[];
  for (const state of states) {
    const patterns = CLIP_PATTERNS[state];
    for (const rx of patterns) {
      const found = usable.find((clip) => rx.test(clip.name));
      if (found) {
        stateMap[state] = found;
        break;
      }
    }
  }

  const hasNativeCrouch = Boolean(stateMap.crouchIdle || stateMap.crouchWalk);
  const hasNativeJump = Boolean(stateMap.jump || stateMap.fall);

  // Clean fallbacks when a 3-clip model (e.g., Soldier.glb: Idle/Walk/Run) lacks crouch or jump clips
  const fallbackIdle = stateMap.idle ?? usable[0];
  const fallbackWalk = stateMap.walk ?? stateMap.run ?? fallbackIdle;
  const fallbackRun = stateMap.run ?? fallbackWalk;

  if (!stateMap.idle && fallbackIdle) stateMap.idle = fallbackIdle;
  if (!stateMap.walk && fallbackWalk) stateMap.walk = fallbackWalk;
  if (!stateMap.run && fallbackRun) stateMap.run = fallbackRun;
  if (!stateMap.sprint && fallbackRun) stateMap.sprint = fallbackRun;
  if (!stateMap.crouchIdle && fallbackIdle) stateMap.crouchIdle = fallbackIdle;
  if (!stateMap.crouchWalk && fallbackWalk) stateMap.crouchWalk = fallbackWalk;
  if (!stateMap.jump && fallbackRun) stateMap.jump = fallbackRun;
  if (!stateMap.fall && fallbackRun) stateMap.fall = fallbackRun;

  return { stateMap, hasNativeCrouch, hasNativeJump };
}

/**
 * Computes velocity-matched animation playback speed to minimize foot sliding across
 * walk, run, sprint, and crouch gaits.
 */
export function computeAnimationSpeedRatio(
  state: PlayerLocomotionState,
  horizontalSpeed: number,
  hasNativeJump: boolean,
): number {
  const speed = Math.max(0, Number.isFinite(horizontalSpeed) ? horizontalSpeed : 0);

  switch (state) {
    case 'idle':
    case 'crouchIdle':
      return 1.0;
    case 'walk':
      // Mixamo/Soldier walk cycle covers ~1.75 m/s at 1.0x
      return clamp(speed / 1.75, 0.7, 1.35);
    case 'crouchWalk':
      return clamp(speed / 2.1, 0.65, 1.1);
    case 'run':
      // Mixamo/Soldier run cycle covers ~4.3 m/s at 1.0x
      return clamp(speed / 4.3, 0.8, 1.25);
    case 'sprint':
      return clamp(speed / 4.6, 1.15, 1.52);
    case 'jump':
    case 'fall':
      // If using a Run clip as airborne fallback, slow it dramatically so feet do not spin in mid-air
      return hasNativeJump ? 1.0 : 0.22;
  }
}

export interface PostureOffset {
  yOffset: number;
  pitchRad: number;
}

/**
 * Returns subtle visual posture adjustments for models lacking native crouch/jump clips,
 * and subtle forward lean while sprinting.
 */
export function computePostureOffsets(
  state: PlayerLocomotionState,
  hasNativeCrouch: boolean,
  hasNativeJump: boolean,
): PostureOffset {
  if ((state === 'crouchIdle' || state === 'crouchWalk') && !hasNativeCrouch) {
    return { yOffset: -0.28, pitchRad: 0.22 };
  }
  if ((state === 'jump' || state === 'fall') && !hasNativeJump) {
    return { yOffset: 0.08, pitchRad: state === 'jump' ? -0.06 : 0.1 };
  }
  if (state === 'sprint') {
    return { yOffset: -0.03, pitchRad: 0.09 };
  }
  return { yOffset: 0, pitchRad: 0 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
