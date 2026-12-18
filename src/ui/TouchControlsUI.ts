import { isMobileDevice } from '../config/platform';
import type { InputManager } from '../player/InputManager';
import type { InteractPromptPayload } from '../types/events';
import type { VehicleHudSnapshot } from '../vehicles/vehicleTypes';
import type { WeaponHudSnapshot } from '../weapons/weaponTypes';
import { VehicleHudOverlay } from './VehicleHudOverlay';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

export class TouchControlsUI {
  private readonly input: InputManager;
  private readonly controlsRoot = requireEl<HTMLDivElement>('touch-controls');
  private readonly joystickZone = requireEl<HTMLDivElement>('joystick-zone');
  private readonly joystickBase = requireEl<HTMLDivElement>('joystick-base');
  private readonly joystickKnob = requireEl<HTMLDivElement>('joystick-knob');
  private readonly lookZone = requireEl<HTMLDivElement>('camera-look-zone');

  private readonly btnJump = requireEl<HTMLButtonElement>('btn-touch-jump');
  private readonly btnSprint = requireEl<HTMLButtonElement>('btn-touch-sprint');
  private readonly btnCrouch = requireEl<HTMLButtonElement>('btn-touch-crouch');
  private readonly btnFlashlight = requireEl<HTMLButtonElement>('btn-touch-flashlight');
  private readonly btnAttack = requireEl<HTMLButtonElement>('btn-touch-attack');
  private readonly btnAim = requireEl<HTMLButtonElement>('btn-touch-aim');
  private readonly btnReload = requireEl<HTMLButtonElement>('btn-touch-reload');
  private readonly btnSwap = requireEl<HTMLButtonElement>('btn-touch-swap');
  private readonly btnInteract = requireEl<HTMLButtonElement>('btn-interact');

  private readonly rotateOverlay = requireEl<HTMLDivElement>('rotate-overlay');
  private readonly btnLockLandscape = requireEl<HTMLButtonElement>('btn-lock-landscape');
  private readonly btnContinuePortrait = requireEl<HTMLButtonElement>('btn-continue-portrait');

  private readonly vehicleOverlay: VehicleHudOverlay;

  private joystickPointerId: number | null = null;
  private attackPointerId: number | null = null;
  private joystickCenterX = 0;
  private joystickCenterY = 0;
  private readonly joystickMaxRadius = 46;

  private readonly lookPointers = new Map<number, { x: number; y: number }>();
  private lastPinchDistance: number | null = null;

  private isDriving = false;
  private portraitDismissed = false;
  private readonly onResizeBound: () => void;

  constructor(input: InputManager, initiallyVisible: boolean) {
    this.input = input;
    this.vehicleOverlay = new VehicleHudOverlay(input, this.controlsRoot);
    this.setVisible(initiallyVisible);

    this.bindJoystick();
    this.bindLookZone();
    this.bindActionButtons();
    this.bindOrientationOverlay();

    this.onResizeBound = () => this.updateOrientationPrompt();
    window.addEventListener('resize', this.onResizeBound, { passive: true });
    window.addEventListener('orientationchange', this.onResizeBound, { passive: true });
    this.updateOrientationPrompt();
  }

  public setVisible(visible: boolean): void {
    this.controlsRoot.classList.toggle('hidden', !visible);
  }

  /**
   * Swaps touch controls cleanly between on-foot combat buttons and driving controls
   * (steer L/R, GAS, BRAKE/REV, HANDBRAKE, LIGHTS, EXIT) while preserving drag-to-look.
   */
  public setDrivingMode(driving: boolean): void {
    if (this.isDriving === driving) return;
    this.isDriving = driving;

    if (driving) {
      this.joystickPointerId = null;
      this.attackPointerId = null;
      this.joystickKnob.style.transform = 'translate(-50%, -50%)';
      this.input.setTouchMove(0, 0);
      this.input.setTouchAttackHeld(false);

      this.joystickZone.classList.add('hidden');
      this.btnJump.classList.add('hidden');
      this.btnSprint.classList.add('hidden');
      this.btnCrouch.classList.add('hidden');
      this.btnFlashlight.classList.add('hidden');
      this.btnAttack.classList.add('hidden');
      this.btnAim.classList.add('hidden');
      this.btnReload.classList.add('hidden');
      this.btnSwap.classList.add('hidden');
      this.btnInteract.classList.add('hidden');
    } else {
      this.joystickZone.classList.remove('hidden');
      this.btnJump.classList.remove('hidden');
      this.btnSprint.classList.remove('hidden');
      this.btnCrouch.classList.remove('hidden');
      this.btnFlashlight.classList.remove('hidden');
      this.btnAttack.classList.remove('hidden');
    }

    this.vehicleOverlay.setDrivingMode(driving);
  }

