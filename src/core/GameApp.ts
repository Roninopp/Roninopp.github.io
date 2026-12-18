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
import { CombatTargetRegistry } from '../weapons/CombatTargetRegistry';
import { STUDY_PISTOL_PICKUP_ID, WeaponSystem } from '../weapons/WeaponSystem';
import { WorldManager } from '../world/WorldManager';
import { ZombieDirector } from '../zombies/ZombieDirector';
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
  private combatTargets: CombatTargetRegistry | null = null;
  private weaponSystem: WeaponSystem | null = null;
  private zombieDirector: ZombieDirector | null = null;

  private characterAssetMode: CharacterAssetMode = 'fallback-rig';
  private lastEmittedState: PlayerLocomotionState | null = null;
  private lastEmittedZone: WorldZoneName | null = null;
  private activeInteractPrompt: InteractPromptPayload | null = null;
  private forceFaceCamera = false;
  private wasPlayerDead = false;
  private readonly cameraAnchorScratch = new Vector3();

  private isPaused = false;
  private lastFrameTime = 0;
  private lastDiagTick = 0;
  private lastVitalsTick = 0;
  private lastWeaponHudTick = 0;
  private lastZombieHudTick = 0;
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
          this.inputManager?.resetAllInputs();
        },
        onContextRestored: () => {
          this.isPaused = false;
          this.lastFrameTime = performance.now();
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
        message: 'Loading abandoned house, glTF vehicles & roadblocks…',
      });
      this.worldManager = new WorldManager(this.scene);
      await this.worldManager.build(preset);
      this.worldManager.setLightningEnabled(this.settings.lightningEnabled);

      this.bus.emit('loading:progress', {
        percent: 80,
        message: 'Loading survivor, weapons & zombie AI director…',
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

      this.combatTargets = new CombatTargetRegistry();
      const targetCasters = this.combatTargets.spawnPhase4PracticeTargets(this.scene);
      this.worldManager.registerShadowCasters(targetCasters);

      this.zombieDirector = new ZombieDirector(this.scene, this.combatTargets);

      this.weaponSystem = new WeaponSystem(
        this.scene,
        this.physicsManager,
        this.combatTargets,
        this.characterAvatar.getWeaponAttachNode(),
      );
      // Connect rifle grip & foregrip TransformNodes for two-handed analytic 2-bone IK
      this.characterAvatar.setTwoHandGripNodes(this.weaponSystem.getTwoHandGripNodes());

      this.flashlight = new FlashlightSystem(this.scene, preset);
      this.flashlight.registerShadowCasters(this.worldManager.getFlashlightShadowCasters());
      this.flashlight.registerShadowCasters(targetCasters);
      // Refresh frozen world, house, and shared glTF Atlas materials so they bind the flashlight
      this.worldManager.refreshFrozenMaterials();

      this.bindAppEvents();
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

      this.bus.emit('player:vitals', this.playerController.vitals.getSnapshot());
      this.bus.emit('player:state', { state: this.playerController.getLocomotionState() });
      this.bus.emit('player:flashlight', { enabled: this.flashlight.isEnabled() });
      this.bus.emit('world:zone', { zone: this.worldManager.getCurrentZone() });
      this.bus.emit('combat:weapon', this.weaponSystem.getHudSnapshot());
      this.bus.emit('zombies:hud', this.zombieDirector.getHudSnapshot());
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

    this.bus.on('player:respawn', () => {
      this.handlePlayerRespawn();
    });
  }

  private handlePlayerRespawn(): void {
    if (!this.playerController) return;
    this.playerController.respawn();
    this.zombieDirector?.reset();
    this.weaponSystem?.resetForRespawn();
    this.inputManager?.resetAllInputs();
    this.inputManager?.setTouchAim(false);
    this.cameraRig?.setAiming(false);
    this.characterAvatar?.setScopeHidden(false);
    this.forceFaceCamera = false;
    this.wasPlayerDead = false;

    this.bus.emit('player:vitals', this.playerController.vitals.getSnapshot());
    if (this.weaponSystem) {
      this.bus.emit('combat:weapon', this.weaponSystem.getHudSnapshot());
    }
    if (this.zombieDirector) {
      this.bus.emit('zombies:hud', this.zombieDirector.getHudSnapshot());
    }
  }

  private tick(): void {
    if (this.isPaused || !this.scene || !this.engineManager) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), WORLD_CONFIG.MAX_DELTA_SECONDS);

    if (this.inputManager && this.playerController && this.cameraRig) {
      const inputState = this.inputManager.consumeFrameState();
      const playerAlive = !this.playerController.vitals.isDead();

      if (playerAlive) {
        if (inputState.flashlightToggleRequested && this.flashlight) {
          const isOn = this.flashlight.toggle();
          this.bus.emit('player:flashlight', { enabled: isOn });
        }

        if (inputState.interactRequested && this.activeInteractPrompt) {
          if (this.activeInteractPrompt.id === STUDY_PISTOL_PICKUP_ID && this.weaponSystem) {
            const picked = this.weaponSystem.tryCollectPickup(this.activeInteractPrompt.id);
            if (picked.collected && picked.toastMessage) {
              this.bus.emit('combat:toast', { message: picked.toastMessage });
              this.bus.emit('combat:weapon', this.weaponSystem.getHudSnapshot());
            }
          } else {
            this.worldManager?.triggerInteract(this.activeInteractPrompt.id);
          }
        }

        this.playerController.update(dt, inputState, this.cameraRig.getYaw(), this.forceFaceCamera);

        const anchor = this.playerController.getCameraAnchorPosition(this.cameraAnchorScratch);
        this.cameraRig.update(
          dt,
          anchor,
          inputState.lookDeltaX,
          inputState.lookDeltaY,
          inputState.zoomDelta,
        );
      }

      const feetPos = this.playerController.getFeetPosition();
      const aimDir = this.cameraRig.camera.getDirection(Vector3.Forward());
      const camRight = this.cameraRig.camera.getDirection(Vector3.Right());
      const camUp = this.cameraRig.camera.getDirection(Vector3.Up());

      if (playerAlive && this.weaponSystem) {
        const weaponStep = this.weaponSystem.update({
          dt,
          playerFeetPos: feetPos,
          playerMoveSpeed: this.playerController.getHorizontalSpeed(),
          cameraPosition: this.cameraRig.camera.position,
          cameraForward: aimDir,
          cameraRight: camRight,
          cameraUp: camUp,
          cameraYaw: this.cameraRig.getYaw(),
          wantsAim: inputState.wantsAim,
          attackRequested: inputState.attackRequested,
          attackHeld: inputState.attackHeld,
          reloadRequested: inputState.reloadRequested,
          swapRequested: inputState.swapWeaponRequested,
          selectSlot: inputState.selectWeaponSlot,
          vitals: this.playerController.vitals,
        });

        this.forceFaceCamera = weaponStep.forceFaceCamera;
        this.cameraRig.setAiming(
          weaponStep.isAiming,
          weaponStep.aimZoomFovRad,
          weaponStep.aimCameraDistance,
        );
        if (weaponStep.recoilPitchRad !== 0 || weaponStep.recoilYawRad !== 0) {
          this.cameraRig.addRecoil(weaponStep.recoilPitchRad, weaponStep.recoilYawRad);
        }
        if (weaponStep.hitEvent) {
          this.bus.emit('combat:hit', weaponStep.hitEvent);
          if (weaponStep.hitEvent.killed && weaponStep.hitEvent.targetId?.startsWith('zombie_')) {
            this.zombieDirector?.registerKill();
            this.weaponSystem.addReserveAmmo(3);
            this.bus.emit('combat:weapon', this.weaponSystem.getHudSnapshot());
            if (this.zombieDirector) {
              this.bus.emit('zombies:hud', this.zombieDirector.getHudSnapshot());
            }
          }
        }

        // Drive one-hand (knife/pistol) or two-hand IK (M416) arm posing with smooth 0.12s blending
        this.characterAvatar?.setCombatPose(
          {
            weaponId: weaponStep.hud.activeWeapon,
            gripMode: weaponStep.gripMode,
            isAiming: weaponStep.isAiming,
            isReloading: weaponStep.hud.isReloading,
            slashProgress: weaponStep.slashProgress,
            recoilKick: weaponStep.recoilKick,
            aimPitchRad: this.cameraRig.getPitch(),
          },
          dt,
        );
        // Hide third-person character only while a full scope overlay (pistol 2X) is active
        this.characterAvatar?.setScopeHidden(
          weaponStep.isAiming && weaponStep.hasScopeOverlay && this.cameraRig.getAimBlend() > 0.65,
        );

        const vitalsSnap = this.playerController.vitals.getSnapshot();
        this.touchControls?.syncButtonStates(
          this.playerController.getIsCrouching(),
          vitalsSnap.exhausted,
          this.flashlight?.isEnabled() ?? false,
          weaponStep.hud,
        );

        if (
          now - this.lastWeaponHudTick >= 70 ||
          inputState.attackRequested ||
          inputState.swapWeaponRequested ||
          inputState.selectWeaponSlot !== null
        ) {
          this.lastWeaponHudTick = now;
          this.bus.emit('combat:weapon', weaponStep.hud);
        }

        if (now - this.lastVitalsTick >= 100) {
          this.lastVitalsTick = now;
          this.bus.emit('player:vitals', vitalsSnap);
        }
      }

      this.combatTargets?.update(dt);
      this.flashlight?.update(dt, feetPos, this.playerController.getIsCrouching(), aimDir);
      this.worldManager?.update(dt, feetPos);

      if (this.zombieDirector) {
        const zStep = this.zombieDirector.update({
          dt,
          playerFeetPos: feetPos,
          frontDoorOpen: this.worldManager?.isFrontDoorOpen() ?? false,
          playerAlive,
        });

        if (playerAlive && zStep.playerDamageTaken > 0) {
          this.playerController.vitals.takeDamage(zStep.playerDamageTaken);
          this.bus.emit('player:damaged', { amount: zStep.playerDamageTaken });
          this.bus.emit('player:vitals', this.playerController.vitals.getSnapshot());
        }

        if (now - this.lastZombieHudTick >= 250) {
          this.lastZombieHudTick = now;
          this.bus.emit('zombies:hud', zStep.hud);
        }

        if (this.playerController.vitals.isDead() && !this.wasPlayerDead) {
          this.wasPlayerDead = true;
          this.inputManager.resetAllInputs();
          this.inputManager.setTouchAim(false);
          this.cameraRig.setAiming(false);
          this.characterAvatar?.setScopeHidden(false);
          this.bus.emit('player:died', { kills: zStep.hud.kills });
        }
      }

      const pickupPrompt = playerAlive
        ? (this.weaponSystem?.getNearestPickupPrompt(feetPos) ?? null)
        : null;
      const doorPrompt = playerAlive
        ? (this.worldManager?.getNearestInteractPrompt(feetPos) ?? null)
        : null;
      const nextPrompt = pickupPrompt ?? doorPrompt;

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

      const nextState = this.playerController.getLocomotionState();
      if (nextState !== this.lastEmittedState) {
        this.lastEmittedState = nextState;
        this.bus.emit('player:state', { state: nextState });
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
    this.weaponSystem?.dispose();
    this.zombieDirector?.dispose();
    this.combatTargets?.dispose();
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

