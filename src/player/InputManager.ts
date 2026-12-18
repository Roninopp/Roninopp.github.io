import { applyRadialDeadzone } from './playerMovementMath';

export interface PlayerInputState {
  moveX: number;
  moveY: number;
  moveMagnitude: number;
  wantsSprint: boolean;
  isCrouching: boolean;
  forceWalk: boolean;
  jumpRequested: boolean;
  interactRequested: boolean;
  flashlightToggleRequested: boolean;
  attackRequested: boolean;
  attackHeld: boolean;
  wantsAim: boolean;
  reloadRequested: boolean;
  swapWeaponRequested: boolean;
  selectWeaponSlot: 1 | 2 | 3 | null;
  vehicleThrottle: number;
  vehicleBrakeReverse: number;
  vehicleSteer: number;
  vehicleHandbrake: boolean;
  vehicleExitRequested: boolean;
  vehicleHeadlightToggleRequested: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  zoomDelta: number;
}

export class InputManager {
  private readonly keysDown = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprintActive = false;
  private touchAimActive = false;
  private touchAttackHeld = false;
  private mouseAimActive = false;
  private mouseAttackHeld = false;
  private keyboardAttackHeld = false;
  private crouchToggled = false;
  private jumpQueued = false;
  private interactQueued = false;
  private flashlightToggleQueued = false;
  private attackQueued = false;
  private reloadQueued = false;
  private swapWeaponQueued = false;
  private selectWeaponSlotQueued: 1 | 2 | 3 | null = null;

  // Vehicle touch control states (reset on pause, blur, exit, or death)
  private touchVehicleThrottle = false;
  private touchVehicleBrake = false;
  private touchVehicleSteerLeft = false;
  private touchVehicleSteerRight = false;
  private touchVehicleHandbrake = false;
  private vehicleExitQueued = false;
  private vehicleHeadlightQueued = false;

  private pendingLookX = 0;
  private pendingLookY = 0;
  private pendingZoom = 0;

  private isMouseLooking = false;
  private mousePointerId: number | null = null;
  private mouseDownButton = -1;
  private mouseDownTime = 0;
  private mouseDragDistance = 0;
  private lastMouseX = 0;
  private lastMouseY = 0;