  public renderVehicleHud(snapshot: VehicleHudSnapshot): void {
    this.setDrivingMode(snapshot.isDriving);
    this.vehicleOverlay.renderHud(snapshot);
  }

  public syncButtonStates(
    isCrouching: boolean,
    isSprintExhausted: boolean,
    flashlightOn: boolean,
    weapon: WeaponHudSnapshot,
  ): void {
    if (this.isDriving) return;

    this.btnSprint.classList.toggle('active', this.input.getTouchSprint());
    this.btnSprint.classList.toggle('exhausted', isSprintExhausted);
    this.btnCrouch.classList.toggle('active', isCrouching);
    this.btnFlashlight.classList.toggle('active', flashlightOn);

    // Combat button states adapt cleanly across Knife, 9mm Pistol (2X), and M416 Rifle (AIM)
    this.btnAttack.textContent = weapon.isMelee ? 'SLASH' : 'FIRE';
    this.btnAim.classList.toggle('hidden', weapon.isMelee);
    this.btnAim.textContent = weapon.hasScopeOverlay ? '2X' : 'AIM';
    this.btnAim.classList.toggle('active', weapon.isAiming);
    this.btnReload.classList.toggle('hidden', weapon.isMelee);
    this.btnReload.classList.toggle('active', weapon.isReloading);
    this.btnSwap.classList.toggle('hidden', weapon.nextWeaponLabel === null);
    if (weapon.nextWeaponLabel) {
      this.btnSwap.textContent = weapon.nextWeaponLabel;
    }
  }

  public setInteractPrompt(prompt: InteractPromptPayload | null): void {
    if (!prompt || this.isDriving) {
      this.btnInteract.classList.add('hidden');
      return;
    }
    this.btnInteract.textContent = isMobileDevice() ? prompt.label : `[E] ${prompt.label}`;
    this.btnInteract.classList.remove('hidden');
  }

