import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate';
import { PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { GraphicsPreset } from '../config/graphicsPresets';
import type { InteractPromptPayload, WorldZoneName } from '../types/events';
import { AbandonedHouseBuilder } from './AbandonedHouseBuilder';
import { EnvironmentPropsBuilder } from './EnvironmentPropsBuilder';
import { NightAtmosphereSystem } from './NightAtmosphereSystem';
import { WeatherSystem } from './WeatherSystem';
import { stepTransitionFactor } from './zoneLightingMath';

const MAX_TEST_CRATES = 12;
const WORLD_MAX_LIGHTS = 5;

export class WorldManager {
  private readonly scene: Scene;
  private readonly atmosphere: NightAtmosphereSystem;
  private readonly houseBuilder: AbandonedHouseBuilder;
  private readonly propsBuilder: EnvironmentPropsBuilder;
  private weatherSystem: WeatherSystem | null = null;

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
  }

  public build(preset: GraphicsPreset): void {
    this.atmosphere.build(preset);
    this.createGroundAndRoad();

    const houseResult = this.houseBuilder.build();
    this.registerShadowCasters(houseResult.shadowCasters);
    this.flashlightShadowCasters.push(...houseResult.flashlightShadowCasters);

    const propsResult = this.propsBuilder.build(preset.maxTreeInstances);
    this.registerShadowCasters(propsResult.shadowCasters);
    this.flashlightShadowCasters.push(...propsResult.flashlightShadowCasters);

    this.weatherSystem = new WeatherSystem(this.scene, houseResult.roofBounds);
    this.weatherSystem.build(preset);

    this.spawnPhysicsTestCrate();
  }

  public update(dt: number, playerFeetPos: Vector3): void {
    const inside = this.houseBuilder.isPointInsideHouse(playerFeetPos.x, playerFeetPos.z);
    this.currentZone = inside ? 'ABANDONED HOUSE' : 'FOREST ROAD';
    this.interiorBlend = stepTransitionFactor(this.interiorBlend, inside ? 1 : 0, dt, 2.2);

    this.houseBuilder.update(dt);
    const lightningFlash = this.weatherSystem?.update(dt, playerFeetPos) ?? 0;
    this.atmosphere.update(dt, this.interiorBlend, lightningFlash);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.atmosphere.applyGraphicsPreset(preset);
    this.propsBuilder.rebuildForestCount(preset.maxTreeInstances);
    this.weatherSystem?.applyGraphicsPreset(preset);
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

  public getCurrentZone(): WorldZoneName {
    return this.currentZone;
  }

  public getNearestInteractPrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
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
    return this.testCrates.length;
  }

  private createGroundAndRoad(): void {
    const size = WORLD_CONFIG.SIZE_METERS;

    const groundTex = this.createWeatheredGroundTexture();
    const groundMat = new PBRMaterial('groundNightPbrMat', this.scene);
    groundMat.albedoTexture = groundTex;
    groundMat.albedoColor = new Color3(0.75, 0.82, 0.74);
    groundMat.roughness = 0.92;
    groundMat.metallic = 0.0;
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

    const roadTex = this.createAsphaltRoadTexture();
    const roadMat = new PBRMaterial('roadNightPbrMat', this.scene);
    roadMat.albedoTexture = roadTex;
    roadMat.albedoColor = new Color3(0.82, 0.85, 0.9);
    roadMat.roughness = 0.68;
    roadMat.metallic = 0.08;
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
    ctx.fillStyle = '#2a2e35';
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
