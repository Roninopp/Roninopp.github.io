import type { GraphicsQuality } from '../config/graphicsPresets';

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
  'world:zone': { zone: WorldZoneName };
  'interact:prompt': InteractPromptPayload | null;
  'physics:spawnTestBody': undefined;
}
