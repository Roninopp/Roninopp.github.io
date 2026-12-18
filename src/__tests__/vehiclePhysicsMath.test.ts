import { describe, expect, it } from 'vitest';
import {
  computeArcadeVehicleStep,
  computeVehicleExitCandidates,
} from '../vehicles/vehiclePhysicsMath';
import { VEHICLE_SPECS, type VehicleControlInput } from '../vehicles/vehicleTypes';

const IDLE_CONTROLS: VehicleControlInput = {
  throttle: 0,
  brakeReverse: 0,
  steer: 0,
  handbrake: false,
};

describe('vehiclePhysicsMath', () => {
  it('accelerates along forward axis and respects top speed caps for sports (22 m/s) and pickup (18 m/s)', () => {
    const sportsGas = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, throttle: 1 },
      forwardSpeed: 0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(sportsGas.longitudinalForce).toBeGreaterThan(0);
    expect(sportsGas.gear).toBe('D');

    const sportsAtCap = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, throttle: 1 },
      forwardSpeed: 22.0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(sportsAtCap.longitudinalForce).toBeLessThanOrEqual(0);

    const pickupAtCap = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Pickup,
      controls: { ...IDLE_CONTROLS, throttle: 1 },
      forwardSpeed: 18.0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(pickupAtCap.longitudinalForce).toBeLessThanOrEqual(0);
  });

  it('brakes when moving forward and switches to reverse once stopped', () => {
    const braking = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, brakeReverse: 1 },
      forwardSpeed: 10,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(braking.longitudinalForce).toBeLessThan(0);
    expect(braking.gear).toBe('D');

    const reversing = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, brakeReverse: 1 },
      forwardSpeed: 0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(reversing.longitudinalForce).toBeLessThan(0);
    expect(reversing.gear).toBe('R');
  });

  it('applies opposing lateral friction to kill sideways slip and scales steering with speed', () => {
    const sliding = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, steer: 1 },
      forwardSpeed: 8,
      lateralSpeed: 4,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(sliding.lateralForce).toBeLessThan(0);
    expect(sliding.targetYawRate).toBeGreaterThan(0);
    expect(sliding.yawTorque).toBeGreaterThan(0);

    // Steering while stationary produces zero turn rate
    const stoppedSteer = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, steer: 1 },
      forwardSpeed: 0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(stoppedSteer.targetYawRate).toBe(0);

    // Reversing flips steering direction naturally
    const reverseSteer = computeArcadeVehicleStep({
      dt: 0.016,
      spec: VEHICLE_SPECS.Vehicle_Sports,
      controls: { ...IDLE_CONTROLS, brakeReverse: 1, steer: 1 },
      forwardSpeed: -4,
      lateralSpeed: 0,
      yawRate: 0,
      upY: 1,
      upsideDownSeconds: 0,
      isParked: false,
    });
    expect(reverseSteer.targetYawRate).toBeLessThan(0);
  });

  it('triggers automatic self-righting after 3 seconds upside down and resets when upright', () => {
    const flipped2s = computeArcadeVehicleStep({
      dt: 0.05,
      spec: VEHICLE_SPECS.Vehicle_Pickup,
      controls: IDLE_CONTROLS,
      forwardSpeed: 0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: -0.9,
      upsideDownSeconds: 2.0,
      isParked: false,
    });
    expect(flipped2s.shouldSelfRight).toBe(false);
    expect(flipped2s.nextUpsideDownSeconds).toBeCloseTo(2.05, 3);

    const flipped3s = computeArcadeVehicleStep({
      dt: 0.05,
      spec: VEHICLE_SPECS.Vehicle_Pickup,
      controls: IDLE_CONTROLS,
      forwardSpeed: 0,
      lateralSpeed: 0,
      yawRate: 0,
      upY: -0.9,
      upsideDownSeconds: 2.97,
      isParked: false,
    });
    expect(flipped3s.shouldSelfRight).toBe(true);
    expect(flipped3s.nextUpsideDownSeconds).toBe(0);
  });

  it('orders exit candidates starting beside the driver door (left side) with roof fallback last', () => {
    const candidates = computeVehicleExitCandidates({
      carX: 10,
      carY: 0,
      carZ: 20,
      rightX: 1,
      rightZ: 0,
      forwardX: 0,
      forwardZ: 1,
      halfWidth: 1.15,
      halfDepth: 2.45,
      height: 1.5,
    });

    expect(candidates[0].label).toBe('driver');
    // Driver door sits to the left (-X) outside the car body
    expect(candidates[0].x).toBeLessThan(10 - 1.15);
    expect(candidates[2].label).toBe('passenger');
    expect(candidates[2].x).toBeGreaterThan(10 + 1.15);
    expect(candidates[candidates.length - 1].label).toBe('roof');
    expect(candidates[candidates.length - 1].y).toBeGreaterThan(1.5);
  });
});
