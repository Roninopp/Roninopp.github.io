import { Scene } from '@babylonjs/core/scene';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PERFORMANCE_TARGETS, WORLD_CONFIG } from '../config/gameConstants';
import { GRAPHICS_PRESETS } from '../config/graphicsPresets';
import { checkRuntimeCapabilities } from '../config/platform';
import type {
  CharacterAssetMode,
  GameEventMap,
  InteractPromptPayload,
  PlayerLocomotionState,
  UserSettings,
  WorldZoneName,
} from '../types/events';
import { CameraRig } from '../player/CameraRig';
import { CharacterAvatar } from '../player/CharacterAvatar';
import { FlashlightSystem } from '../player/FlashlightSystem';
import { InputManager } from '../player/InputManager';
import { PlayerController } from '../player/PlayerController';
import { WorldManager } from '../world/WorldManager';
import { HudController } from '../ui/HudController';
import { LocalStorageSaveRepository, type ISaveRepository } from '../ui/SaveRepository';
import { TouchControlsUI } from '../ui/TouchControlsUI';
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
  private worldManager: WorldManager | null = null;
  private inputManager: InputManager | null = null;
  private touchControls: TouchControlsUI | null = null;
  private characterAvatar: CharacterAvatar | null = null;
  private playerController: PlayerController | null = null;
  private cameraRig: CameraRig | null = null;
  private flashlight: FlashlightSystem | null = null;

  private characterAssetMode: CharacterAssetMode = 'fallback-rig';
  private lastEmittedState: PlayerLocomotionState | null = null;
  private lastEmittedZone: WorldZoneName | null = null;
  private activeInteractPrompt: InteractPromptPayload | null = null;
  private readonly cameraAnchorScratch = new Vector3();

  private isPaused = false;
  private lastFrameTime = 0;
  private lastDiagTick = 0;
  private lastVitalsTick = 0;
  private lastAdaptiveTick = 0;
  private readonly onVisibilityChangeBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.settings = this.saveRepo.loadSettings();
    new HudController(this.bus, this.saveRepo, this.settings);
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

      this.bus.emit('loading:progress', { percent: 24, message: 'Starting Babylon.js engine…' });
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
        percent: 42,
        message: 'Loading Havok Physics V2 (WASM)…',
      });
      this.physicsManager = new PhysicsManager();
      await this.physicsManager.initialize(this.scene);

      this.bus.emit('loading:progress', {
        percent: 62,
        message: 'Building abandoned house, road & rainstorm…',
      });
      this.worldManager = new WorldManager(this.scene);
      this.worldManager.build(preset);
      this.worldManager.setLightningEnabled(this.settings.lightningEnabled);

      this.bus.emit('loading:progress', {
        percent: 82,
        message: 'Loading rigged 3D survivor & flashlight…',
      });
      this.inputManager = new InputManager(this.canvas);
      this.touchControls = new TouchControlsUI(this.inputManager, this.settings.showTouchControls);

      this.characterAvatar = new CharacterAvatar(this.scene);
      const avatarResult = await this.characterAvatar.load();
      this.characterAssetMode = avatarResult.mode;
      this.worldManager.registerPlayerAvatar(avatarResult.shadowCasters);

      this.playerController = new PlayerController(
        this.scene,
        this.physicsManager,
        this.characterAvatar,
      );
      this.cameraRig = new CameraRig(this.scene, this.physicsManager);

      this.flashlight = new FlashlightSystem(this.scene, preset);
      this.flashlight.registerShadowCasters(this.worldManager.getFlashlightShadowCasters());
      // Refresh frozen world/house materials once so they bind the newly created flashlight SpotLight
      this.worldManager.refreshFrozenMaterials();

      this.bindAppEvents();
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

      this.bus.emit('player:vitals', this.playerController.vitals.getSnapshot());
      this.bus.emit('player:state', { state: this.playerController.getLocomotionState() });
      this.bus.emit('player:flashlight', { enabled: this.flashlight.isEnabled() });
      this.bus.emit('world:zone', { zone: this.worldManager.getCurrentZone() });
      this.bus.emit('loading:progress', { percent: 100, message: 'Ready' });
      this.bus.emit('loading:ready', { havokReady: this.physicsManager.isReady() });

      this.lastFrameTime = performance.now();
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
        this.flashlight?.applyGraphicsPreset(preset);
        this.worldManager.applyGraphicsPreset(preset);
      }

      if (!nextSettings.adaptiveResolution && this.engineManager) {
        this.engineManager.setAdaptiveMultiplier(1.0);
      }

      this.worldManager?.setLightningEnabled(nextSettings.lightningEnabled);
      this.touchControls?.setVisible(nextSettings.showTouchControls);
    });

    this.bus.on('physics:spawnTestBody', () => {
      this.worldManager?.spawnPhysicsTestCrate();
    });
  }

  private tick(): void {
    if (this.isPaused || !this.scene || !this.engineManager) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), WORLD_CONFIG.MAX_DELTA_SECONDS);

    if (this.inputManager && this.playerController && this.cameraRig) {
      const inputState = this.inputManager.consumeFrameState();

      if (inputState.flashlightToggleRequested && this.flashlight) {
        const isOn = this.flashlight.toggle();
        this.bus.emit('player:flashlight', { enabled: isOn });
      }

      if (inputState.interactRequested && this.activeInteractPrompt && this.worldManager) {
        this.worldManager.triggerInteract(this.activeInteractPrompt.id);
      }

      this.playerController.update(dt, inputState, this.cameraRig.getYaw());

      const anchor = this.playerController.getCameraAnchorPosition(this.cameraAnchorScratch);
      this.cameraRig.update(
        dt,
        anchor,
        inputState.lookDeltaX,
        inputState.lookDeltaY,
        inputState.zoomDelta,
      );

      const feetPos = this.playerController.getFeetPosition();
      const aimDir = this.cameraRig.camera.getDirection(Vector3.Forward());
      this.flashlight?.update(dt, feetPos, this.playerController.getIsCrouching(), aimDir);
      this.worldManager?.update(dt, feetPos);

      // Contextual door interact prompt
      const nextPrompt = this.worldManager?.getNearestInteractPrompt(feetPos) ?? null;
      if (
        nextPrompt?.id !== this.activeInteractPrompt?.id ||
        nextPrompt?.label !== this.activeInteractPrompt?.label
      ) {
        this.activeInteractPrompt = nextPrompt;
        this.touchControls?.setInteractPrompt(nextPrompt);
        this.bus.emit('interact:prompt', nextPrompt);
      }

      const nextZone = this.worldManager?.getCurrentZone() ?? 'FOREST ROAD';
      if (nextZone !== this.lastEmittedZone) {
        this.lastEmittedZone = nextZone;
        this.bus.emit('world:zone', { zone: nextZone });
      }

      const vitalsSnap = this.playerController.vitals.getSnapshot();
      this.touchControls?.syncButtonStates(
        this.playerController.getIsCrouching(),
        vitalsSnap.exhausted,
        this.flashlight?.isEnabled() ?? false,
      );

      const nextState = this.playerController.getLocomotionState();
      if (nextState !== this.lastEmittedState) {
        this.lastEmittedState = nextState;
        this.bus.emit('player:state', { state: nextState });
      }

      if (now - this.lastVitalsTick >= 100) {
        this.lastVitalsTick = now;
        this.bus.emit('player:vitals', vitalsSnap);
      }
    }

    this.scene.render();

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
        characterAssetMode: this.characterAssetMode,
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
    if (this.isPaused) {
      this.inputManager?.resetAllInputs();
    } else {
      this.lastFrameTime = performance.now();
    }
  }

  public dispose(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    this.flashlight?.dispose();
    this.touchControls?.dispose();
    this.inputManager?.dispose();
    this.playerController?.dispose();
    this.characterAvatar?.dispose();
    this.worldManager?.dispose();
    this.cameraRig?.dispose();
    this.instrumentation?.dispose();
    this.scene?.dispose();
    this.engineManager?.dispose();
    this.bus.clear();
  }
}
