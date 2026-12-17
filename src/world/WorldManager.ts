import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeContainer, PhysicsShapeCylinder } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType, PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { GraphicsPreset } from '../config/graphicsPresets';
import { NightAtmosphereSystem } from './NightAtmosphereSystem';

const MAX_TEST_CRATES = 12;

export class WorldManager {
  private readonly scene: Scene;
  private readonly atmosphere: NightAtmosphereSystem;
  private readonly testCrates: Array<{ mesh: Mesh; aggregate: PhysicsAggregate }> = [];
  private trunkMesh: Mesh | null = null;
  private canopyMesh: Mesh | null = null;
  private treeColliderNode: TransformNode | null = null;
  private treeColliderBody: PhysicsBody | null = null;
  private treeColliderContainer: PhysicsShapeContainer | null = null;
  private treeTrunkShape: PhysicsShapeCylinder | null = null;
  private crateMaterial!: PBRMaterial;

  constructor(scene: Scene) {
    this.scene = scene;
    this.atmosphere = new NightAtmosphereSystem(scene);
  }

  public build(preset: GraphicsPreset): void {
    this.atmosphere.build(preset);
    this.createGroundAndRoad();
    this.createGreyboxLandmarks();
    this.createInstancedForest(preset.maxTreeInstances);
    this.spawnPhysicsTestCrate();
  }

