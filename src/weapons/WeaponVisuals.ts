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

export interface TwoHandGripNodes {
  gripPoint: TransformNode;
  foregripPoint: TransformNode;
}

/**
 * Hand-anchored third-person weapon meshes (Survival Knife, 9mm Pistol, and M416 Rifle),
 * collectible Back Study pickup visual, and zero-light pooled tracer/flash/spark FX.
 * Built with isolated model containers and named grip/foregrip/muzzle TransformNodes so
 * procedural meshes can later be swapped for GLB models without changing weapon logic.
 */
export class WeaponVisuals {
  private readonly weaponRoot: TransformNode;
  private readonly knifeNode: TransformNode;
  private readonly pistolNode: TransformNode;
  private readonly pistolMuzzlePoint: TransformNode;

  // M416 Assault Rifle hierarchy (GLB-swappable model container + hand/muzzle attachment points)
  private readonly m416Node: TransformNode;
  private readonly m416ModelRoot: TransformNode;
  private readonly m416GripPoint: TransformNode;
  private readonly m416ForegripPoint: TransformNode;
  private readonly m416MuzzlePoint: TransformNode;

  private activeMuzzlePoint: TransformNode;
  private readonly muzzleFlashMesh: Mesh;
  private readonly tracerMesh: Mesh;
  private readonly impactSparkMesh: Mesh;

  private pickupRoot: TransformNode | null = null;
  private pickupGlowRing: Mesh | null = null;
  private pickupTime = 0;

  private slashTimer = 0;
  private readonly slashDuration = 0.32;
  private recoilKick = 0;
  private muzzleFlashTimer = 0;
  private tracerTimer = 0;
  private sparkTimer = 0;

  // Scratch vectors eliminate per-shot allocations even at 700 rpm full-auto
  private readonly scratchMuzzlePos = new Vector3();
  private readonly scratchMid = new Vector3();
  private readonly scratchDir = new Vector3();
  private readonly scratchTarget = new Vector3();

  constructor(scene: Scene, attachSocket: TransformNode) {
    this.weaponRoot = new TransformNode('equippedWeaponRoot', scene);
    this.weaponRoot.parent = attachSocket;

    const steelMat = new PBRMaterial('weaponSteelMat', scene);
    steelMat.albedoColor = new Color3(0.72, 0.76, 0.82);
    steelMat.roughness = 0.3;
    steelMat.metallic = 0.86;
    steelMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const gunmetalMat = new PBRMaterial('weaponGunmetalMat', scene);
    gunmetalMat.albedoColor = new Color3(0.22, 0.24, 0.28);
    gunmetalMat.roughness = 0.38;
    gunmetalMat.metallic = 0.8;
    gunmetalMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const polymerMat = new PBRMaterial('weaponPolymerMat', scene);
    polymerMat.albedoColor = new Color3(0.14, 0.15, 0.17);
    polymerMat.roughness = 0.72;
    polymerMat.metallic = 0.18;
    polymerMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const gripMat = new PBRMaterial('weaponGripMat', scene);
    gripMat.albedoColor = new Color3(0.16, 0.13, 0.11);
    gripMat.roughness = 0.88;
    gripMat.metallic = 0.08;
    gripMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const redDotMat = new StandardMaterial('redDotEmissiveMat', scene);
    redDotMat.disableLighting = true;
    redDotMat.emissiveColor = new Color3(1.0, 0.2, 0.16);
    redDotMat.freeze();

    // 1. Survival Knife — grip centered at (0,0,0) directly inside the palm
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
      { width: 0.072, height: 0.024, depth: 0.018 },
      scene,
    );
    knifeGuard.parent = this.knifeNode;
    knifeGuard.position.z = 0.072;
    knifeGuard.material = gunmetalMat;
    knifeGuard.isPickable = false;

    const knifeBlade = MeshBuilder.CreateBox(
      'knifeBlade',
      { width: 0.014, height: 0.038, depth: 0.24 },
      scene,
    );
    knifeBlade.parent = this.knifeNode;
    knifeBlade.position.z = 0.195;
    knifeBlade.material = steelMat;
    knifeBlade.isPickable = false;

