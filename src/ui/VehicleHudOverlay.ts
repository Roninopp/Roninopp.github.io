import type { InputManager } from '../player/InputManager';
import type { VehicleHudSnapshot } from '../vehicles/vehicleTypes';

const VEHICLE_UI_STYLE_ID = 'deadfall-vehicle-ui-styles';

/**
 * Self-contained driving touch control layout (Steer L/R, GAS, BRAKE/REV, HANDBRAKE,
 * LIGHTS, EXIT) mounted inside #touch-controls, plus a bottom-center HUD speedometer.
 * Supports simultaneous multi-touch on mobile landscape without modifying index.html.
 */
export class VehicleHudOverlay {
  private readonly input: InputManager;
  private readonly touchContainer: HTMLDivElement;
  private readonly speedPanel: HTMLDivElement;

  private readonly speedValueEl: HTMLSpanElement;
  private readonly gearBadgeEl: HTMLSpanElement;
  private readonly vehicleNameEl: HTMLSpanElement;
  private readonly btnHeadlights: HTMLButtonElement;
  private readonly btnHandbrake: HTMLButtonElement;

  private lastSpeedKmh = -1;
  private lastGear = '';
  private lastName = '';

  constructor(input: InputManager, touchControlsRoot: HTMLElement) {
    this.input = input;
    this.ensureStyles();

    // 1. Driving touch buttons (mounted inside #touch-controls so Settings toggle controls visibility)
    this.touchContainer = document.createElement('div');
    this.touchContainer.id = 'vehicle-touch-controls';
    this.touchContainer.className = 'veh-touch-layer hidden';

    const leftCluster = document.createElement('div');
    leftCluster.className = 'veh-steer-cluster';

    const btnSteerLeft = this.createButton('◀', 'veh-btn veh-steer');
    const btnSteerRight = this.createButton('▶', 'veh-btn veh-steer');
    leftCluster.append(btnSteerLeft, btnSteerRight);

    const rightCluster = document.createElement('div');
    rightCluster.className = 'veh-right-cluster';

    const utilRow = document.createElement('div');
    utilRow.className = 'veh-util-row';
    this.btnHeadlights = this.createButton('LIGHTS', 'veh-btn veh-util');
    this.btnHandbrake = this.createButton('H-BRK', 'veh-btn veh-util');
    const btnExit = this.createButton('EXIT', 'veh-btn veh-util veh-exit');
    utilRow.append(this.btnHeadlights, this.btnHandbrake, btnExit);

    const pedalRow = document.createElement('div');
    pedalRow.className = 'veh-pedal-row';
    const btnBrake = this.createButton('BRAKE\nREV', 'veh-btn veh-pedal veh-brake');
    const btnGas = this.createButton('GAS', 'veh-btn veh-pedal veh-gas');
    pedalRow.append(btnBrake, btnGas);

    rightCluster.append(utilRow, pedalRow);
    this.touchContainer.append(leftCluster, rightCluster);
    touchControlsRoot.appendChild(this.touchContainer);

    // 2. HUD Speedometer (bottom-center; visible on both mobile and desktop while driving)
    this.speedPanel = document.createElement('div');
    this.speedPanel.id = 'vehicle-speedometer';
    this.speedPanel.className = 'veh-speed-panel hidden';
    this.speedPanel.setAttribute('aria-live', 'polite');

    const topRow = document.createElement('div');
    topRow.className = 'veh-speed-top';
    this.vehicleNameEl = document.createElement('span');
    this.vehicleNameEl.className = 'veh-speed-name';
    this.gearBadgeEl = document.createElement('span');
    this.gearBadgeEl.className = 'veh-gear-badge';
    topRow.append(this.vehicleNameEl, this.gearBadgeEl);

    const readoutRow = document.createElement('div');
    readoutRow.className = 'veh-speed-readout';
    this.speedValueEl = document.createElement('span');
    this.speedValueEl.className = 'veh-speed-num';
    this.speedValueEl.textContent = '0';
    const unitEl = document.createElement('span');
    unitEl.className = 'veh-speed-unit';
    unitEl.textContent = 'KM/H';
    readoutRow.append(this.speedValueEl, unitEl);

    this.speedPanel.append(topRow, readoutRow);
    document.body.appendChild(this.speedPanel);

    // Bind multi-touch hold controls
    this.bindHoldButton(btnSteerLeft, (active) => this.input.setTouchVehicleSteerLeft(active));
    this.bindHoldButton(btnSteerRight, (active) => this.input.setTouchVehicleSteerRight(active));
    this.bindHoldButton(btnGas, (active) => this.input.setTouchVehicleThrottle(active));
    this.bindHoldButton(btnBrake, (active) => this.input.setTouchVehicleBrake(active));
    this.bindHoldButton(this.btnHandbrake, (active) => this.input.setTouchVehicleHandbrake(active));

    this.btnHeadlights.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.queueVehicleHeadlightToggle();
    });

    btnExit.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.input.resetVehicleTouchInputs();
      this.input.queueVehicleExit();
    });
  }

  public setDrivingMode(isDriving: boolean): void {
    this.touchContainer.classList.toggle('hidden', !isDriving);
    this.speedPanel.classList.toggle('hidden', !isDriving);
    if (!isDriving) {
      this.input.resetVehicleTouchInputs();
    }
  }

  public renderHud(snapshot: VehicleHudSnapshot): void {
    this.setDrivingMode(snapshot.isDriving);
    if (!snapshot.isDriving) return;

    if (snapshot.speedKmh !== this.lastSpeedKmh) {
      this.lastSpeedKmh = snapshot.speedKmh;
      this.speedValueEl.textContent = String(snapshot.speedKmh);
    }
    if (snapshot.gear !== this.lastGear) {
      this.lastGear = snapshot.gear;
      this.gearBadgeEl.textContent = snapshot.gear;
      this.gearBadgeEl.classList.toggle('reverse', snapshot.gear === 'R');
    }
    if (snapshot.vehicleName !== this.lastName) {
      this.lastName = snapshot.vehicleName;
      this.vehicleNameEl.textContent = snapshot.vehicleName;
    }

    this.btnHeadlights.classList.toggle('active', snapshot.headlightsOn);
    this.btnHandbrake.classList.toggle('active', snapshot.handbrake);
  }

  private createButton(label: string, className: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    return btn;
  }

  private bindHoldButton(btn: HTMLButtonElement, onStateChange: (active: boolean) => void): void {
    let activePointerId: number | null = null;

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activePointerId = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if browser declines pointer capture
      }
      btn.classList.add('pressed');
      onStateChange(true);
    });

    const release = (e: PointerEvent): void => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      activePointerId = null;
      btn.classList.remove('pressed');
      onStateChange(false);
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  private ensureStyles(): void {
    if (document.getElementById(VEHICLE_UI_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = VEHICLE_UI_STYLE_ID;
    style.textContent = `
      .veh-touch-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 22;
      }
      .veh-touch-layer.hidden,
      .veh-speed-panel.hidden {
        display: none !important;
      }
      .veh-steer-cluster {
        position: fixed;
        left: max(18px, env(safe-area-inset-left));
        bottom: max(22px, env(safe-area-inset-bottom));
        display: flex;
        gap: 14px;
        pointer-events: auto;
      }
      .veh-right-cluster {
        position: fixed;
        right: max(18px, env(safe-area-inset-right));
        bottom: max(18px, env(safe-area-inset-bottom));
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 10px;
        pointer-events: auto;
      }
      .veh-util-row,
      .veh-pedal-row {
        display: flex;
        gap: 10px;
      }
      .veh-btn {
        border: 1.5px solid rgba(205, 224, 245, 0.32);
        border-radius: 12px;
        background: rgba(10, 16, 26, 0.72);
        color: #eaf2ff;
        font-family: inherit;
        font-weight: 800;
        letter-spacing: 0.06em;
        white-space: pre-line;
        line-height: 1.1;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        backdrop-filter: blur(4px);
      }
      .veh-btn.pressed,
      .veh-btn.active {
        border-color: rgba(130, 210, 255, 0.9);
        background: rgba(34, 118, 178, 0.72);
      }
      .veh-steer {
        width: 74px;
        height: 68px;
        font-size: 1.45rem;
      }
      .veh-util {
        min-width: 68px;
        height: 44px;
        padding: 0 10px;
        font-size: 0.72rem;
      }
      .veh-exit {
        border-color: rgba(245, 130, 110, 0.65);
        background: rgba(155, 36, 30, 0.72);
      }
      .veh-pedal {
        width: 84px;
        height: 76px;
        font-size: 0.84rem;
      }
      .veh-gas {
        width: 96px;
        border-color: rgba(112, 232, 160, 0.62);
        background: rgba(24, 116, 68, 0.72);
      }
      .veh-gas.pressed {
        background: rgba(38, 168, 96, 0.88);
      }
      .veh-brake {
        border-color: rgba(245, 152, 92, 0.62);
        background: rgba(145, 58, 28, 0.72);
      }
      .veh-speed-panel {
        position: fixed;
        left: 50%;
        bottom: max(16px, env(safe-area-inset-bottom));
        transform: translateX(-50%);
        min-width: 156px;
        padding: 8px 16px;
        border-radius: 12px;
        border: 1px solid rgba(190, 216, 245, 0.28);
        background: rgba(8, 13, 22, 0.78);
        color: #f0f6ff;
        text-align: center;
        pointer-events: none;
        z-index: 20;
        backdrop-filter: blur(5px);
      }
      .veh-speed-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 2px;
      }
      .veh-speed-name {
        font-size: 0.64rem;
        font-weight: 800;
        letter-spacing: 0.1em;
        color: #9fb8d8;
      }
      .veh-gear-badge {
        padding: 1px 7px;
        border-radius: 5px;
        background: rgba(86, 186, 128, 0.28);
        color: #9ff5be;
        font-size: 0.68rem;
        font-weight: 900;
      }
      .veh-gear-badge.reverse {
        background: rgba(235, 112, 90, 0.34);
        color: #ffb8ab;
      }
      .veh-speed-readout {
        display: flex;
        align-items: baseline;
        justify-content: center;
        gap: 6px;
      }
      .veh-speed-num {
        font-size: 1.75rem;
        font-weight: 900;
        font-variant-numeric: tabular-nums;
        line-height: 1;
      }
      .veh-speed-unit {
        font-size: 0.68rem;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: #8ea7c7;
      }
    `;
    document.head.appendChild(style);
  }

  public dispose(): void {
    this.touchContainer.remove();
    this.speedPanel.remove();
  }
}
