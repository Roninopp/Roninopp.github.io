import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Material } from '@babylonjs/core/Materials/material';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate';
import { PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { GraphicsPreset } from '../config/graphicsPresets';
import type { InteractPromptPayload, WorldZoneName } from '../types/events';
import { VehicleManager } from '../vehicles/VehicleManager';
import type { VehicleControlInput } from '../vehicles/vehicleTypes';
import { AbandonedHouseBuilder } from './AbandonedHouseBuilder';
import { EnvironmentPropsBuilder } from './EnvironmentPropsBuilder';
import { NightAtmosphereSystem } from './NightAtmosphereSystem';
import { PropLibrary } from './PropLibrary';
import { WeatherSystem } from './WeatherSystem';
import { generateDeterministicWorldLayout } from './worldLayoutMath';
import { stepTransitionFactor } from './zoneLightingMath';

const MAX_TEST_CRATES = 12;
const WORLD_MAX_LIGHTS = 5;

export class WorldManager {
  private readonly scene: Scene;
  private readonly atmosphere: NightAtmosphereSystem;
  private readonly houseBuilder: AbandonedHouseBuilder;
  private readonly propsBuilder: EnvironmentPropsBuilder;
  private readonly propLibrary: PropLibrary;
  private readonly vehicleManager: VehicleManager;
  private weatherSystem: WeatherSystem | null = null;
  private puddleMesh: Mesh | null = null;

  private readonly testCrates: Array<{ mesh: Mesh; aggregate: PhysicsAggregate }> = [];
  private readonly flashlightShadowCasters: AbstractMesh[] = [];
  private crateMaterial!: PBRMaterial;

  private interiorBlend = 0;
  private currentZone: WorldZoneName = 'FOREST ROAD';

  constructor(scene: Scene) {
    this.scene = scene;
    this.atmosphere = new NightAtmosphereSystem(scene);
    this.houseBuilder = new AbandonedHouseBuilder(scene);
    this.propsBuilder = new EnvironmentPropsBuilder(scene);
    this.propLibrary = new PropLibrary(scene);
    this.vehicleManager = new VehicleManager(scene);
  }

  public async build(preset: GraphicsPreset): Promise<void> {
    this.atmosphere.build(preset);
    this.createGroundAndRoad();
    this.createRainPuddles();

    const houseResult = this.houseBuilder.build();
    this.registerShadowCasters(houseResult.shadowCasters);
    this.flashlightShadowCasters.push(...houseResult.flashlightShadowCasters);

    // Deterministic glTF roadblocks, vehicles, containers, decals, flickering lamps & water tower
    const layout = generateDeterministicWorldLayout();
    this.propsBuilder.build(preset.maxTreeInstances, layout.treeExclusions);

    const propResult = await this.propLibrary.loadAndPlaceLayout(layout.placements);
    this.flashlightShadowCasters.push(...propResult.flashlightShadowCasters);

    // Instantiate driveable vehicles (dynamic Havok bodies; wrecks stay static)
    const vehicleCasters = this.vehicleManager.spawnVehicles(
      propResult.driveableSpawns,
      this.propLibrary,
    );
    this.registerShadowCasters(vehicleCasters);
    this.flashlightShadowCasters.push(...vehicleCasters);

    // Reuse NightAtmosphereSystem's pooled flickering lamp system (zero extra scene lights)
    for (const lamp of propResult.lampFixtures) {
      this.atmosphere.addLampFixture(
        lamp.id,
        lamp.basePosition,
        lamp.bulbHeight,
        4.4,
        24,
        lamp.phaseOffset,
        false,
      );
    }

    // Activate moon shadows on the nearest props around player spawn (-2.4, -2.0)
    this.propLibrary.updateNearestMoonShadows(
      new Vector3(-2.4, 0, -2.0),
      (mesh) => this.atmosphere.addShadowCaster(mesh),
      (mesh) => this.atmosphere.removeShadowCaster(mesh),
      true,
    );

    this.weatherSystem = new WeatherSystem(this.scene, houseResult.roofBounds);
    this.weatherSystem.build(preset);

    this.spawnPhysicsTestCrate();
  }

  public update(
    dt: number,
    focusPos: Vector3,
    vehicleControls: VehicleControlInput | null = null,
  ): void {
    const inside = this.houseBuilder.isPointInsideHouse(focusPos.x, focusPos.z);
    this.currentZone = inside ? 'ABANDONED HOUSE' : 'FOREST ROAD';
    this.interiorBlend = stepTransitionFactor(this.interiorBlend, inside ? 1 : 0, dt, 2.2);

    this.houseBuilder.update(dt);
    this.vehicleManager.update(dt, vehicleControls);
    this.propLibrary.updateNearestMoonShadows(
      focusPos,
      (mesh) => this.atmosphere.addShadowCaster(mesh),
      (mesh) => this.atmosphere.removeShadowCaster(mesh),
    );
    const lightningFlash = this.weatherSystem?.update(dt, focusPos) ?? 0;
    this.atmosphere.update(dt, this.interiorBlend, lightningFlash, focusPos);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.atmosphere.applyGraphicsPreset(preset);
    this.propsBuilder.rebuildForestCount(preset.maxTreeInstances);
    this.weatherSystem?.applyGraphicsPreset(preset);
  }

  public setLightningEnabled(enabled: boolean): void {
    this.weatherSystem?.setLightningEnabled(enabled);
  }

  public refreshFrozenMaterials(): void {
    this.atmosphere.refreshFrozenMaterials();
  }

  public registerShadowCasters(meshes: AbstractMesh[]): void {
    for (const mesh of meshes) {
      this.atmosphere.addShadowCaster(mesh);
    }
  }

  public registerPlayerAvatar(meshes: AbstractMesh[]): void {
    this.registerShadowCasters(meshes);
    this.atmosphere.setPlayerRimTargets(meshes);
  }

  public getFlashlightShadowCasters(): AbstractMesh[] {
    return this.flashlightShadowCasters;
  }

  public getVehicleManager(): VehicleManager {
    return this.vehicleManager;
  }

  public getCurrentZone(): WorldZoneName {
    return this.currentZone;
  }

  public isFrontDoorOpen(): boolean {
    return this.houseBuilder.isFrontDoorOpen();
  }

  public getNearestInteractPrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
    const drivePrompt = this.vehicleManager.getNearestDrivePrompt(playerFeetPos);
    if (drivePrompt) return drivePrompt;
    return this.houseBuilder.getNearestInteractPrompt(playerFeetPos);
  }

  public triggerInteract(id: string): boolean {
    return this.houseBuilder.triggerInteract(id);
  }

  public spawnPhysicsTestCrate(): void {
    if (this.testCrates.length >= MAX_TEST_CRATES) {
      const oldest = this.testCrates.shift();
      if (oldest) {
        this.atmosphere.removeShadowCaster(oldest.mesh);
        oldest.aggregate.dispose();
        oldest.mesh.dispose();
      }
    }

    const offsetX = (Math.random() - 0.5) * 3.2;
    const offsetZ = 1.8 + (Math.random() - 0.5) * 2.5;
    const crate = MeshBuilder.CreateBox(
      `havokTestCrate_${Date.now()}`,
      { size: 0.9 },
      this.scene,
    );
    crate.position = new Vector3(offsetX, 4.5 + Math.random() * 2.5, offsetZ);
    crate.rotation = new Vector3(Math.random(), Math.random(), Math.random());
    crate.material = this.crateMaterial;
    crate.receiveShadows = true;

    const aggregate = new PhysicsAggregate(
      crate,
      PhysicsShapeType.BOX,
      { mass: 12, restitution: 0.18, friction: 0.75 },
      this.scene,
    );

    this.atmosphere.addShadowCaster(crate);
    this.testCrates.push({ mesh: crate, aggregate });
  }

  public getActiveDynamicBodyCount(): number {
    return this.testCrates.length + this.vehicleManager.getActiveDynamicCount();
  }

  private createGroundAndRoad(): void {
    const size = WORLD_CONFIG.SIZE_METERS;

    const groundTex = this.createWeatheredGroundTexture();
    const groundMat = new PBRMaterial('groundNightPbrMat', this.scene);
    groundMat.albedoTexture = groundTex;
    groundMat.albedoColor = new Color3(0.7, 0.78, 0.7);
    groundMat.roughness = 0.78;
    groundMat.metallic = 0.04;
    groundMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    groundMat.freeze();

    const ground = MeshBuilder.CreateGround(
      'terrain150x150',
      { width: size, height: size, subdivisions: 8 },
      this.scene,
    );
    ground.material = groundMat;
    ground.receiveShadows = true;
    ground.freezeWorldMatrix();

    new PhysicsAggregate(
      ground,
      PhysicsShapeType.BOX,
      { mass: 0, restitution: 0.1, friction: 0.9 },
      this.scene,
    );

    // Rain-dampened night asphalt catches moonlight, lantern amber, and flashlight sheen
    const roadTex = this.createAsphaltRoadTexture();
    const roadMat = new PBRMaterial('roadNightPbrMat', this.scene);
    roadMat.albedoTexture = roadTex;
    roadMat.albedoColor = new Color3(0.78, 0.82, 0.88);
    roadMat.roughness = 0.48;
    roadMat.metallic = 0.12;
    roadMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    roadMat.freeze();

    const road = MeshBuilder.CreateGround(
      'abandonedRoadStrip',
      { width: WORLD_CONFIG.ROAD_WIDTH_METERS, height: size - 4 },
      this.scene,
    );
    road.position.y = 0.02;
    road.material = roadMat;
    road.receiveShadows = true;
    road.freezeWorldMatrix();

    this.crateMaterial = new PBRMaterial('havokTestCrateMat', this.scene);
    this.crateMaterial.albedoColor = new Color3(0.56, 0.39, 0.25);
    this.crateMaterial.roughness = 0.8;
    this.crateMaterial.metallic = 0.05;
    this.crateMaterial.maxSimultaneousLights = WORLD_MAX_LIGHTS;
  }

  /**
   * Places irregular rain puddles across the road and muddy approaches in 1 draw call
   * using low-roughness wet PBR water shading that reflects moonlight & flashlight beams.
   */
  private createRainPuddles(): void {
    const tex = new DynamicTexture('rainPuddleTex', { width: 256, height: 256 }, this.scene, false);
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 256, 256);

    // Layered organic ellipses build a natural irregular puddle silhouette with soft wet edges
    const blobs: Array<[number, number, number, number, number]> = [
      [128, 128, 92, 74, 0.84],
      [96, 114, 62, 52, 0.76],
      [162, 138, 66, 48, 0.76],
      [134, 92, 54, 42, 0.68],
      [114, 162, 58, 40, 0.65],
    ];
    for (const [bx, by, rx, ry, alpha] of blobs) {
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(rx, ry);
      const grad = ctx.createRadialGradient(0, 0, 0.2, 0, 0, 1);
      grad.addColorStop(0.0, `rgba(26, 38, 52, ${alpha})`);
      grad.addColorStop(0.72, `rgba(22, 32, 44, ${(alpha * 0.85).toFixed(2)})`);
      grad.addColorStop(1.0, 'rgba(18, 24, 34, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle specular rain-ring accents baked inside the puddle center
    ctx.strokeStyle = 'rgba(135, 165, 200, 0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(118, 122, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(152, 134, 16, 0, Math.PI * 2);
    ctx.stroke();

    tex.hasAlpha = true;
    tex.update(false);

    const puddleMat = new PBRMaterial('rainPuddleMat', this.scene);
    puddleMat.albedoTexture = tex;
    puddleMat.useAlphaFromAlbedoTexture = true;
    puddleMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    puddleMat.albedoColor = new Color3(0.45, 0.58, 0.72);
    puddleMat.roughness = 0.08;
    puddleMat.metallic = 0.35;
    puddleMat.alpha = 0.82;
    puddleMat.zOffset = -1;
    puddleMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    puddleMat.freeze();

    const puddle = MeshBuilder.CreateGround('rainPuddlesThinInst', { width: 1, height: 1 }, this.scene);
    puddle.material = puddleMat;
    puddle.receiveShadows = true;
    puddle.isPickable = false;

    // [x, z, scaleX, scaleZ, rotY] — placed along the road, near lamps, vehicles & house approach
    const placements: Array<[number, number, number, number, number]> = [
      [-1.1, -1.2, 2.8, 2.0, 0.3],
      [1.4, 2.6, 3.2, 2.2, -0.4],
      [-2.2, 4.8, 2.5, 1.9, 0.7],
      [0.4, 8.9, 3.6, 2.4, 0.15],
      [4.2, 12.6, 2.9, 2.1, -0.25],
      [3.6, 15.2, 2.4, 1.8, 0.6],
      [-1.5, 13.8, 3.4, 2.3, -0.5],
      [1.8, 18.6, 2.7, 2.0, 0.2],
      [-0.8, 22.8, 3.3, 2.2, 0.8],
      [0.9, -6.2, 3.1, 2.1, -0.3],
      [-2.8, -11.5, 2.6, 1.9, 0.45],
      [-5.2, 2.6, 2.4, 1.8, -0.7],
      [5.4, 5.8, 2.3, 1.7, 0.5],
      [-4.8, 9.2, 2.6, 1.9, -0.2],
    ];

    const matrices = new Float32Array(placements.length * 16);
    for (let i = 0; i < placements.length; i++) {
      const [x, z, sx, sz, rotY] = placements[i];
      const mat = Matrix.Compose(
        new Vector3(sx, 1, sz),
        Quaternion.RotationYawPitchRoll(rotY, 0, 0),
        new Vector3(x, 0.032, z),
      );
      mat.copyToArray(matrices, i * 16);
    }

    puddle.thinInstanceSetBuffer('matrix', matrices, 16, true);
    this.puddleMesh = puddle;
  }

  private createWeatheredGroundTexture(): DynamicTexture {
    const tex = new DynamicTexture('weatheredGroundTex', { width: 256, height: 256 }, this.scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = '#252d24';
    ctx.fillRect(0, 0, 256, 256);

    let seed = 7711;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 420; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 2 + rand() * 9;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(54, 68, 50, 0.28)' : 'rgba(22, 26, 20, 0.32)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 24;
    tex.vScale = 24;
    tex.update(true);
    return tex;
  }

  private createAsphaltRoadTexture(): DynamicTexture {
    const tex = new DynamicTexture('nightAsphaltTex', { width: 256, height: 512 }, this.scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = '#262a31';
    ctx.fillRect(0, 0, 256, 512);

    ctx.fillStyle = 'rgba(34, 42, 32, 0.55)';
    ctx.fillRect(0, 0, 14, 512);
    ctx.fillRect(242, 0, 14, 512);

    let seed = 5150;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 550; i++) {
      const x = rand() * 256;
      const y = rand() * 512;
      const s = 1 + rand() * 3;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(80, 88, 102, 0.22)' : 'rgba(18, 20, 24, 0.28)';
      ctx.fillRect(x, y, s, s);
    }

    ctx.fillStyle = 'rgba(196, 174, 112, 0.52)';
    ctx.fillRect(124, 48, 8, 148);
    ctx.fillRect(124, 304, 8, 148);

    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 1;
    tex.vScale = 16;
    tex.update(true);
    return tex;
  }

  public dispose(): void {
    this.weatherSystem?.dispose();
    this.weatherSystem = null;
    this.puddleMesh?.dispose();
    this.puddleMesh = null;
    this.vehicleManager.dispose();
    this.propLibrary.dispose();
    this.propsBuilder.dispose();
    this.houseBuilder.dispose();
    for (const item of this.testCrates) {
      item.aggregate.dispose();
      item.mesh.dispose();
    }
    this.testCrates.length = 0;
    this.flashlightShadowCasters.length = 0;
    this.atmosphere.dispose();
  }
}
