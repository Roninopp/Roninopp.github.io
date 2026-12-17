import { Engine } from '@babylonjs/core/Engines/engine';
import {
  computeHardwareScalingLevel,
  type GraphicsPreset,
} from '../config/graphicsPresets';

export interface EngineCallbacks {
  onContextLost: () => void;
  onContextRestored: () => void;
}

export class EngineManager {
  public readonly engine: Engine;
  private currentPreset: GraphicsPreset;
  private adaptiveMultiplier = 1.0;
  private readonly onResizeBound: () => void;

  constructor(canvas: HTMLCanvasElement, initialPreset: GraphicsPreset, callbacks: EngineCallbacks) {
    this.currentPreset = initialPreset;
    this.engine = new Engine(
      canvas,
      initialPreset.antialias,
      {
        preserveDrawingBuffer: false,
        stencil: false,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      },
      true,
    );

    this.applyScaling();

    this.engine.onContextLostObservable.add(() => callbacks.onContextLost());
    this.engine.onContextRestoredObservable.add(() => {
      this.applyScaling();
      this.engine.resize();
      callbacks.onContextRestored();
    });

    this.onResizeBound = () => {
      this.applyScaling();
      this.engine.resize();
    };
    window.addEventListener('resize', this.onResizeBound, { passive: true });
    window.addEventListener('orientationchange', this.onResizeBound, { passive: true });
  }

  public setPreset(preset: GraphicsPreset): void {
    this.currentPreset = preset;
    this.adaptiveMultiplier = 1.0;
    this.applyScaling();
  }

  public setAdaptiveMultiplier(multiplier: number): void {
    this.adaptiveMultiplier = Math.min(1.0, Math.max(0.65, multiplier));
    this.applyScaling();
  }

  public getAdaptiveMultiplier(): number {
    return this.adaptiveMultiplier;
  }

  public getEffectiveScaleLabel(): string {
    const level = this.engine.getHardwareScalingLevel();
    const pct = Math.round((1 / Math.max(0.01, level)) * 100);
    return `${pct}%`;
  }

  private applyScaling(): void {
    const level = computeHardwareScalingLevel(
      window.devicePixelRatio || 1,
      this.currentPreset,
      this.adaptiveMultiplier,
    );
    this.engine.setHardwareScalingLevel(level);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('orientationchange', this.onResizeBound);
    this.engine.dispose();
  }
}
