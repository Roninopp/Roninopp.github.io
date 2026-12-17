import { Scene } from '@babylonjs/core/scene';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { PERFORMANCE_TARGETS } from '../config/gameConstants';
import { GRAPHICS_PRESETS } from '../config/graphicsPresets';
import { checkRuntimeCapabilities } from '../config/platform';
import type { GameEventMap, UserSettings } from '../types/events';
import { CameraRig } from '../player/CameraRig';
import { WorldManager } from '../world/WorldManager';
import { HudController } from '../ui/HudController';
import { LocalStorageSaveRepository, type ISaveRepository } from '../ui/SaveRepository';
import { EngineManager } from './EngineManager';
import { EventBus } from './EventBus';
import { PhysicsManager } from './PhysicsManager';

export class GameApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly bus = new EventBus<GameEventMap>();
  private readonly saveRepo: ISaveRepository = new LocalStorageSaveRepository();

  private settings: UserSettings;
  private engineManager: EngineManager | null = null;
  private scene: Scene | null = null;
  private instrumentation: SceneInstrumentation | null = null;
  private physicsManager: PhysicsManager | null = null;
  private cameraRig: CameraRig | null = null;
  private worldManager: WorldManager | null = null;
  private hudController: HudController | null = null;

  private isPaused = false;
  private lastDiagTick = 0;
  private lastAdaptiveTick = 0;
  private readonly onVisibilityChangeBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.settings = this.saveRepo.loadSettings();
    this.hudController = new HudController(this.bus, this.saveRepo, this.settings);
    this.onVisibilityChangeBound = () => this.handleVisibilityChange();
  }

  public async start(): Promise<void> {
    try {
      this.bus.emit('loading:progress', { percent: 12, message: 'Checking WebGL2 & WebAssembly…' });
      const check = checkRuntimeCapabilities();
      if (!check.ok) {
        throw new Error(check.reason ?? 'Device graphics/WASM capability check failed.');
      }

      const preset = GRAPHICS_PRESETS[this.settings.graphicsQuality];

      this.bus.emit('loading:progress', { percent: 30, message: 'Starting Babylon.js engine…' });
      this.engineManager = new EngineManager(this.canvas, preset, {
        onContextLost: () => {
          this.isPaused = true;
        },
        onContextRestored: () => {
          this.isPaused = false;
        },
      });

      this.scene = new Scene(this.engineManager.engine);
      this.instrumentation = new SceneInstrumentation(this.scene);

      this.bus.emit('loading:progress', {
        percent: 55,
        message: 'Loading Havok Physics V2 (WASM)…',
      });
      this.physicsManager = new PhysicsManager();
      await this.physicsManager.initialize(this.scene);

      this.bus.emit('loading:progress', {
        percent: 80,
        message: 'Building 150m × 150m starter sector…',
      });
      this.cameraRig = new CameraRig(this.scene, this.canvas);
      this.worldManager = new WorldManager(this.scene);
      this.worldManager.build(preset);

      this.bindAppEvents();
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

      this.bus.emit('loading:progress', { percent: 100, message: 'Ready' });
      this.bus.emit('loading:ready', { havokReady: this.physicsManager.isReady() });

      this.engineManager.engine.runRenderLoop(() => this.tick());
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.bus.emit('error:fatal', {
        title: 'Engine Startup Failed',
        message: err.message,
        details: err.stack,
      });
    }
  }

  private bindAppEvents(): void {
    this.bus.on('settings:changed', (nextSettings) => {
      const qualityChanged = nextSettings.graphicsQuality !== this.settings.graphicsQuality;
      this.settings = nextSettings;

      if (qualityChanged && this.engineManager && this.worldManager) {
        const preset = GRAPHICS_PRESETS[nextSettings.graphicsQuality];
        this.engineManager.setPreset(preset);
        this.worldManager.applyGraphicsPreset(preset);
      }

      if (!nextSettings.adaptiveResolution && this.engineManager) {
        this.engineManager.setAdaptiveMultiplier(1.0);
      }
    });

    this.bus.on('physics:spawnTestBody', () => {
      this.worldManager?.spawnPhysicsTestCrate();
    });
  }

  private tick(): void {
    if (this.isPaused || !this.scene || !this.engineManager) return;

    this.scene.render();

    const now = performance.now();
    const fps = this.engineManager.engine.getFps();

    if (now - this.lastDiagTick >= 350) {
      this.lastDiagTick = now;
      this.bus.emit('diagnostics:update', {
        fps,
        drawCalls: this.instrumentation?.drawCallsCounter.current ?? 0,
        activeTriangles: Math.round(this.scene.getActiveIndices() / 3),
        renderScaleLabel: this.engineManager.getEffectiveScaleLabel(),
        havokReady: this.physicsManager?.isReady() ?? false,
        activePhysicsBodies: this.worldManager?.getActiveDynamicBodyCount() ?? 0,
      });
    }

    if (
      this.settings.adaptiveResolution &&
      now - this.lastAdaptiveTick >= PERFORMANCE_TARGETS.ADAPTIVE_CHECK_INTERVAL_MS
    ) {
      this.lastAdaptiveTick = now;
      this.adjustAdaptiveScale(fps);
    }
  }

  private adjustAdaptiveScale(fps: number): void {
    if (!this.engineManager) return;
    const current = this.engineManager.getAdaptiveMultiplier();

    if (fps > 0 && fps < PERFORMANCE_TARGETS.MIN_FPS_MOBILE - 2) {
      this.engineManager.setAdaptiveMultiplier(
        Math.max(PERFORMANCE_TARGETS.MIN_DYNAMIC_SCALE, current - 0.08),
      );
    } else if (fps >= PERFORMANCE_TARGETS.GOAL_FPS_MOBILE + 5 && current < 1.0) {
      this.engineManager.setAdaptiveMultiplier(
        Math.min(PERFORMANCE_TARGETS.MAX_DYNAMIC_SCALE, current + 0.05),
      );
    }
  }

  private handleVisibilityChange(): void {
    this.isPaused = document.hidden;
  }

  public dispose(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    this.worldManager?.dispose();
    this.cameraRig?.dispose();
    this.instrumentation?.dispose();
    this.scene?.dispose();
    this.engineManager?.dispose();
    this.bus.clear();
    this.hudController = null;
  }
}
