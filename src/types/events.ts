import type { GraphicsQuality } from '../config/graphicsPresets';

export interface UserSettings {
  graphicsQuality: GraphicsQuality;
  adaptiveResolution: boolean;
  showDiagnostics: boolean;
}

export interface DiagnosticsSnapshot {
  fps: number;
  drawCalls: number;
  activeTriangles: number;
  renderScaleLabel: string;
  havokReady: boolean;
  activePhysicsBodies: number;
}

export interface GameEventMap {
  'loading:progress': { percent: number; message: string };
  'loading:ready': { havokReady: boolean };
  'error:fatal': { title: string; message: string; details?: string };
  'settings:changed': UserSettings;
  'diagnostics:update': DiagnosticsSnapshot;
  'physics:spawnTestBody': undefined;
}
