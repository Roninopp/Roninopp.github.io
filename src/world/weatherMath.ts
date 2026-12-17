export interface LampPosition {
  x: number;
  z: number;
}

export interface LightningSample {
  intensity: number;
  finished: boolean;
}

/**
 * Wraps a world-space coordinate into [center - halfExtent, center + halfExtent)
 * by exact multiples of (2 * halfExtent) so drops stay anchored in world space
 * while the player moves through them.
 */
export function wrapWorldCoordinate(coord: number, center: number, halfExtent: number): number {
  const span = halfExtent * 2;
  if (span <= 0 || !Number.isFinite(coord) || !Number.isFinite(center)) {
    return center;
  }
  const offset = coord - center + halfExtent;
  const wrapped = ((offset % span) + span) % span;
  return center - halfExtent + wrapped;
}

/**
 * Evaluates a realistic quick double-flash lightning envelope (total 0.52s)
 * with two distinct pulses and a smooth fade—no rapid strobing.
 */
export function evaluateDoubleFlashLightning(elapsedSeconds: number): LightningSample {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    return { intensity: 0, finished: false };
  }

  // Primary strike: sharp rise (0..0.04s) then fast falloff (0.04..0.14s)
  if (elapsedSeconds < 0.04) {
    return { intensity: elapsedSeconds / 0.04, finished: false };
  }
  if (elapsedSeconds < 0.14) {
    const t = (elapsedSeconds - 0.04) / 0.1;
    return { intensity: 1.0 - t * 0.92, finished: false };
  }

  // Brief dark trough between primary and return stroke (0.14..0.22s)
  if (elapsedSeconds < 0.22) {
    const t = (elapsedSeconds - 0.14) / 0.08;
    return { intensity: 0.08 - t * 0.04, finished: false };
  }

  // Secondary return stroke: quick rise (0.22..0.27s) and softer sky fade (0.27..0.52s)
  if (elapsedSeconds < 0.27) {
    const t = (elapsedSeconds - 0.22) / 0.05;
    return { intensity: 0.04 + t * 0.74, finished: false };
  }
  if (elapsedSeconds < 0.52) {
    const t = (elapsedSeconds - 0.27) / 0.25;
    return { intensity: 0.78 * (1 - t) * (1 - t), finished: false };
  }

  return { intensity: 0, finished: true };
}

/**
 * Selects up to poolSize lamp fixtures nearest to (focusX, focusZ) in XZ distance.
 */
export function selectNearestLamps<T extends LampPosition>(
  lamps: readonly T[],
  focusX: number,
  focusZ: number,
  poolSize: number,
): T[] {
  if (poolSize <= 0 || lamps.length === 0) return [];
  if (lamps.length <= poolSize) return [...lamps];

  return [...lamps]
    .sort((a, b) => {
      const da = (a.x - focusX) * (a.x - focusX) + (a.z - focusZ) * (a.z - focusZ);
      const db = (b.x - focusX) * (b.x - focusX) + (b.z - focusZ) * (b.z - focusZ);
      return da - db;
    })
    .slice(0, poolSize);
}
