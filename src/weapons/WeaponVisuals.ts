import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { COMBAT_CONFIG } from '../config/gameConstants';
import type { WeaponId } from './weaponTypes';

const CHARACTER_MAX_LIGHTS = 6;

/**
 * Lightweight third-person weapon meshes (Survival Knife & 9mm Pistol),
 * collectible Back Study pickup visual, and zero-light tracer/flash/spark FX.
 */
export class WeaponVisuals {
  private readonly weaponRoot: TransformNode;
  private readonly knifeNode: TransformNode;
  private readonly pistolNode: TransformNode;
  private readonly muzzlePoint: TransformNode;
  private readonly muzzleFlashMesh: Mesh;

  private readonly tracerMesh: Mesh;
  private readonly impactSparkMesh: Mesh;

  private pickupRoot: TransformNode | null = null;
  private pickupGlowRing: Mesh | null = null;
  private pickupTime = 0;

  private slashTimer = 0;
  private readonly slashDuration = 0.26;
  private pistolRecoilKick = 0;
  private muzzleFlashTimer = 0;
  private tracerTimer = 0;
  private sparkTimer = 0;

  private readonly scratchMid = new Vector3();
  private readonly scratchDir = new Vector3();
  private readonly scratchTarget = new Vector3();

  constructor(scene: Scene, attachSocket: TransformNode) {
    this.weaponRoot = new TransformNode('equippedWeaponRoot', scene);
    this.weaponRoot.parent = attachSocket;

    const steelMat = new PBRMaterial('weaponSteelMat', scene);
    steelMat.albedoColor = new Color3(0.62, 0.65, 0.7);
    steelMat.roughness = 0.34;
    steelMat.metallic = 0.85;
    steelMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const gunmetalMat = new PBRMaterial('weaponGunmetalMat', scene);
    gunmetalMat.albedoColor = new Color3(0.18, 0.2, 0.22);
    gunmetalMat.roughness = 0.42;
    gunmetalMat.metallic = 0.78;
    gunmetalMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const gripMat = new PBRMaterial('weaponGripMat', scene);
    gripMat.albedoColor = new Color3(0.16, 0.13, 0.11);
    gripMat.roughness = 0.88;
    gripMat.metallic = 0.08;
    gripMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    // 1. Survival Knife (pointing forward along +Z in attach socket space)
    this.knifeNode = new TransformNode('survivalKnifeNode', scene);
    this.knifeNode.parent = this.weaponRoot;

    const knifeHandle = MeshBuilder.CreateBox(
      'knifeHandle',
      { width: 0.036, height: 0.044, depth: 0.13 },
      scene,
    );
    knifeHandle.parent = this.knifeNode;
    knifeHandle.material = gripMat;
    knifeHandle.isPickable = false;

    const knifeGuard = MeshBuilder.CreateBox(
      'knifeGuard',
      { width: 0.07, height: 0.024, depth: 0.018 },
      scene,
    );
    knifeGuard.parent = this.knifeNode;
    knifeGuard.position.z = 0.072;
    knifeGuard.material = gunmetalMat;
    knifeGuard.isPickable = false;

    const knifeBlade = MeshBuilder.CreateBox(
      'knifeBlade',
      { width: 0.014, height: 0.036, depth: 0.22 },
      scene,
    );
    knifeBlade.parent = this.knifeNode;
    knifeBlade.position.z = 0.185;
    knifeBlade.material = steelMat;
    knifeBlade.isPickable = false;

    // 2. 9mm Tactical Pistol (hidden until equipped)
    this.pistolNode = new TransformNode('tacticalPistolNode', scene);
    this.pistolNode.parent = this.weaponRoot;

    const pistolSlide = MeshBuilder.CreateBox(
      'pistolSlide',
      { width: 0.038, height: 0.052, depth: 0.22 },
      scene,
    );
    pistolSlide.parent = this.pistolNode;
    pistolSlide.position.set(0, 0.04, 0.08);
    pistolSlide.material = gunmetalMat;
    pistolSlide.isPickable = false;

    const pistolGrip = MeshBuilder.CreateBox(
      'pistolGrip',
      { width: 0.034, height: 0.11, depth: 0.052 },
      scene,
    );
    pistolGrip.parent = this.pistolNode;
    pistolGrip.position.set(0, -0.025, 0.0);
    pistolGrip.rotation.x = -0.22;
    pistolGrip.material = gripMat;
    pistolGrip.isPickable = false;

    this.muzzlePoint = new TransformNode('pistolMuzzlePoint', scene);
    this.muzzlePoint.parent = this.pistolNode;
    this.muzzlePoint.position.set(0, 0.045, 0.21);

    // Zero-light emissive muzzle flash mesh (never impacts world 5-light budget)
    const flashMat = new StandardMaterial('muzzleFlashMat', scene);
    flashMat.disableLighting = true;
    flashMat.emissiveColor = new Color3(1.0, 0.84, 0.42);
    flashMat.alpha = 0.92;
    flashMat.disableDepthWrite = true;
    flashMat.freeze();

    this.muzzleFlashMesh = MeshBuilder.CreatePolyhedron(
      'pistolMuzzleFlash',
      { type: 0, size: 0.075 },
      scene,
    );
    this.muzzleFlashMesh.parent = this.muzzlePoint;
    this.muzzleFlashMesh.scaling.set(0.85, 0.85, 2.2);
    this.muzzleFlashMesh.material = flashMat;
    this.muzzleFlashMesh.isPickable = false;
    this.muzzleFlashMesh.isVisible = false;

    // 3. Pooled Bullet Tracer & Impact Spark (1 draw call each only while firing)
    const tracerMat = new StandardMaterial('bulletTracerMat', scene);
    tracerMat.disableLighting = true;
    tracerMat.emissiveColor = new Color3(1.0, 0.92, 0.62);
    tracerMat.alpha = 0.85;
    tracerMat.disableDepthWrite = true;
    tracerMat.freeze();

    this.tracerMesh = MeshBuilder.CreateBox(
      'bulletTracerBeam',
      { width: 0.014, height: 0.014, depth: 1.0 },
      scene,
    );
    this.tracerMesh.material = tracerMat;
    this.tracerMesh.isPickable = false;
    this.tracerMesh.isVisible = false;

    const sparkMat = new StandardMaterial('impactSparkMat', scene);
    sparkMat.disableLighting = true;
    sparkMat.emissiveColor = new Color3(1.0, 0.72, 0.28);
    sparkMat.alpha = 0.92;
    sparkMat.disableDepthWrite = true;
    sparkMat.freeze();

    this.impactSparkMesh = MeshBuilder.CreatePolyhedron(
      'impactSparkBurst',
      { type: 1, size: 0.11 },
      scene,
    );
    this.impactSparkMesh.material = sparkMat;
    this.impactSparkMesh.isPickable = false;
    this.impactSparkMesh.isVisible = false;

    // 4. Collectible 9mm Pistol sitting on the Back Study Desk inside the Abandoned House
    this.createStudyPistolPickup(scene, gunmetalMat, gripMat);
    this.setEquippedWeapon('knife');
  }

