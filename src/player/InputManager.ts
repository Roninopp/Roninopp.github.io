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
  lookDeltaX: number;
  lookDeltaY: number;
  zoomDelta: number;
}

export class InputManager {
  private readonly keysDown = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprintActive = false;
  private crouchToggled = false;
  private jumpQueued = false;
  private interactQueued = false;
  private flashlightToggleQueued = false;

  private pendingLookX = 0;
  private pendingLookY = 0;
  private pendingZoom = 0;

  private isMouseLooking = false;
  private mousePointerId: number | null = null;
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
    }
  }

  public getTouchSprint(): boolean {
    return this.touchSprintActive;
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

    const state: PlayerInputState = {
      moveX: filtered.x,
      moveY: filtered.y,
      moveMagnitude,
      wantsSprint: kbSprint || this.touchSprintActive,
      isCrouching: this.crouchToggled,
      forceWalk,
      jumpRequested: this.jumpQueued,
      interactRequested: this.interactQueued,
      flashlightToggleRequested: this.flashlightToggleQueued,
      lookDeltaX: this.pendingLookX,
      lookDeltaY: this.pendingLookY,
      zoomDelta: this.pendingZoom,
    };

    this.jumpQueued = false;
    this.interactQueued = false;
    this.flashlightToggleQueued = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pendingZoom = 0;

    return state;
  }

  public resetAllInputs(): void {
    this.keysDown.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.flashlightToggleQueued = false;
    this.isMouseLooking = false;
    this.mousePointerId = null;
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
    }

    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return;
    if (e.button !== 0 && e.button !== 2) return;

    this.isMouseLooking = true;
    this.mousePointerId = e.pointerId;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
  }

  private handleCanvasPointerMove(e: PointerEvent): void {
    if (!this.isMouseLooking || e.pointerId !== this.mousePointerId) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.addLookDelta(dx, dy);
  }

  private handleCanvasPointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.mousePointerId) return;
    this.isMouseLooking = false;
    this.mousePointerId = null;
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