    // 2. 9mm Tactical Pistol with mini 2X optic rail — grip centered at (0,0,0) directly inside the palm
    this.pistolNode = new TransformNode('tacticalPistolNode', scene);
    this.pistolNode.parent = this.weaponRoot;

    const pistolGrip = MeshBuilder.CreateBox(
      'pistolGrip',
      { width: 0.036, height: 0.115, depth: 0.052 },
      scene,
    );
    pistolGrip.parent = this.pistolNode;
    pistolGrip.position.set(0, -0.01, -0.005);
    pistolGrip.rotation.x = -0.22;
    pistolGrip.material = gripMat;
    pistolGrip.isPickable = false;

    const pistolSlide = MeshBuilder.CreateBox(
      'pistolSlide',
      { width: 0.04, height: 0.052, depth: 0.24 },
      scene,
    );
    pistolSlide.parent = this.pistolNode;
    pistolSlide.position.set(0, 0.055, 0.085);
    pistolSlide.material = gunmetalMat;
    pistolSlide.isPickable = false;

    // Compact 2X tactical scope tube mounted on top of the pistol slide
    const pistolScope = MeshBuilder.CreateCylinder(
      'pistolScope2xTube',
      { diameter: 0.032, height: 0.11, tessellation: 10 },
      scene,
    );
    pistolScope.parent = this.pistolNode;
    pistolScope.position.set(0, 0.098, 0.075);
    pistolScope.rotation.x = Math.PI * 0.5;
    pistolScope.material = gunmetalMat;
    pistolScope.isPickable = false;

    this.pistolMuzzlePoint = new TransformNode('pistolMuzzlePoint', scene);
    this.pistolMuzzlePoint.parent = this.pistolNode;
    this.pistolMuzzlePoint.position.set(0, 0.058, 0.22);

    // 3. M416 Assault Rifle — gripPoint at (0,0,0), foregripPoint under handguard, muzzle at flash hider
    this.m416Node = new TransformNode('m416RifleNode', scene);
    this.m416Node.parent = this.weaponRoot;

    this.m416ModelRoot = new TransformNode('m416ModelRoot', scene);
    this.m416ModelRoot.parent = this.m416Node;

    this.m416GripPoint = new TransformNode('gripPoint', scene);
    this.m416GripPoint.parent = this.m416Node;
    this.m416GripPoint.position.set(0, -0.005, 0);

    this.m416ForegripPoint = new TransformNode('foregripPoint', scene);
    this.m416ForegripPoint.parent = this.m416Node;
    this.m416ForegripPoint.position.set(-0.02, 0.032, 0.23);

    this.m416MuzzlePoint = new TransformNode('m416MuzzlePoint', scene);
    this.m416MuzzlePoint.parent = this.m416Node;
    this.m416MuzzlePoint.position.set(0, 0.072, 0.67);

    this.buildProceduralM416Meshes(scene, this.m416ModelRoot, gunmetalMat, polymerMat, gripMat, redDotMat);
    this.activeMuzzlePoint = this.pistolMuzzlePoint;

    // Zero-light pooled emissive muzzle flash mesh (never impacts world 5-light budget)
    const flashMat = new StandardMaterial('muzzleFlashMat', scene);
    flashMat.disableLighting = true;
    flashMat.emissiveColor = new Color3(1.0, 0.84, 0.42);
    flashMat.alpha = 0.92;
    flashMat.disableDepthWrite = true;
    flashMat.freeze();

    this.muzzleFlashMesh = MeshBuilder.CreatePolyhedron(
      'weaponMuzzleFlash',
      { type: 0, size: 0.075 },
      scene,
    );
    this.muzzleFlashMesh.parent = this.activeMuzzlePoint;
    this.muzzleFlashMesh.scaling.set(0.85, 0.85, 2.2);
    this.muzzleFlashMesh.material = flashMat;
    this.muzzleFlashMesh.isPickable = false;
    this.muzzleFlashMesh.isVisible = false;

    // 4. Pooled Bullet Tracer & Impact Spark (zero per-shot allocations)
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

    // 5. Collectible 9mm Pistol sitting on the Back Study Desk (skipped in DEV_TEST_WEAPONS mode)
    if (!COMBAT_CONFIG.DEV_TEST_WEAPONS) {
      this.createStudyPistolPickup(scene, gunmetalMat, gripMat);
    }

