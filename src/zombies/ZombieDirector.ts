import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { HOUSE_CONFIG, WORLD_CONFIG } from '../config/gameConstants';
import type { CombatTargetRegistry } from '../weapons/CombatTargetRegistry';
import { isPointInsideHorizontalBounds, type HorizontalBounds } from '../world/zoneLightingMath';
import {
  computeMaxActiveZombies,
  computeZombieLodTier,
  computeZombieSteerDirection,
  pickSpawnRingPoint,
} from './zombieAiMath';
import { ZombieEntity } from './ZombieEntity';
import { ZombieMeshLibrary } from './ZombieMeshLibrary';
import type { ZombieArchetype, ZombieDirectorHudSnapshot } from './zombieTypes';

interface CachedSteer {
  dirX: number;
  dirZ: number;
  holdAtDoor: boolean;
  thinkTimer: number;
}

const MAX_ZOMBIE_POOL = 10;
const SPAWN_INTERVAL_SECONDS = 3.2;

/**
 * 3-Tier LOD Zombie AI Director: manages a fixed pool of GPU-instanced zombies,
 * spawns them outside the player's view in the night mist, escalates threat with kills,
 * and recycles distant Tier-2 zombies to sustain 60+ FPS on mobile.
 */
export class ZombieDirector {
  private readonly library: ZombieMeshLibrary;
  private readonly targetRegistry: CombatTargetRegistry;
  private readonly pool: ZombieEntity[] = [];
  private readonly steerCache = new Map<string, CachedSteer>();
  private readonly houseBounds: HorizontalBounds = {
    minX: HOUSE_CONFIG.INTERIOR_MIN_X,
    maxX: HOUSE_CONFIG.INTERIOR_MAX_X,
    minZ: HOUSE_CONFIG.INTERIOR_MIN_Z,
    maxZ: HOUSE_CONFIG.INTERIOR_MAX_Z,
  };

  private kills = 0;
  private spawnTimer = 2.0;

  constructor(scene: Scene, targetRegistry: CombatTargetRegistry) {
    this.targetRegistry = targetRegistry;
    this.library = new ZombieMeshLibrary(scene);

    for (let i = 0; i < MAX_ZOMBIE_POOL; i++) {
      const archetype: ZombieArchetype = i % 3 === 2 ? 'runner' : 'shambler';
      const zombie = new ZombieEntity(`zombie_${i}`, archetype, this.library, scene);
      this.pool.push(zombie);
      this.targetRegistry.register(zombie);
      this.steerCache.set(zombie.id, { dirX: 0, dirZ: 1, holdAtDoor: false, thinkTimer: 0 });
    }
  }

  public registerKill(): void {
    this.kills += 1;
  }

  public reset(): void {
    this.kills = 0;
    this.spawnTimer = 2.5;
    for (const z of this.pool) {
      z.setDormant();
    }
  }

  public getHudSnapshot(): ZombieDirectorHudSnapshot {
    let activeCount = 0;
    for (const z of this.pool) {
      if (z.isAlive()) activeCount++;
    }
    return {
      activeCount,
      kills: this.kills,
      threatLevel: 1 + Math.floor(this.kills / 5),
    };
  }