  public setEquippedWeapon(id: WeaponId): void {
    this.knifeNode.setEnabled(id === 'knife');
    this.pistolNode.setEnabled(id === 'pistol');
    if (id !== 'pistol') {
      this.muzzleFlashMesh.isVisible = false;
    }
  }

  public triggerKnifeSlash(): void {
    this.slashTimer = this.slashDuration;
  }

  public triggerPistolFire(hitPoint: Vector3, showSpark: boolean): void {
    this.pistolRecoilKick = 1.0;
    this.muzzleFlashTimer = 0.048;
    this.muzzleFlashMesh.isVisible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;

    this.muzzlePoint.computeWorldMatrix(true);
    const start = this.muzzlePoint.getAbsolutePosition();

    // Orient reusable tracer between pistol muzzle and impact point
    this.scratchDir.copyFrom(hitPoint).subtractInPlace(start);
    const length = Math.max(0.2, this.scratchDir.length());
    Vector3.LerpToRef(start, hitPoint, 0.5, this.scratchMid);

    this.tracerMesh.position.copyFrom(this.scratchMid);
    this.tracerMesh.scaling.set(1, 1, length);
    this.scratchTarget.copyFrom(hitPoint);
    this.tracerMesh.lookAt(this.scratchTarget);
    this.tracerMesh.isVisible = true;
    this.tracerTimer = 0.055;

    if (showSpark) {
      this.impactSparkMesh.position.copyFrom(hitPoint);
      this.impactSparkMesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI,
      );
      this.impactSparkMesh.scaling.setAll(1.0);
      this.impactSparkMesh.isVisible = true;
      this.sparkTimer = 0.095;
    }
  }

  public triggerMeleeSpark(hitPoint: Vector3): void {
    this.impactSparkMesh.position.copyFrom(hitPoint);
    this.impactSparkMesh.scaling.setAll(1.15);
    this.impactSparkMesh.isVisible = true;
    this.sparkTimer = 0.09;
  }

  public removeStudyPistolPickup(): void {
    this.pickupRoot?.dispose(false, true);
    this.pickupRoot = null;
    this.pickupGlowRing = null;
  }

  public update(dt: number, isAiming: boolean, isReloading: boolean): void {
    // 1. Knife slash swing animation
    if (this.slashTimer > 0) {
      this.slashTimer = Math.max(0, this.slashTimer - dt);
      const progress = 1 - this.slashTimer / this.slashDuration;
      const swing = Math.sin(progress * Math.PI);
      this.knifeNode.position.set(-0.22 * swing, 0.04 * swing, 0.24 * swing);
      this.knifeNode.rotation.set(0.35 * swing, -1.35 * swing + 0.35, -0.55 * swing);
    } else {
      const restBlend = 1 - Math.exp(-14 * dt);
      this.knifeNode.position.x += (0 - this.knifeNode.position.x) * restBlend;
      this.knifeNode.position.y += (0 - this.knifeNode.position.y) * restBlend;
      this.knifeNode.position.z += (0 - this.knifeNode.position.z) * restBlend;
      this.knifeNode.rotation.x += (0 - this.knifeNode.rotation.x) * restBlend;
      this.knifeNode.rotation.y += (0 - this.knifeNode.rotation.y) * restBlend;
      this.knifeNode.rotation.z += (0 - this.knifeNode.rotation.z) * restBlend;
    }

    // 2. Pistol aiming posture, recoil recovery & reload dip
    this.pistolRecoilKick = Math.max(0, this.pistolRecoilKick - dt * 9.5);
    const targetZ = (isAiming ? 0.14 : 0.04) - this.pistolRecoilKick * 0.065;
    const targetY = (isAiming ? 0.14 : 0.02) - (isReloading ? 0.18 : 0);
    const targetPitch = (isReloading ? 0.72 : 0) - this.pistolRecoilKick * 0.24;

    const pBlend = 1 - Math.exp(-16 * dt);
    this.pistolNode.position.z += (targetZ - this.pistolNode.position.z) * pBlend;
    this.pistolNode.position.y += (targetY - this.pistolNode.position.y) * pBlend;
    this.pistolNode.rotation.x += (targetPitch - this.pistolNode.rotation.x) * pBlend;

    // 3. Muzzle flash, tracer & impact spark decay
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      if (this.muzzleFlashTimer <= 0) {
        this.muzzleFlashMesh.isVisible = false;
      }
    }

    if (this.tracerTimer > 0) {
      this.tracerTimer -= dt;
      if (this.tracerTimer <= 0) {
        this.tracerMesh.isVisible = false;
      }
    }

    if (this.sparkTimer > 0) {
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.impactSparkMesh.isVisible = false;
      } else {
        const s = 0.6 + (this.sparkTimer / 0.095) * 0.8;
        this.impactSparkMesh.scaling.setAll(s);
      }
    }

    // 4. Subtle pulse on the Back Study Desk collectible pistol ring so players spot it with flashlight
    if (this.pickupGlowRing) {
      this.pickupTime += dt;
      const pulse = 0.92 + Math.sin(this.pickupTime * 3.4) * 0.1;
      this.pickupGlowRing.scaling.set(pulse, 1, pulse);
    }
  }

  private createStudyPistolPickup(
    scene: Scene,
    gunmetalMat: PBRMaterial,
    gripMat: PBRMaterial,
  ): void {
    const root = new TransformNode('studyPistolPickupRoot', scene);
    root.position.set(
      COMBAT_CONFIG.STUDY_PISTOL_POS_X,
      COMBAT_CONFIG.STUDY_PISTOL_POS_Y,
      COMBAT_CONFIG.STUDY_PISTOL_POS_Z,
    );

    const gunPivot = new TransformNode('studyPistolMeshPivot', scene);
    gunPivot.parent = root;
    // Resting flat on its side on the Back Study wooden desk
    gunPivot.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.52, 0, Math.PI * 0.5);
    gunPivot.position.y = 0.03;

    const slide = MeshBuilder.CreateBox(
      'pickupPistolSlide',
      { width: 0.044, height: 0.06, depth: 0.25 },
      scene,
    );
    slide.parent = gunPivot;
    slide.position.set(0, 0.04, 0.06);
    slide.material = gunmetalMat;
    slide.isPickable = false;

    const grip = MeshBuilder.CreateBox(
      'pickupPistolGrip',
      { width: 0.038, height: 0.12, depth: 0.056 },
      scene,
    );
    grip.parent = gunPivot;
    grip.position.set(0, -0.025, -0.02);
    grip.rotation.x = -0.22;
    grip.material = gripMat;
    grip.isPickable = false;

    const ringMat = new StandardMaterial('pickupHighlightRingMat', scene);
    ringMat.disableLighting = true;
    ringMat.emissiveColor = new Color3(0.95, 0.76, 0.34);
    ringMat.alpha = 0.55;
    ringMat.disableDepthWrite = true;
    ringMat.freeze();

    const ring = MeshBuilder.CreateTorus(
      'pickupHighlightRing',
      { diameter: 0.42, thickness: 0.018, tessellation: 20 },
      scene,
    );
    ring.parent = root;
    ring.position.y = 0.015;
    ring.material = ringMat;
    ring.isPickable = false;

    this.pickupRoot = root;
    this.pickupGlowRing = ring;
  }

  public dispose(): void {
    this.removeStudyPistolPickup();
    this.tracerMesh.dispose();
    this.impactSparkMesh.dispose();
    this.weaponRoot.dispose(false, true);
  }
}