  private readonly canvas: HTMLCanvasElement;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => this.resetAllInputs();
    this.onPointerDownBound = (e) => this.handleCanvasPointerDown(e);
    this.onPointerMoveBound = (e) => this.handleCanvasPointerMove(e);
    this.onPointerUpBound = (e) => this.handleCanvasPointerUp(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => e.preventDefault();

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
  }

  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = Math.max(-1, Math.min(1, x));
    this.touchMoveY = Math.max(-1, Math.min(1, y));
  }

  public setTouchSprint(active: boolean): void {
    this.touchSprintActive = active;
    if (active) {
      this.crouchToggled = false;
      this.touchAimActive = false;
    }
  }

  public getTouchSprint(): boolean {
    return this.touchSprintActive;
  }

  public setTouchAim(active: boolean): void {
    this.touchAimActive = active;
    if (active) {
      this.touchSprintActive = false;
    }
  }

  public getTouchAim(): boolean {
    return this.touchAimActive;
  }

  public setTouchAttackHeld(active: boolean): void {
    this.touchAttackHeld = active;
  }

  public setTouchVehicleThrottle(active: boolean): void {
    this.touchVehicleThrottle = active;
  }

  public setTouchVehicleBrake(active: boolean): void {
    this.touchVehicleBrake = active;
  }

  public setTouchVehicleSteerLeft(active: boolean): void {
    this.touchVehicleSteerLeft = active;
  }

  public setTouchVehicleSteerRight(active: boolean): void {
    this.touchVehicleSteerRight = active;
  }

  public setTouchVehicleHandbrake(active: boolean): void {
    this.touchVehicleHandbrake = active;
  }

  public queueVehicleExit(): void {
    this.vehicleExitQueued = true;
  }

  public queueVehicleHeadlightToggle(): void {
    this.vehicleHeadlightQueued = true;
  }

  public toggleCrouch(): boolean {
    this.crouchToggled = !this.crouchToggled;
    if (this.crouchToggled) {
      this.touchSprintActive = false;
    }
    return this.crouchToggled;
  }

  public setCrouching(active: boolean): void {
    this.crouchToggled = active;
  }

  public isCrouching(): boolean {
    return this.crouchToggled;
  }

  public queueJump(): void {
    this.jumpQueued = true;
  }

  public queueInteract(): void {
    this.interactQueued = true;
  }

  public queueFlashlightToggle(): void {
    this.flashlightToggleQueued = true;
  }

  public queueAttack(): void {
    this.attackQueued = true;
  }

  public queueReload(): void {
    this.reloadQueued = true;
  }

  public queueSwapWeapon(): void {
    this.swapWeaponQueued = true;
  }

  public addLookDelta(deltaX: number, deltaY: number): void {
    this.pendingLookX += deltaX;
    this.pendingLookY += deltaY;
  }

  public addZoomDelta(delta: number): void {
    this.pendingZoom += delta;
  }

  public consumeFrameState(): PlayerInputState {
    let kbX = 0;
    let kbY = 0;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) kbX += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) kbX -= 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) kbY += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) kbY -= 1;

    const kbMag = Math.hypot(kbX, kbY);
    const hasKb = kbMag > 0;
    const rawX = hasKb ? kbX / kbMag : this.touchMoveX;
    const rawY = hasKb ? kbY / kbMag : this.touchMoveY;
    const filtered = applyRadialDeadzone(rawX, rawY, hasKb ? 0 : 0.14);
    const moveMagnitude = Math.hypot(filtered.x, filtered.y);

    const kbSprint = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const forceWalk = this.keysDown.has('AltLeft') || this.keysDown.has('AltRight');
    const wantsAim = this.touchAimActive || this.mouseAimActive;
    const attackHeld = this.touchAttackHeld || this.mouseAttackHeld || this.keyboardAttackHeld;

    const touchSteerBtn =
      (this.touchVehicleSteerRight ? 1 : 0) - (this.touchVehicleSteerLeft ? 1 : 0);
    const vehicleSteer =
      touchSteerBtn !== 0 ? touchSteerBtn : kbX !== 0 ? Math.sign(kbX) : filtered.x;
    const vehicleThrottle =
      this.touchVehicleThrottle || this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')
        ? 1
        : 0;
    const vehicleBrakeReverse =
      this.touchVehicleBrake || this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')
        ? 1
        : 0;
    const vehicleHandbrake = this.touchVehicleHandbrake || this.keysDown.has('Space');

    const state: PlayerInputState = {
      moveX: filtered.x,
      moveY: filtered.y,
      moveMagnitude,
      wantsSprint: (kbSprint || this.touchSprintActive) && !wantsAim,
      isCrouching: this.crouchToggled,
      forceWalk,
      jumpRequested: this.jumpQueued,
      interactRequested: this.interactQueued,
      flashlightToggleRequested: this.flashlightToggleQueued,
      attackRequested: this.attackQueued,
      attackHeld,
      wantsAim,
      reloadRequested: this.reloadQueued,
      swapWeaponRequested: this.swapWeaponQueued,
      selectWeaponSlot: this.selectWeaponSlotQueued,
      vehicleThrottle,
      vehicleBrakeReverse,
      vehicleSteer: Math.max(-1, Math.min(1, vehicleSteer)),
      vehicleHandbrake,
      vehicleExitRequested: this.vehicleExitQueued,
      vehicleHeadlightToggleRequested: this.vehicleHeadlightQueued,
      lookDeltaX: this.pendingLookX,
      lookDeltaY: this.pendingLookY,
      zoomDelta: this.pendingZoom,
    };

    this.jumpQueued = false;
    this.interactQueued = false;
    this.flashlightToggleQueued = false;
    this.attackQueued = false;
    this.reloadQueued = false;
    this.swapWeaponQueued = false;
    this.selectWeaponSlotQueued = null;
    this.vehicleExitQueued = false;
    this.vehicleHeadlightQueued = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pendingZoom = 0;

    return state;
  }

  public resetVehicleTouchInputs(): void {
    this.touchVehicleThrottle = false;
    this.touchVehicleBrake = false;
    this.touchVehicleSteerLeft = false;
    this.touchVehicleSteerRight = false;
    this.touchVehicleHandbrake = false;
    this.vehicleExitQueued = false;
    this.vehicleHeadlightQueued = false;
  }

  public resetAllInputs(): void {
    this.keysDown.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAttackHeld = false;
    this.mouseAttackHeld = false;
    this.keyboardAttackHeld = false;
    this.mouseAimActive = false;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.flashlightToggleQueued = false;
    this.attackQueued = false;
    this.reloadQueued = false;
    this.swapWeaponQueued = false;
    this.selectWeaponSlotQueued = null;
    this.resetVehicleTouchInputs();
    this.isMouseLooking = false;
    this.mousePointerId = null;
    this.mouseDownButton = -1;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.isTypingInForm(e.target)) return;

    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      this.queueJump();
    } else if ((e.code === 'KeyC' || e.code === 'ControlLeft') && !e.repeat) {
      this.toggleCrouch();
    } else if (e.code === 'KeyE' && !e.repeat) {
      this.queueInteract();
    } else if (e.code === 'KeyF' && !e.repeat) {
      this.queueFlashlightToggle();
    } else if (e.code === 'KeyR' && !e.repeat) {
      this.queueReload();
    } else if (e.code === 'KeyQ' && !e.repeat) {
      this.queueSwapWeapon();
    } else if (e.code === 'Digit1' && !e.repeat) {
      this.selectWeaponSlotQueued = 1;
    } else if (e.code === 'Digit2' && !e.repeat) {
      this.selectWeaponSlotQueued = 2;
    } else if (e.code === 'Digit3' && !e.repeat) {
      this.selectWeaponSlotQueued = 3;
    } else if (e.code === 'KeyJ') {
      this.keyboardAttackHeld = true;
      if (!e.repeat) {
        this.queueAttack();
      }
    }

    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (e.code === 'KeyJ') {
      this.keyboardAttackHeld = false;
    }
    this.keysDown.delete(e.code);
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return;
    if (e.button !== 0 && e.button !== 2) return;

    if (e.button === 2) {
      this.mouseAimActive = true;
    } else if (e.button === 0) {
      this.mouseAttackHeld = true;
      if (this.mouseAimActive) {
        // Left click while holding Right-Click Aim fires immediately and sustains full-auto
        this.queueAttack();
        return;
      }
    }

    this.isMouseLooking = true;
    this.mousePointerId = e.pointerId;
    this.mouseDownButton = e.button;
    this.mouseDownTime = performance.now();
    this.mouseDragDistance = 0;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
  }

  private handleCanvasPointerMove(e: PointerEvent): void {
    if (!this.isMouseLooking || e.pointerId !== this.mousePointerId) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.mouseDragDistance += Math.hypot(dx, dy);
    // Cancel hip-fire hold if the player is dragging LMB to orbit the camera
    if (this.mouseDownButton === 0 && !this.mouseAimActive && this.mouseDragDistance > 12) {
      this.mouseAttackHeld = false;
    }
    this.addLookDelta(dx, dy);
  }

  private handleCanvasPointerUp(e: PointerEvent): void {
    if (e.button === 2) {
      this.mouseAimActive = false;
    }
    if (e.button === 0) {
      this.mouseAttackHeld = false;
    }
    if (e.pointerId !== this.mousePointerId) return;

    // Quick left-click on canvas (not a camera drag) triggers attack/fire
    if (
      this.mouseDownButton === 0 &&
      this.mouseDragDistance < 8 &&
      performance.now() - this.mouseDownTime < 220
    ) {
      this.queueAttack();
    }

    this.isMouseLooking = false;
    this.mousePointerId = null;
    this.mouseDownButton = -1;
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    this.addZoomDelta(Math.sign(e.deltaY) * 0.55);
  }

  private isTypingInForm(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
  }
}
