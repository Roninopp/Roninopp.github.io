import { describe, expect, it } from 'vitest';
import { HOUSE_CONFIG, WORLD_CONFIG } from '../config/gameConstants';
import { WORLD_PROP_CATALOG } from '../world/propTypes';
import {
  computeClearRoadGapAtZ,
  computeRotatedAabbHalfExtents,
  generateDeterministicWorldLayout,
  selectNearestShadowProps,
  type RotatedBox2D,
} from '../world/worldLayoutMath';
import { isPointInsideHorizontalBounds } from '../world/zoneLightingMath';

describe('worldLayoutMath', () => {
  it('generates an identical deterministic layout across repeated runs', () => {
    const runA = generateDeterministicWorldLayout();
    const runB = generateDeterministicWorldLayout();

    expect(runA.placements.length).toBeGreaterThan(25);
    expect(runA.placements).toEqual(runB.placements);
    expect(runA.treeExclusions).toEqual(runB.treeExclusions);
  });

  it('keeps player spawn (-2.4, -2), abandoned house footprint, and a >= 4m road gap completely clear', () => {
    const { placements } = generateDeterministicWorldLayout();
    const houseBounds = {
      minX: HOUSE_CONFIG.ROOF_MIN_X,
      maxX: HOUSE_CONFIG.ROOF_MAX_X,
      minZ: HOUSE_CONFIG.ROOF_MIN_Z,
      maxZ: HOUSE_CONFIG.ROOF_MAX_Z,
    };

    const colliders: RotatedBox2D[] = [];

    for (const p of placements) {
      const def = WORLD_PROP_CATALOG[p.id];
      if (def.isDecal) {
        expect(p.y).toBeCloseTo(0.03, 4);
        continue;
      }

      const dims = def.colliderOverride ?? def.defaultBounds;
      const ext = computeRotatedAabbHalfExtents(dims.width * p.scale, dims.depth * p.scale, p.yawRad);

      // Must not overlap player spawn at (-2.4, -2) within safe clearance
      const spawnDx = Math.max(0, Math.abs(p.x - -2.4) - ext.halfX);
      const spawnDz = Math.max(0, Math.abs(p.z - -2.0) - ext.halfZ);
      expect(Math.hypot(spawnDx, spawnDz)).toBeGreaterThan(2.5);

      // Must not overlap the abandoned house & front porch footprint
      const insideHouse = isPointInsideHorizontalBounds(p.x, p.z, houseBounds, 0.3);
      expect(insideHouse).toBe(false);

      colliders.push({
        x: p.x,
        z: p.z,
        halfW: (dims.width * p.scale) * 0.5,
        halfD: (dims.depth * p.scale) * 0.5,
        yawRad: p.yawRad,
      });
    }

    // Verify at least a 4.0m navigable gap across the 7.5m road at every 0.5m Z slice
    const roadHalfW = WORLD_CONFIG.ROAD_WIDTH_METERS * 0.5;
    for (let z = -60; z <= 60; z += 0.5) {
      const gap = computeClearRoadGapAtZ(z, roadHalfW, colliders);
      expect(gap).toBeGreaterThanOrEqual(4.0);
    }
  });

  it('selects only the nearest props within radius for moon shadow casting', () => {
    const props = [
      { id: 'far', x: 45, z: 0 },
      { id: 'near1', x: 4, z: 3 },
      { id: 'mid', x: 18, z: 10 },
      { id: 'near2', x: -6, z: 2 },
    ];

    const selected = selectNearestShadowProps(props, 0, 0, 30, 2);
    expect(selected.map((p) => p.id)).toEqual(['near1', 'near2']);
  });
});
