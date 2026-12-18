import {
  VEHICLE_SELF_RIGHT_SECONDS,
  type VehicleControlInput,
  type VehicleGear,
  type VehicleSpec,
} from './vehicleTypes';

export interface ArcadeVehicleStepInput {
  dt: number;
  spec: VehicleSpec;
  controls: VehicleControlInput;
  /** Signed velocity along car forward axis (+Z), in m/s. */
  forwardSpeed: number;
  /** Signed velocity along car right axis (+X), in m/s. */
  lateralSpeed: number;
  /** Current world-Y angular velocity (rad/s). */
  yawRate: number;
  /** World-space Y component of the car's local up axis (< 0.25 means flipped/on side). */
  upY: number;
  /** Accumulated seconds spent flipped/upside down. */
  upsideDownSeconds: number;
  /** True when unoccupied so parking brake holds the vehicle stationary. */
  isParked: boolean;
}

export interface ArcadeVehicleStepResult {
  /** Force (Newtons) to apply along car forward axis. */
  longitudinalForce: number;
  /** Force (Newtons) to apply along car right axis to kill sideways slip. */
  lateralForce: number;
  /** Desired yaw angular velocity (rad/s) around world Y, scaled by speed. */
  targetYawRate: number;
  /** Yaw torque proxy (N*m) proportional to steering deficit, scaled by speed. */
  yawTorque: number;
  /** Active HUD gear indicator. */
  gear: VehicleGear;
  /** Updated upside-down timer (seconds). */
  nextUpsideDownSeconds: number;
  /** True once flipped for >= 3.0s to trigger automatic self-righting. */
  shouldSelfRight: boolean;
}

export interface ExitCandidateInput {
  carX: number;
  carY: number;
  carZ: number;
  rightX: number;
  rightZ: number;
  forwardX: number;
  forwardZ: number;
  halfWidth: number;
  halfDepth: number;
  height: number;
}

export interface ExitCandidatePoint {
  x: number;
  y: number;
  z: number;
  label: 'driver' | 'driver-wide' | 'passenger' | 'rear' | 'front' | 'roof';
}

export function createArcadeStepResult(): ArcadeVehicleStepResult {
  return {
    longitudinalForce: 0,
    lateralForce: 0,
    targetYawRate: 0,
    yawTorque: 0,
    gear: 'P',
    nextUpsideDownSeconds: 0,
    shouldSelfRight: false,
  };
}

/**
 * Pure arcade vehicle dynamics step:
 * - Engine force along forward axis with smooth top-speed cap
 * - Brake & reverse logic
 * - Unconditionally stable lateral friction to eliminate sideways slide
 * - Speed-scaled steering torque (with natural reverse steering inversion)
 * - Simple air drag + rolling resistance
 * - 3-second upside-down self-righting timer
 *
 * Accepts an optional `out` object to remain strictly zero-allocation per frame.
 */