  public update(params: {
    dt: number;
    playerFeetPos: Vector3;
    frontDoorOpen: boolean;
    playerAlive: boolean;
  }): { playerDamageTaken: number; hud: ZombieDirectorHudSnapshot } {
    const { dt, playerFeetPos, frontDoorOpen, playerAlive } = params;

    this.library.updateFx(dt);

    // 1. Spawn / replenish active horde up to kill-scaled cap
    let activeCount = 0;
    for (const z of this.pool) {
      if (z.isAlive()) activeCount++;
    }

    const desiredCount = computeMaxActiveZombies(this.kills, MAX_ZOMBIE_POOL);
    if (playerAlive && activeCount < desiredCount) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = SPAWN_INTERVAL_SECONDS;
        if (this.trySpawnOne(playerFeetPos.x, playerFeetPos.z)) {
          activeCount++;
        }
      }
    }

    // 2. Update each active or dying zombie using 3-tier LOD scheduling
    let playerDamageTaken = 0;

    for (let i = 0; i < this.pool.length; i++) {
      const z = this.pool[i];
      if (z.isDormant()) continue;

      const pos = z.getPositionXZ();
      const dist = Math.hypot(playerFeetPos.x - pos.x, playerFeetPos.z - pos.z);
      const tier = computeZombieLodTier(dist);
      z.setLodTier(tier);

      // Recycle far-away Tier 2 living zombies so action stays focused around the player
      if (tier === 2 && z.isAlive()) {
        z.setDormant();
        activeCount = Math.max(0, activeCount - 1);
        continue;
      }

      const cached = this.steerCache.get(z.id)!;
      cached.thinkTimer -= dt;
      const thinkInterval = tier === 0 ? 0.05 : 0.18;

      if (cached.thinkTimer <= 0) {
        cached.thinkTimer = thinkInterval;
        const steer = computeZombieSteerDirection({
          zombieX: pos.x,
          zombieZ: pos.z,
          playerX: playerFeetPos.x,
          playerZ: playerFeetPos.z,
          houseBounds: this.houseBounds,
          frontDoorOpen,
        });
        cached.dirX = steer.dirX;
        cached.dirZ = steer.dirZ;
        cached.holdAtDoor = steer.holdAtDoor;
      }

      // Soft neighbor repulsion so zombies fan out instead of stacking into 1 mesh
      let sepX = 0;
      let sepZ = 0;
      if (z.isAlive()) {
        for (let j = 0; j < this.pool.length; j++) {
          if (i === j || !this.pool[j].isAlive()) continue;
          const other = this.pool[j].getPositionXZ();
          const dx = pos.x - other.x;
          const dz = pos.z - other.z;
          const dSq = dx * dx + dz * dz;
          if (dSq > 0.0001 && dSq < 1.35) {
            const d = Math.sqrt(dSq);
            const push = (1.16 - d) / 1.16;
            sepX += (dx / d) * push;
            sepZ += (dz / d) * push;
          }
        }
      }

      const insideHouseFloor = isPointInsideHorizontalBounds(pos.x, pos.z, this.houseBounds, 0.25);
      const dmg = z.step({
        dt,
        steerX: cached.dirX,
        steerZ: cached.dirZ,
        sepX,
        sepZ,
        distToPlayer: dist,
        holdAtDoor: cached.holdAtDoor || !playerAlive,
        insideHouseFloor,
      });

      if (playerAlive && dmg > 0) {
        playerDamageTaken += dmg;
      }
    }

    return {
      playerDamageTaken,
      hud: {
        activeCount,
        kills: this.kills,
        threatLevel: 1 + Math.floor(this.kills / 5),
      },
    };
  }

  private trySpawnOne(playerX: number, playerZ: number): boolean {
    const slot = this.pool.find((z) => z.isDormant());
    if (!slot) return false;

    const pt = pickSpawnRingPoint({
      playerX,
      playerZ,
      minRadius: 21,
      maxRadius: 36,
      worldHalfSize: WORLD_CONFIG.HALF_SIZE_METERS,
      houseBounds: this.houseBounds,
    });
    if (!pt) return false;

    const runnerChance = Math.min(0.45, 0.18 + this.kills * 0.02);
    const archetype: ZombieArchetype = Math.random() < runnerChance ? 'runner' : 'shambler';
    slot.spawn(pt.x, pt.z, archetype);
    return true;
  }

  public dispose(): void {
    for (const z of this.pool) {
      this.targetRegistry.unregister(z);
      z.dispose();
    }
    this.pool.length = 0;
    this.steerCache.clear();
    this.library.dispose();
  }
}