  public update(dt: number): void {
    this.atmosphere.update(dt);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.atmosphere.applyGraphicsPreset(preset);
    this.rebuildForestCount(preset.maxTreeInstances);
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

  public spawnPhysicsTestCrate(): void {
    if (this.testCrates.length >= MAX_TEST_CRATES) {
      const oldest = this.testCrates.shift();
      if (oldest) {
        this.atmosphere.removeShadowCaster(oldest.mesh);
        oldest.aggregate.dispose();
        oldest.mesh.dispose();
      }
    }

    const offsetX = (Math.random() - 0.5) * 4.0;
    const offsetZ = 3.5 + (Math.random() - 0.5) * 3.0;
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
    roadMat.roughness = 0.74;
    roadMat.metallic = 0.06;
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

  private createGreyboxLandmarks(): void {
    const houseMat = new PBRMaterial('houseFootprintMat', this.scene);
    houseMat.albedoColor = new Color3(0.32, 0.29, 0.27);
    houseMat.roughness = 0.9;
    houseMat.metallic = 0.0;
    houseMat.freeze();

    const houseShell = MeshBuilder.CreateBox(
      'phase3AbandonedHouseFootprint',
      { width: 10, height: 4.2, depth: 12 },
      this.scene,
    );
    houseShell.position = new Vector3(13, 2.1, 14);
    houseShell.material = houseMat;
    houseShell.receiveShadows = true;
    houseShell.freezeWorldMatrix();
    this.atmosphere.addShadowCaster(houseShell);

    new PhysicsAggregate(houseShell, PhysicsShapeType.BOX, { mass: 0, friction: 0.8 }, this.scene);

    const concreteMat = new PBRMaterial('testStructureMat', this.scene);
    concreteMat.albedoColor = new Color3(0.38, 0.4, 0.43);
    concreteMat.roughness = 0.86;
    concreteMat.metallic = 0.04;
    concreteMat.freeze();

    const createStaticBox = (
      name: string,
      dims: { width: number; height: number; depth: number },
      pos: Vector3,
    ): void => {
      const box = MeshBuilder.CreateBox(name, dims, this.scene);
      box.position.copyFrom(pos);
      box.material = concreteMat;
      box.receiveShadows = true;
      box.freezeWorldMatrix();
      this.atmosphere.addShadowCaster(box);
      new PhysicsAggregate(box, PhysicsShapeType.BOX, { mass: 0, friction: 0.8 }, this.scene);
    };

    createStaticBox('crouchArchPillarL', { width: 0.6, height: 2.2, depth: 0.8 }, new Vector3(-7.6, 1.1, 6));
    createStaticBox('crouchArchPillarR', { width: 0.6, height: 2.2, depth: 0.8 }, new Vector3(-4.4, 1.1, 6));
    createStaticBox('crouchArchBeam', { width: 3.8, height: 0.65, depth: 1.2 }, new Vector3(-6.0, 1.68, 6));
    createStaticBox('jumpTestLedge', { width: 2.4, height: 0.75, depth: 2.4 }, new Vector3(-6.0, 0.375, -1.5));
  }

  private createInstancedForest(treeCount: number): void {
    const trunkMat = new PBRMaterial('greyboxTrunkMat', this.scene);
    trunkMat.albedoColor = new Color3(0.26, 0.2, 0.15);
    trunkMat.roughness = 0.94;
    trunkMat.metallic = 0.0;
    trunkMat.freeze();

    const canopyMat = new PBRMaterial('greyboxCanopyMat', this.scene);
    canopyMat.albedoColor = new Color3(0.11, 0.2, 0.14);
    canopyMat.roughness = 0.88;
    canopyMat.metallic = 0.0;
    canopyMat.freeze();

    this.trunkMesh = MeshBuilder.CreateCylinder(
      'greyboxTreeTrunk',
      { diameterTop: 0.25, diameterBottom: 0.45, height: 4.5, tessellation: 6 },
      this.scene,
    );
    this.trunkMesh.material = trunkMat;
    this.trunkMesh.receiveShadows = true;

    this.canopyMesh = MeshBuilder.CreateCylinder(
      'greyboxTreeCanopy',
      { diameterTop: 0.1, diameterBottom: 3.4, height: 6.0, tessellation: 6 },
      this.scene,
    );
    this.canopyMesh.material = canopyMat;
    this.canopyMesh.receiveShadows = true;

    this.treeColliderNode = new TransformNode('forestTrunkCollidersRoot', this.scene);

    this.rebuildForestCount(treeCount);
  }

  private rebuildForestCount(treeCount: number): void {
    if (!this.trunkMesh || !this.canopyMesh) return;

    const trunkMatrices = new Float32Array(treeCount * 16);
    const canopyMatrices = new Float32Array(treeCount * 16);
    const half = WORLD_CONFIG.HALF_SIZE_METERS - 4;

    this.disposeForestColliders();

    const trunkShape = new PhysicsShapeCylinder(
      new Vector3(0, -2.25, 0),
      new Vector3(0, 2.25, 0),
      0.21,
      this.scene,
    );
    trunkShape.material = { friction: 0.6, restitution: 0.05 };
    const colliderContainer = new PhysicsShapeContainer(this.scene);
    const identityQuat = Quaternion.Identity();

    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    let placed = 0;
    let attempts = 0;
    while (placed < treeCount && attempts < treeCount * 6) {
      attempts++;
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;

      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS + 3.0) continue;
      if (x > 4 && x < 23 && z > 4 && z < 24) continue;
      if (x < -3 && x > -11 && z > -5 && z < 10) continue;

      const scale = 0.8 + rand() * 0.7;
      const rotY = rand() * Math.PI * 2;
      const rotation = Quaternion.RotationYawPitchRoll(rotY, 0, 0);
      const scaleVec = new Vector3(scale, scale, scale);
      const trunkCenter = new Vector3(x, 2.25 * scale, z);

      const trunkMatrix = Matrix.Compose(scaleVec, rotation, trunkCenter);
      trunkMatrix.copyToArray(trunkMatrices, placed * 16);

      const canopyMatrix = Matrix.Compose(scaleVec, rotation, new Vector3(x, 5.8 * scale, z));
      canopyMatrix.copyToArray(canopyMatrices, placed * 16);

      colliderContainer.addChild(trunkShape, trunkCenter, identityQuat, scaleVec);

      placed++;
    }

    this.trunkMesh.thinInstanceSetBuffer('matrix', trunkMatrices.subarray(0, placed * 16), 16, true);
    this.canopyMesh.thinInstanceSetBuffer(
      'matrix',
      canopyMatrices.subarray(0, placed * 16),
      16,
      true,
    );

    if (this.treeColliderNode && placed > 0) {
      const body = new PhysicsBody(
        this.treeColliderNode,
        PhysicsMotionType.STATIC,
        false,
        this.scene,
      );
      body.shape = colliderContainer;
      this.treeTrunkShape = trunkShape;
      this.treeColliderContainer = colliderContainer;
      this.treeColliderBody = body;
    } else {
      colliderContainer.dispose();
      trunkShape.dispose();
    }
  }

  private disposeForestColliders(): void {
    this.treeColliderBody?.dispose();
    this.treeColliderBody = null;
    this.treeColliderContainer?.dispose();
    this.treeColliderContainer = null;
    this.treeTrunkShape?.dispose();
    this.treeTrunkShape = null;
  }

  public dispose(): void {
    this.disposeForestColliders();
    this.treeColliderNode?.dispose();
    this.treeColliderNode = null;
    for (const item of this.testCrates) {
      item.aggregate.dispose();
      item.mesh.dispose();
    }
    this.testCrates.length = 0;
    this.atmosphere.dispose();
  }
}
