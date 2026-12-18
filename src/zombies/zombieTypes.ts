export type ZombieLodTier = 0 | 1 | 2;

export type ZombieArchetype = 'shambler' | 'runner';

export type ZombieBehaviorState = 'dormant' | 'chase' | 'attack' | 'stagger' | 'dead';

export interface ZombieArchetypeStats {
  archetype: ZombieArchetype;
  maxHealth: number;
  moveSpeed: number;
  attackDamage: number;
  attackRangeMeters: number;
  attackCooldownSeconds: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export interface ZombieDirectorHudSnapshot {
  activeCount: number;
  kills: number;
  threatLevel: number;
}

export interface ZombieAttackEvent {
  zombieId: string;
  damage: number;
}

export const ZOMBIE_ARCHETYPES: Record<ZombieArchetype, ZombieArchetypeStats> = {
  shambler: {
    archetype: 'shambler',
    maxHealth: 100,
    moveSpeed: 2.15,
    attackDamage: 16,
    attackRangeMeters: 1.65,
    attackCooldownSeconds: 1.35,
    scaleX: 1.04,
    scaleY: 1.02,
    scaleZ: 1.04,
  },
  runner: {
    archetype: 'runner',
    maxHealth: 70,
    moveSpeed: 3.45,
    attackDamage: 12,
    attackRangeMeters: 1.6,
    attackCooldownSeconds: 1.05,
    scaleX: 0.9,
    scaleY: 0.95,
    scaleZ: 0.9,
  },
};