  private bindJoystick(): void {
    this.joystickZone.addEventListener('pointerdown', (e) => {
      if (this.joystickPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();

      this.joystickPointerId = e.pointerId;
      this.joystickZone.setPointerCapture(e.pointerId);

      const rect = this.joystickBase.getBoundingClientRect();
      this.joystickCenterX = rect.left + rect.width * 0.5;
      this.joystickCenterY = rect.top + rect.height * 0.5;
      this.updateJoystickFromPoint(e.clientX, e.clientY);
    });

    this.joystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joystickPointerId) return;
      e.preventDefault();
      this.updateJoystickFromPoint(e.clientX, e.clientY);
    });

    const releaseJoystick = (e: PointerEvent): void => {
      if (e.pointerId !== this.joystickPointerId) return;
      this.joystickPointerId = null;
      this.joystickKnob.style.transform = 'translate(-50%, -50%)';
      this.input.setTouchMove(0, 0);
    };

    this.joystickZone.addEventListener('pointerup', releaseJoystick);
    this.joystickZone.addEventListener('pointercancel', releaseJoystick);
  }

  private updateJoystickFromPoint(clientX: number, clientY: number): void {
    const dx = clientX - this.joystickCenterX;
    const dy = clientY - this.joystickCenterY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.joystickMaxRadius);
    const angle = Math.atan2(dy, dx);

    const offsetX = Math.cos(angle) * clamped;
    const offsetY = Math.sin(angle) * clamped;
    this.joystickKnob.style.transform = `translate(calc(-50% + ${offsetX}px), calc(-50% + ${offsetY}px))`;

    const normX = offsetX / this.joystickMaxRadius;
    const normY = -offsetY / this.joystickMaxRadius;
    this.input.setTouchMove(normX, normY);
  }

  private bindLookZone(): void {
    this.lookZone.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();

      this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.lookZone.setPointerCapture(e.pointerId);

      if (this.lookPointers.size === 2) {
        this.lastPinchDistance = this.computePinchDistance();
      }
    });

    this.lookZone.addEventListener('pointermove', (e) => {
      if (!this.lookPointers.has(e.pointerId)) return;
      e.preventDefault();

      const prev = this.lookPointers.get(e.pointerId);
      if (!prev) return;

      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this.lookPointers.size === 1) {
        this.input.addLookDelta(dx, dy);
      } else if (this.lookPointers.size === 2) {
        const dist = this.computePinchDistance();
        if (this.lastPinchDistance !== null && dist !== null) {
          this.input.addZoomDelta((this.lastPinchDistance - dist) * 0.018);
        }
        this.lastPinchDistance = dist;
      }
    });

    const releaseLook = (e: PointerEvent): void => {
      if (!this.lookPointers.has(e.pointerId)) return;
      this.lookPointers.delete(e.pointerId);
      if (this.lookPointers.size < 2) {
        this.lastPinchDistance = null;
      }
    };

    this.lookZone.addEventListener('pointerup', releaseLook);
    this.lookZone.addEventListener('pointercancel', releaseLook);
  }

  private computePinchDistance(): number | null {
    const pts = Array.from(this.lookPointers.values());
    if (pts.length < 2) return null;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  private bindActionButtons(): void {
    this.btnJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.queueJump();
    });

    this.btnSprint.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const next = !this.input.getTouchSprint();
      this.input.setTouchSprint(next);
      this.btnSprint.classList.toggle('active', next);
    });

    this.btnCrouch.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const crouching = this.input.toggleCrouch();
      this.btnCrouch.classList.toggle('active', crouching);
    });

    this.btnFlashlight.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.queueFlashlightToggle();
    });

    // Supports both tap (knife/pistol) and hold-to-fire (full-auto M416)
    this.btnAttack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.attackPointerId = e.pointerId;
      try {
        this.btnAttack.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if browser rejects pointer capture
      }
      this.input.setTouchAttackHeld(true);
      this.input.queueAttack();
    });

    const releaseAttack = (e: PointerEvent): void => {
      if (this.attackPointerId !== null && e.pointerId !== this.attackPointerId) return;
      this.attackPointerId = null;
      this.input.setTouchAttackHeld(false);
    };

    this.btnAttack.addEventListener('pointerup', releaseAttack);
    this.btnAttack.addEventListener('pointercancel', releaseAttack);
    this.btnAttack.addEventListener('lostpointercapture', releaseAttack);

    this.btnAim.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const next = !this.input.getTouchAim();
      this.input.setTouchAim(next);
      this.btnAim.classList.toggle('active', next);
    });

    this.btnReload.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.queueReload();
    });

    this.btnSwap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.attackPointerId = null;
      this.input.setTouchAttackHeld(false);
      this.input.setTouchAim(false);
      this.input.queueSwapWeapon();
    });

    this.btnInteract.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.queueInteract();
    });
  }

  private bindOrientationOverlay(): void {
    this.btnLockLandscape.addEventListener('click', () => {
      void this.requestLandscapeFullscreen();
    });

    this.btnContinuePortrait.addEventListener('click', () => {
      this.portraitDismissed = true;
      this.rotateOverlay.classList.remove('visible');
    });
  }

  private async requestLandscapeFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: 'landscape' | 'portrait') => Promise<void>;
      };
      if (typeof orientation?.lock === 'function') {
        await orientation.lock('landscape');
      }
    } catch {
      // User can rotate device physically if browser denies orientation lock
    } finally {
      this.updateOrientationPrompt();
    }
  }

  private updateOrientationPrompt(): void {
    const isPortrait = window.innerHeight > window.innerWidth;
    if (!isPortrait) {
      this.portraitDismissed = false;
      this.rotateOverlay.classList.remove('visible');
      return;
    }

    const shouldPrompt = isMobileDevice() && !this.portraitDismissed;
    this.rotateOverlay.classList.toggle('visible', shouldPrompt);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('orientationchange', this.onResizeBound);
    this.vehicleOverlay.dispose();
  }
}