export function computeArcadeVehicleStep(
  input: ArcadeVehicleStepInput,
  out: ArcadeVehicleStepResult = createArcadeStepResult(),
): ArcadeVehicleStepResult {
  const dt = Math.max(0.001, Math.min(0.05, Number.isFinite(input.dt) ? input.dt : 0.016));
  const { spec, controls, forwardSpeed, lateralSpeed, yawRate, upY, isParked } = input;

  // 1. Upside-down detection & 3-second self-righting timer
  let nextUpsideDown = input.upsideDownSeconds;
  let shouldSelfRight = false;
  if (upY < 0.25) {
    nextUpsideDown = Math.max(0, nextUpsideDown) + dt;
    if (nextUpsideDown >= VEHICLE_SELF_RIGHT_SECONDS) {
      shouldSelfRight = true;
      nextUpsideDown = 0;
    }
  } else if (upY >= 0.35) {
    nextUpsideDown = 0;
  }

  // Only drive/steer when wheels are roughly upright on the ground
  const isUpright = upY > 0.45;
  const throttle = isParked || !isUpright ? 0 : Math.max(0, Math.min(1, controls.throttle));
  const brakeRev = isParked || !isUpright ? 0 : Math.max(0, Math.min(1, controls.brakeReverse));
  const steer = isParked || !isUpright ? 0 : Math.max(-1, Math.min(1, controls.steer));
  const handbrake = isParked || controls.handbrake;

  // 2. Longitudinal acceleration (engine, brake, reverse, handbrake, drag & speed cap)
  let longAccel = 0;

  if (isParked) {
    // Strong parking brake stops unoccupied vehicles from rolling
    const stopDelta = -forwardSpeed * Math.min(1, 10.0 * dt);
    longAccel = stopDelta / dt;
  } else if (isUpright) {
    if (handbrake) {
      if (Math.abs(forwardSpeed) > 0.05) {
        const decel = Math.min(Math.abs(forwardSpeed) / dt, spec.handbrakeDecel);
        longAccel -= Math.sign(forwardSpeed) * decel;
      }
    } else if (throttle > 0.01) {
      if (forwardSpeed < -0.4) {
        // Pressing gas while reversing brakes to a stop first
        const decel = Math.min(Math.abs(forwardSpeed) / dt, spec.brakeDecel * throttle);
        longAccel += decel;
      } else if (forwardSpeed < spec.maxForwardSpeed) {
        // Gentle taper near top speed for crisp capping
        const remainingRatio = Math.max(0, 1 - Math.max(0, forwardSpeed) / spec.maxForwardSpeed);
        const taper = Math.min(1, 0.25 + remainingRatio * 1.5);
        longAccel += spec.engineAccel * throttle * taper;
      }
    } else if (brakeRev > 0.01) {
      if (forwardSpeed > 0.4) {
        // Pressing brake while moving forward decelerates cleanly without reversing in 1 frame
        const decel = Math.min(forwardSpeed / dt, spec.brakeDecel * brakeRev);
        longAccel -= decel;
      } else if (forwardSpeed > -spec.maxReverseSpeed) {
        longAccel -= spec.reverseAccel * brakeRev;
      }
    }

    // Air drag (quadratic) + gentle rolling resistance when coasting
    longAccel -= spec.airDrag * forwardSpeed * Math.abs(forwardSpeed);
    if (throttle <= 0.01 && brakeRev <= 0.01 && Math.abs(forwardSpeed) > 0.02) {
      const rollDecel = Math.min(Math.abs(forwardSpeed) / dt, spec.rollingDrag);
      longAccel -= Math.sign(forwardSpeed) * rollDecel;
    }

    // Hard speed-cap guard: prevent next-step velocity from exceeding forward/reverse limits
    const projectedSpeed = forwardSpeed + longAccel * dt;
    if (projectedSpeed > spec.maxForwardSpeed) {
      longAccel = (spec.maxForwardSpeed - forwardSpeed) / dt;
    } else if (projectedSpeed < -spec.maxReverseSpeed) {
      longAccel = (-spec.maxReverseSpeed - forwardSpeed) / dt;
    }
  }

  // 3. Lateral friction: unconditionally stable sideways slip killer
  let latAccel = 0;
  if (isUpright) {
    const grip = isParked ? 12.0 : handbrake ? spec.handbrakeLateralGrip : spec.lateralGrip;
    const latKillDelta = -lateralSpeed * Math.min(1, grip * dt);
    latAccel = latKillDelta / dt;
  }

  // 4. Steering torque scaled by speed (0 when stopped, softens gently at max speed)
  let targetYawRate = 0;
  let yawTorque = 0;
  if (isUpright && !isParked) {
    const absSpeed = Math.abs(forwardSpeed);
    if (absSpeed > 0.25 && Math.abs(steer) > 0.01) {
      const lowSpeedRamp = Math.min(1, absSpeed / 4.2);
      const highSpeedSoften = 1 - 0.28 * Math.min(1, absSpeed / spec.maxForwardSpeed);
      const dirSign = forwardSpeed >= -0.25 ? 1 : -1;
      targetYawRate = steer * spec.steerTurnRate * lowSpeedRamp * highSpeedSoften * dirSign;
    }
    const yawRateError = targetYawRate - yawRate;
    const effectiveInertiaY = spec.mass * 1.45;
    yawTorque = yawRateError * effectiveInertiaY * 8.5;
  }

  // 5. Gear readout
  let gear: VehicleGear = 'P';
  if (!isParked) {
    if (forwardSpeed < -0.3 || (brakeRev > 0.1 && forwardSpeed <= 0.25)) {
      gear = 'R';
    } else {
      gear = 'D';
    }
  }

  out.longitudinalForce = longAccel * spec.mass;
  out.lateralForce = latAccel * spec.mass;
  out.targetYawRate = targetYawRate;
  out.yawTorque = yawTorque;
  out.gear = gear;
  out.nextUpsideDownSeconds = nextUpsideDown;
  out.shouldSelfRight = shouldSelfRight;
  return out;
}

/**
 * Generates ordered world-space candidate feet positions for exiting the car:
 * 1) Driver door (left side) -> 2) Driver door wider -> 3) Passenger door (right side)
 * -> 4) Behind trunk -> 5) In front of hood -> 6) Roof fallback if boxed in on all sides.
 */
export function computeVehicleExitCandidates(input: ExitCandidateInput): ExitCandidatePoint[] {
  const rLen = Math.hypot(input.rightX, input.rightZ) || 1;
  const rx = input.rightX / rLen;
  const rz = input.rightZ / rLen;

  const fLen = Math.hypot(input.forwardX, input.forwardZ) || 1;
  const fx = input.forwardX / fLen;
  const fz = input.forwardZ / fLen;

  const baseY = Math.max(0.05, input.carY + 0.05);
  const sideNear = input.halfWidth + 1.05;
  const sideFar = input.halfWidth + 1.65;
  const endDist = input.halfDepth + 1.15;

  return [
    {
      x: input.carX - rx * sideNear + fx * 0.15,
      y: baseY,
      z: input.carZ - rz * sideNear + fz * 0.15,
      label: 'driver',
    },
    {
      x: input.carX - rx * sideFar + fx * 0.15,
      y: baseY,
      z: input.carZ - rz * sideFar + fz * 0.15,
      label: 'driver-wide',
    },
    {
      x: input.carX + rx * sideNear + fx * 0.15,
      y: baseY,
      z: input.carZ + rz * sideNear + fz * 0.15,
      label: 'passenger',
    },
    {
      x: input.carX - fx * endDist,
      y: baseY,
      z: input.carZ - fz * endDist,
      label: 'rear',
    },
    {
      x: input.carX + fx * endDist,
      y: baseY,
      z: input.carZ + fz * endDist,
      label: 'front',
    },
    {
      x: input.carX,
      y: Math.max(0.5, input.carY + input.height + 0.2),
      z: input.carZ,
      label: 'roof',
    },
  ];
}
