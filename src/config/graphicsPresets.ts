export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GraphicsPreset {
  id: GraphicsQuality;
  label: string;
  /** Target internal resolution multiplier applied after maxPixelRatio clamping. */
  resolutionScale: number;
  /** Clamps extreme mobile DPR (e.g., 3.0 on AMOLED screens) to preserve frame rate. */
  maxPixelRatio: number;
  shadowsEnabled: boolean;
  shadowMapSize: 512 | 1024 | 2048;
  softShadows: boolean;
  fogDensity: number;
  maxTreeInstances: number;
  skyTextureWidth: 1024 | 2048;
  rainStreakCount: number;
  flashlightShadows: boolean;
  flashlightShadowSize: 512 | 1024;
  lightningEnabled: boolean;
  antialias: boolean;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPreset> = {
  low: {
    id: 'low',
    label: 'Low',
    resolutionScale: 0.75,
    maxPixelRatio: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 512,
    softShadows: false,
    fogDensity: 0.015,
    maxTreeInstances: 110,
    skyTextureWidth: 1024,
    rainStreakCount: 160,
    flashlightShadows: false,
    flashlightShadowSize: 512,
    lightningEnabled: false,
    antialias: false,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    resolutionScale: 0.85,
    maxPixelRatio: 1.5,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    softShadows: true,
    fogDensity: 0.0135,
    maxTreeInstances: 180,
    skyTextureWidth: 1024,
    rainStreakCount: 280,
    flashlightShadows: true,
    flashlightShadowSize: 512,
    lightningEnabled: true,
    antialias: true,
  },
  high: {
    id: 'high',
    label: 'High',
    resolutionScale: 1.0,
    maxPixelRatio: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    softShadows: true,
    fogDensity: 0.012,
    maxTreeInstances: 260,
    skyTextureWidth: 2048,
    rainStreakCount: 440,
    flashlightShadows: true,
    flashlightShadowSize: 1024,
    lightningEnabled: true,
    antialias: true,
  },
};

export function computeHardwareScalingLevel(
  devicePixelRatio: number,
  preset: GraphicsPreset,
  adaptiveMultiplier = 1.0,
): number {
  const safeDpr = Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1);
  const safeAdaptive = Math.min(1.0, Math.max(0.5, adaptiveMultiplier));
  const clampedDpr = Math.min(safeDpr, preset.maxPixelRatio);
  const effectivePixelRatio = Math.max(0.5, clampedDpr * preset.resolutionScale * safeAdaptive);
  return Number((1 / effectivePixelRatio).toFixed(4));
}

export function computeMoonlightDirection(
  moonDirX: number,
  moonDirY: number,
  moonDirZ: number,
): { x: number; y: number; z: number } {
  const elevatedY = Math.max(moonDirY, 0.66);
  const len = Math.hypot(moonDirX, elevatedY, moonDirZ) || 1;
  return {
    x: -moonDirX / len,
    y: -elevatedY / len,
    z: -moonDirZ / len,
  };
}
