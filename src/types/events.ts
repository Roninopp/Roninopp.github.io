import type { GraphicsQuality } from '../config/graphicsPresets';
import type { VehicleHudSnapshot } from '../vehicles/vehicleTypes';
import type { CombatHitEvent, WeaponHudSnapshot } from '../weapons/weaponTypes';
import type { ZombieDirectorHudSnapshot } from '../zombies/zombieTypes';

export type PlayerLocomotionState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'crouchIdle'
  | 'crouchWalk'
  | 'jump'
  | 'fall';

export type CharacterAssetMode = 'glb-local' | 'glb-soldier' | 'fallback-rig';

export type WorldZoneName = 'FOREST ROAD' | 'ABANDONED HOUSE';

export interface InteractPromptPayload {
  id: string;
  label: string;
}

export interface UserSettings {
  graphicsQuality: GraphicsQuality;
  adaptiveResolution: boolean;
  showDiagnostics: boolean;
  showTouchControls: boolean;
  lightningEnabled: boolean;
}

export interface PlayerVitalsSnapshot {
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  exhausted: boolean;
  isDead: boolean;
}

export interface DiagnosticsSnapshot {
  fps: number;
  drawCalls: number;
  activeTriangles: number;
  renderScaleLabel: string;
  havokReady: boolean;
  activePhysicsBodies: number;
  characterAssetMode: CharacterAssetMode;
}

export interface GameEventMap {
  'loading:progress': { percent: number; message: string };
  'loading:ready': { havokReady: boolean };
  'error:fatal': { title: string; message: string; details?: string };
  'settings:changed': UserSettings;
  'diagnostics:update': DiagnosticsSnapshot;
  'player:vitals': PlayerVitalsSnapshot;
  'player:state': { state: PlayerLocomotionState };
  'player:flashlight': { enabled: boolean };
  'player:damaged': { amount: number };
  'player:died': { kills: number };
  'player:respawn': undefined;
  'world:zone': { zone: WorldZoneName };
  'interact:prompt': InteractPromptPayload | null;
  'combat:weapon': WeaponHudSnapshot;
  'combat:hit': CombatHitEvent;
  'combat:toast': { message: string };
  'zombies:hud': ZombieDirectorHudSnapshot;
  'vehicle:hud': VehicleHudSnapshot;
  'physics:spawnTestBody': undefined;
}