    this.setEquippedWeapon('knife');
  }

  public getTwoHandGripNodes(): TwoHandGripNodes {
    return {
      gripPoint: this.m416GripPoint,
      foregripPoint: this.m416ForegripPoint,
    };
  }

  public setEquippedWeapon(id: WeaponId): void {
    this.knifeNode.setEnabled(id === 'knife');
    this.pistolNode.setEnabled(id === 'pistol');
    this.m416Node.setEnabled(id === 'm416');

    if (id === 'm416') {
      this.activeMuzzlePoint = this.m416MuzzlePoint;
      this.muzzleFlashMesh.parent = this.m416MuzzlePoint;
      this.muzzleFlashMesh.scaling.set(1.05, 1.05, 2.7);
    } else if (id === 'pistol') {
      this.activeMuzzlePoint = this.pistolMuzzlePoint;
      this.muzzleFlashMesh.parent = this.pistolMuzzlePoint;
      this.muzzleFlashMesh.scaling.set(0.85, 0.85, 2.2);
    } else {
      this.muzzleFlashMesh.isVisible = false;
    }
  }

  public triggerKnifeSlash(): void {
    this.slashTimer = this.slashDuration;
  }

  public getSlashProgress(): number {
    if (this.slashTimer <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.slashTimer / this.slashDuration));
  }

  public getRecoilKick(): number {
    return this.recoilKick;
  }

  /**
   * Fires pooled muzzle flash, tracer beam, and impact spark from the active firearm's muzzle.
   * Performs zero heap allocations per shot for 700 rpm mobile performance.
   */
  public triggerFirearmShot(hitPoint: Vector3, showSpark: boolean, kickStrength = 1.0): void {
    this.recoilKick = Math.min(1.0, Math.max(this.recoilKick * 0.45 + kickStrength, kickStrength));
    this.muzzleFlashTimer = 0.042;
    this.muzzleFlashMesh.isVisible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;

    this.activeMuzzlePoint.computeWorldMatrix(true);
    this.scratchMuzzlePos.copyFrom(this.activeMuzzlePoint.getAbsolutePosition());

    this.scratchDir.copyFrom(hitPoint).subtractInPlace(this.scratchMuzzlePos);
    const length = Math.max(0.2, this.scratchDir.length());
    Vector3.LerpToRef(this.scratchMuzzlePos, hitPoint, 0.5, this.scratchMid);

    this.tracerMesh.position.copyFrom(this.scratchMid);
    this.tracerMesh.scaling.set(1, 1, length);
    this.scratchTarget.copyFrom(hitPoint);
    this.tracerMesh.lookAt(this.scratchTarget);
    this.tracerMesh.isVisible = true;
    this.tracerTimer = 0.045;

    if (showSpark) {
      this.impactSparkMesh.position.copyFrom(hitPoint);
      this.impactSparkMesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI,
      );
      this.impactSparkMesh.scaling.setAll(1.0);
      this.impactSparkMesh.isVisible = true;
      this.sparkTimer = 0.085;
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

  public update(dt: number, _isAiming: boolean, _isReloading: boolean): void {
    // 1. Advance slash timer (arm bone pose in CharacterAvatar drives the actual swing)
    if (this.slashTimer > 0) {
      this.slashTimer = Math.max(0, this.slashTimer - dt);
      const progress = this.getSlashProgress();
      // Subtle wrist roll inside the fist while the full arm swings
      this.knifeNode.rotation.z = -0.35 * Math.sin(progress * Math.PI);
    } else {
      this.knifeNode.rotation.z += (0 - this.knifeNode.rotation.z) * (1 - Math.exp(-14 * dt));
    }

    // 2. Decay recoil kick smoothly (drives both in-hand pistol kick and full-rifle shoulder kick)
    this.recoilKick = Math.max(0, this.recoilKick - dt * 9.0);
    this.pistolNode.rotation.x = -this.recoilKick * 0.14;
    this.pistolNode.position.z = -this.recoilKick * 0.025;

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

    // 4. Subtle pulse on the Back Study Desk collectible pistol ring
    if (this.pickupGlowRing) {
      this.pickupTime += dt;
      const pulse = 0.92 + Math.sin(this.pickupTime * 3.4) * 0.1;
      this.pickupGlowRing.scaling.set(pulse, 1, pulse);
    }
  }

  /**
   * Builds procedural M416 geometry inside `modelRoot` so it can be replaced cleanly with a GLB later.
   */
  private buildProceduralM416Meshes(
    scene: Scene,
    modelRoot: TransformNode,
    gunmetalMat: PBRMaterial,
    polymerMat: PBRMaterial,
    gripMat: PBRMaterial,
    redDotMat: StandardMaterial,
  ): void {
    const addBox = (
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: PBRMaterial | StandardMaterial,
      rotX = 0,
    ): Mesh => {
      const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
      m.parent = modelRoot;
      m.position.set(x, y, z);
      if (rotX !== 0) m.rotation.x = rotX;
      m.material = mat;
      m.isPickable = false;
      return m;
    };

    // Pistol grip centered around (0, 0, 0) for right-hand palm alignment
    addBox('m416PistolGrip', 0.038, 0.115, 0.052, 0, -0.015, -0.008, gripMat, -0.26);

    // Lower & upper receiver body
    addBox('m416Receiver', 0.048, 0.078, 0.24, 0, 0.068, 0.06, gunmetalMat);
    addBox('m416TopRail', 0.032, 0.014, 0.44, 0, 0.112, 0.16, polymerMat);

    // Quad-rail handguard (foregripPoint rests beneath this section)
    addBox('m416Handguard', 0.052, 0.064, 0.24, 0, 0.072, 0.29, polymerMat);
    addBox('m416AngledForegrip', 0.034, 0.042, 0.075, 0, 0.025, 0.24, gripMat, 0.22);

    // Free-float barrel + flash hider
    const barrel = MeshBuilder.CreateCylinder(
      'm416Barrel',
      { diameter: 0.022, height: 0.22, tessellation: 8 },
      scene,
    );
    barrel.parent = modelRoot;
    barrel.position.set(0, 0.072, 0.51);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.material = gunmetalMat;
    barrel.isPickable = false;

    const flashHider = MeshBuilder.CreateCylinder(
      'm416FlashHider',
      { diameter: 0.03, height: 0.055, tessellation: 8 },
      scene,
    );
    flashHider.parent = modelRoot;
    flashHider.position.set(0, 0.072, 0.635);
    flashHider.rotation.x = Math.PI * 0.5;
    flashHider.material = gunmetalMat;
    flashHider.isPickable = false;

    // Buffer tube + collapsible tactical buttstock resting against right shoulder
    const bufferTube = MeshBuilder.CreateCylinder(
      'm416BufferTube',
      { diameter: 0.032, height: 0.2, tessellation: 8 },
      scene,
    );
    bufferTube.parent = modelRoot;
    bufferTube.position.set(0, 0.076, -0.15);
    bufferTube.rotation.x = Math.PI * 0.5;
    bufferTube.material = gunmetalMat;
    bufferTube.isPickable = false;

    addBox('m416StockBody', 0.042, 0.105, 0.135, 0, 0.048, -0.215, polymerMat);
    addBox('m416StockButtpad', 0.046, 0.12, 0.024, 0, 0.045, -0.285, gripMat);

    // Curved 30-round 5.56 STANAG magazine (two angled segments)
    addBox('m416MagUpper', 0.032, 0.1, 0.068, 0, -0.015, 0.115, polymerMat, 0.12);
    addBox('m416MagLower', 0.032, 0.095, 0.066, 0, -0.098, 0.136, polymerMat, 0.3);

    // Reflex red-dot sight on top rail
    addBox('m416OpticMount', 0.038, 0.02, 0.065, 0, 0.128, 0.055, gunmetalMat);
    addBox('m416OpticFrameL', 0.008, 0.042, 0.055, -0.02, 0.155, 0.055, polymerMat);
    addBox('m416OpticFrameR', 0.008, 0.042, 0.055, 0.02, 0.155, 0.055, polymerMat);
    addBox('m416OpticFrameTop', 0.048, 0.008, 0.055, 0, 0.175, 0.055, polymerMat);
    addBox('m416OpticRedDot', 0.006, 0.006, 0.006, 0, 0.154, 0.055, redDotMat);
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
