import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import {
  PhysicsShapeBox,
  PhysicsShapeContainer,
  PhysicsShapeCylinder,
} from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { WORLD_CONFIG } from '../config/gameConstants';

const WORLD_MAX_LIGHTS = 5;

export interface PropsBuildResult {
  shadowCasters: AbstractMesh[];
  flashlightShadowCasters: AbstractMesh[];
}

export class EnvironmentPropsBuilder {
  private readonly scene: Scene;
  private readonly mergedMeshes: Mesh[] = [];
  private readonly staticShapes: PhysicsShapeBox[] = [];
  private propColliderNode: TransformNode | null = null;
  private propColliderContainer: PhysicsShapeContainer | null = null;
  private propColliderBody: PhysicsBody | null = null;

  // Multi-tier instanced pine forest + undergrowth
  private trunkMesh: Mesh | null = null;
  private canopyLowMesh: Mesh | null = null;
  private canopyMidMesh: Mesh | null = null;
  private canopyTopMesh: Mesh | null = null;
  private bushMesh: Mesh | null = null;

  // Dynamic static Havok trunk colliders synced to graphics preset tree density
  private treeColliderNode: TransformNode | null = null;
  private treeColliderBody: PhysicsBody | null = null;
  private treeColliderContainer: PhysicsShapeContainer | null = null;
  private treeTrunkShape: PhysicsShapeCylinder | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public build(treeCount: number): PropsBuildResult {
    const shadowCasters: AbstractMesh[] = [];
    const flashlightShadowCasters: AbstractMesh[] = [];

    const propResult = this.buildVehiclesAndRoadsideProps();
    shadowCasters.push(...propResult.shadowCasters);
    flashlightShadowCasters.push(...propResult.flashlightShadowCasters);

    this.createInstancedForest(treeCount);

    return { shadowCasters, flashlightShadowCasters };
  }

  public rebuildForestCount(treeCount: number): void {
    if (
      !this.trunkMesh ||
      !this.canopyLowMesh ||
      !this.canopyMidMesh ||
      !this.canopyTopMesh ||
      !this.bushMesh
    ) {
      return;
    }

    const trunkMatrices = new Float32Array(treeCount * 16);
    const lowMatrices = new Float32Array(treeCount * 16);
    const midMatrices = new Float32Array(treeCount * 16);
    const topMatrices = new Float32Array(treeCount * 16);
    const bushCount = Math.round(treeCount * 0.75);
    const bushMatrices = new Float32Array(bushCount * 16);

    const half = WORLD_CONFIG.HALF_SIZE_METERS - 4;
    this.disposeForestColliders();

    const trunkShape = new PhysicsShapeCylinder(
      new Vector3(0, -2.5, 0),
      new Vector3(0, 2.5, 0),
      0.22,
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

    const isClearZone = (x: number, z: number): boolean => {
      // Keep central abandoned road corridor clear
      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS + 2.8) return true;
      // Keep abandoned house + front porch yard clear
      if (x > 3.5 && x < 23.5 && z > 4.0 && z < 24.5) return true;
      // Keep crouch archway & jump ledge clear
      if (x < -3.0 && x > -11.5 && z > -5.5 && z < 10.5) return true;
      return false;
    };

    let placed = 0;
    let attempts = 0;
    while (placed < treeCount && attempts < treeCount * 6) {
      attempts++;
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;
      if (isClearZone(x, z)) continue;

      const scale = 0.85 + rand() * 0.75;
      const rotY = rand() * Math.PI * 2;
      const rotation = Quaternion.RotationYawPitchRoll(rotY, 0, 0);
      const scaleVec = new Vector3(scale, scale, scale);
      const trunkCenter = new Vector3(x, 2.5 * scale, z);

      Matrix.Compose(scaleVec, rotation, trunkCenter).copyToArray(trunkMatrices, placed * 16);
      Matrix.Compose(scaleVec, rotation, new Vector3(x, 4.1 * scale, z)).copyToArray(
        lowMatrices,
        placed * 16,
      );
      Matrix.Compose(scaleVec, rotation, new Vector3(x, 6.2 * scale, z)).copyToArray(
        midMatrices,
        placed * 16,
      );
      Matrix.Compose(scaleVec, rotation, new Vector3(x, 8.0 * scale, z)).copyToArray(
        topMatrices,
        placed * 16,
      );

      colliderContainer.addChild(trunkShape, trunkCenter, identityQuat, scaleVec);
      placed++;
    }

    // Place dark forest floor undergrowth bushes (non-blocking visual density)
    let bushesPlaced = 0;
    attempts = 0;
    while (bushesPlaced < bushCount && attempts < bushCount * 5) {
      attempts++;
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;
      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS * 0.65) continue;
      if (x > 5.0 && x < 21.0 && z > 6.5 && z < 22.0) continue;

      const sx = 0.75 + rand() * 1.1;
      const sy = 0.55 + rand() * 0.65;
      const rot = Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0);
      Matrix.Compose(new Vector3(sx, sy, sx), rot, new Vector3(x, 0.35 * sy, z)).copyToArray(
        bushMatrices,
        bushesPlaced * 16,
      );
      bushesPlaced++;
    }

    this.trunkMesh.thinInstanceSetBuffer('matrix', trunkMatrices.subarray(0, placed * 16), 16, true);
    this.canopyLowMesh.thinInstanceSetBuffer('matrix', lowMatrices.subarray(0, placed * 16), 16, true);
    this.canopyMidMesh.thinInstanceSetBuffer('matrix', midMatrices.subarray(0, placed * 16), 16, true);
    this.canopyTopMesh.thinInstanceSetBuffer('matrix', topMatrices.subarray(0, placed * 16), 16, true);
    this.bushMesh.thinInstanceSetBuffer('matrix', bushMatrices.subarray(0, bushesPlaced * 16), 16, true);

    if (this.treeColliderNode && placed > 0) {
      const body = new PhysicsBody(this.treeColliderNode, PhysicsMotionType.STATIC, false, this.scene);
      body.shape = colliderContainer;
      this.treeTrunkShape = trunkShape;
      this.treeColliderContainer = colliderContainer;
      this.treeColliderBody = body;
    } else {
      colliderContainer.dispose();
      trunkShape.dispose();
    }
  }

  private buildVehiclesAndRoadsideProps(): PropsBuildResult {
    const rustedCarMat = new PBRMaterial('rustedCarBodyMat', this.scene);
    rustedCarMat.albedoColor = new Color3(0.32, 0.2, 0.17);
    rustedCarMat.roughness = 0.74;
    rustedCarMat.metallic = 0.42;
    rustedCarMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    rustedCarMat.freeze();

    const darkMetalMat = new PBRMaterial('vehicleChassisMat', this.scene);
    darkMetalMat.albedoColor = new Color3(0.11, 0.12, 0.14);
    darkMetalMat.roughness = 0.85;
    darkMetalMat.metallic = 0.25;
    darkMetalMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    darkMetalMat.freeze();

    const concreteMat = new PBRMaterial('roadsideConcreteMat', this.scene);
    concreteMat.albedoColor = new Color3(0.38, 0.4, 0.43);
    concreteMat.roughness = 0.88;
    concreteMat.metallic = 0.04;
    concreteMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    concreteMat.freeze();

    const woodFenceMat = new PBRMaterial('brokenFenceWoodMat', this.scene);
    woodFenceMat.albedoColor = new Color3(0.3, 0.23, 0.17);
    woodFenceMat.roughness = 0.92;
    woodFenceMat.metallic = 0.02;
    woodFenceMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    woodFenceMat.freeze();

    const carBodyMeshes: Mesh[] = [];
    const darkMetalMeshes: Mesh[] = [];
    const concreteMeshes: Mesh[] = [];
    const woodMeshes: Mesh[] = [];

    const container = new PhysicsShapeContainer(this.scene);
    this.propColliderContainer = container;
    const identityQuat = Quaternion.Identity();

    const addCollider = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      yawRad = 0,
    ): void => {
      const shape = new PhysicsShapeBox(Vector3.Zero(), identityQuat, new Vector3(w, h, d), this.scene);
      shape.material = { friction: 0.8, restitution: 0.05 };
      this.staticShapes.push(shape);
      const q = yawRad !== 0 ? Quaternion.RotationYawPitchRoll(yawRad, 0, 0) : identityQuat;
      container.addChild(shape, new Vector3(x, y, z), q);
    };

    const addPart = (
      bucket: Mesh[],
      name: string,
      w: number,
      h: number,
      d: number,
      pos: Vector3,
      rotY = 0,
      rotZ = 0,
    ): void => {
      const box = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
      box.position.copyFrom(pos);
      box.rotation.set(0, rotY, rotZ);
      box.computeWorldMatrix(true);
      bucket.push(box);
    };

    // Helper: Abandoned rusted sedan / pickup vehicle built from clean chassis, cabin, hood, and wheels
    const addAbandonedVehicle = (
      id: string,
      cx: number,
      cz: number,
      yawRad: number,
      isPickup: boolean,
    ): void => {
      const cos = Math.cos(yawRad);
      const sin = Math.sin(yawRad);
      const localToWorld = (lx: number, ly: number, lz: number): Vector3 =>
        new Vector3(cx + lx * cos + lz * sin, ly, cz - lx * sin + lz * cos);

      const length = isPickup ? 4.8 : 4.2;
      const width = 1.85;

      // Main lower body chassis
      addPart(carBodyMeshes, `${id}_body`, width, 0.72, length, localToWorld(0, 0.68, 0), yawRad);
      // Cabin roof
      const cabLen = isPickup ? 1.6 : 2.1;
      const cabZ = isPickup ? 0.55 : -0.15;
      addPart(carBodyMeshes, `${id}_cab`, width - 0.18, 0.64, cabLen, localToWorld(0, 1.32, cabZ), yawRad);
      // Darkened window band & bumpers
      addPart(darkMetalMeshes, `${id}_glass`, width - 0.14, 0.44, cabLen - 0.12, localToWorld(0, 1.3, cabZ), yawRad);
      addPart(darkMetalMeshes, `${id}_bumpF`, width + 0.08, 0.24, 0.22, localToWorld(0, 0.44, length * 0.5), yawRad);
      addPart(darkMetalMeshes, `${id}_bumpR`, width + 0.08, 0.24, 0.22, localToWorld(0, 0.44, -length * 0.5), yawRad);

      // 4 dark wheels
      const wheelOffsets: Array<[number, number]> = [
        [-width * 0.46, length * 0.31],
        [width * 0.46, length * 0.31],
        [-width * 0.46, -length * 0.31],
        [width * 0.46, -length * 0.31],
      ];
      for (let i = 0; i < wheelOffsets.length; i++) {
        const [wx, wz] = wheelOffsets[i];
        const wheel = MeshBuilder.CreateCylinder(
          `${id}_wheel_${i}`,
          { diameter: 0.68, height: 0.24, tessellation: 10 },
          this.scene,
        );
        wheel.position.copyFrom(localToWorld(wx, 0.34, wz));
        wheel.rotation.set(0, yawRad, Math.PI / 2);
        wheel.computeWorldMatrix(true);
        darkMetalMeshes.push(wheel);
      }

      // Single crisp bounding collider for the vehicle
      addCollider(cx, 0.85, cz, width, 1.65, length, yawRad);
    };

    // 1. Abandoned rusted sedan stalled half-off the road near the abandoned house approach
    addAbandonedVehicle('abandonedSedan', 2.8, 5.2, -0.34, false);

    // 2. Abandoned pickup truck further north down the foggy road
    addAbandonedVehicle('abandonedPickup', -2.6, 25.5, 0.42, true);

    // 3. Preserved Phase 2 crouch archway & jump test ledge beside the road
    addPart(concreteMeshes, 'crouchArchPillarL', 0.6, 2.2, 0.8, new Vector3(-7.6, 1.1, 6));
    addCollider(-7.6, 1.1, 6, 0.6, 2.2, 0.8);
    addPart(concreteMeshes, 'crouchArchPillarR', 0.6, 2.2, 0.8, new Vector3(-4.4, 1.1, 6));
    addCollider(-4.4, 1.1, 6, 0.6, 2.2, 0.8);
    addPart(concreteMeshes, 'crouchArchBeam', 3.8, 0.65, 1.2, new Vector3(-6.0, 1.68, 6));
    addCollider(-6.0, 1.68, 6, 3.8, 0.65, 1.2);
    addPart(concreteMeshes, 'jumpTestLedge', 2.4, 0.75, 2.4, new Vector3(-6.0, 0.375, -1.5));
    addCollider(-6.0, 0.375, -1.5, 2.4, 0.75, 2.4);

    // 4. Concrete highway jersey barriers along road edges
    const barriers: Array<[number, number, number]> = [
      [4.2, -7.5, 0.18],
      [4.3, 19.5, -0.1],
      [-4.2, 16.0, 0.08],
    ];
    for (let i = 0; i < barriers.length; i++) {
      const [bx, bz, rot] = barriers[i];
      addPart(concreteMeshes, `roadBarrier_${i}`, 0.55, 0.85, 2.8, new Vector3(bx, 0.425, bz), rot);
      addCollider(bx, 0.425, bz, 0.55, 0.85, 2.8, rot);
    }

    // 5. Broken wooden yard fence lining the front of the abandoned house lot
    const fencePosts: Array<[number, number]> = [
      [5.2, 7.6],
      [5.2, 10.2],
      [5.2, 16.6],
      [5.2, 19.6],
    ];
    for (let i = 0; i < fencePosts.length; i++) {
      const [fx, fz] = fencePosts[i];
      addPart(woodMeshes, `fencePost_${i}`, 0.16, 1.25, 0.16, new Vector3(fx, 0.625, fz));
      addCollider(fx, 0.625, fz, 0.24, 1.25, 0.24);
    }
    addPart(woodMeshes, 'fenceRailS', 0.08, 0.12, 2.6, new Vector3(5.2, 0.88, 8.9), 0, 0.06);
    addPart(woodMeshes, 'fenceRailN', 0.08, 0.12, 3.0, new Vector3(5.2, 0.84, 18.1), 0, -0.05);

    // 6. Fallen dead logs & mossy roadside boulders
    addPart(woodMeshes, 'fallenLog1', 0.42, 0.42, 4.2, new Vector3(-7.4, 0.21, 13.8), 0.72);
    addCollider(-7.4, 0.21, 13.8, 0.5, 0.45, 4.2, 0.72);
    addPart(concreteMeshes, 'roadsideBoulder1', 1.5, 1.0, 1.3, new Vector3(6.8, 0.45, -3.4), 0.45);
    addCollider(6.8, 0.45, -3.4, 1.5, 1.0, 1.3, 0.45);

    const shadowCasters: AbstractMesh[] = [];
    const flashlightShadowCasters: AbstractMesh[] = [];

    const mergeAndStore = (
      name: string,
      meshes: Mesh[],
      mat: PBRMaterial,
      castFlashlight: boolean,
    ): void => {
      if (meshes.length === 0) return;
      const merged = Mesh.MergeMeshes(meshes, true, true, undefined, false, false);
      if (!merged) return;
      merged.name = name;
      merged.material = mat;
      merged.receiveShadows = true;
      merged.freezeWorldMatrix();
      this.mergedMeshes.push(merged);
      shadowCasters.push(merged);
      if (castFlashlight) flashlightShadowCasters.push(merged);
    };

    mergeAndStore('abandonedVehiclesBody', carBodyMeshes, rustedCarMat, true);
    mergeAndStore('abandonedVehiclesTrim', darkMetalMeshes, darkMetalMat, false);
    mergeAndStore('roadsideConcreteStructures', concreteMeshes, concreteMat, true);
    mergeAndStore('roadsideWoodFences', woodMeshes, woodFenceMat, false);

    const node = new TransformNode('environmentPropsColliderRoot', this.scene);
    const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, this.scene);
    body.shape = container;
    this.propColliderNode = node;
    this.propColliderBody = body;

    return { shadowCasters, flashlightShadowCasters };
  }

  private createInstancedForest(treeCount: number): void {
    const trunkMat = new PBRMaterial('pineTrunkMat', this.scene);
    trunkMat.albedoColor = new Color3(0.24, 0.18, 0.13);
    trunkMat.roughness = 0.94;
    trunkMat.metallic = 0.0;
    trunkMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    trunkMat.freeze();

    const pineDarkMat = new PBRMaterial('pineFoliageDarkMat', this.scene);
    pineDarkMat.albedoColor = new Color3(0.09, 0.17, 0.12);
    pineDarkMat.roughness = 0.88;
    pineDarkMat.metallic = 0.0;
    pineDarkMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    pineDarkMat.freeze();

    const bushMat = new PBRMaterial('forestBushMat', this.scene);
    bushMat.albedoColor = new Color3(0.11, 0.18, 0.11);
    bushMat.roughness = 0.92;
    bushMat.metallic = 0.0;
    bushMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    bushMat.freeze();

    this.trunkMesh = MeshBuilder.CreateCylinder(
      'pineTrunkInst',
      { diameterTop: 0.22, diameterBottom: 0.48, height: 5.0, tessellation: 7 },
      this.scene,
    );
    this.trunkMesh.material = trunkMat;
    this.trunkMesh.receiveShadows = true;

    this.canopyLowMesh = MeshBuilder.CreateCylinder(
      'pineCanopyLowInst',
      { diameterTop: 0.9, diameterBottom: 3.8, height: 3.1, tessellation: 7 },
      this.scene,
    );
    this.canopyLowMesh.material = pineDarkMat;
    this.canopyLowMesh.receiveShadows = true;

    this.canopyMidMesh = MeshBuilder.CreateCylinder(
      'pineCanopyMidInst',
      { diameterTop: 0.55, diameterBottom: 2.9, height: 2.8, tessellation: 7 },
      this.scene,
    );
    this.canopyMidMesh.material = pineDarkMat;
    this.canopyMidMesh.receiveShadows = true;

    this.canopyTopMesh = MeshBuilder.CreateCylinder(
      'pineCanopyTopInst',
      { diameterTop: 0.08, diameterBottom: 1.85, height: 2.3, tessellation: 6 },
      this.scene,
    );
    this.canopyTopMesh.material = pineDarkMat;
    this.canopyTopMesh.receiveShadows = true;

    this.bushMesh = MeshBuilder.CreatePolyhedron(
      'forestBushInst',
      { type: 1, size: 0.62 },
      this.scene,
    );
    this.bushMesh.material = bushMat;
    this.bushMesh.receiveShadows = true;

    this.treeColliderNode = new TransformNode('forestTrunkCollidersRoot', this.scene);
    this.rebuildForestCount(treeCount);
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

    this.propColliderBody?.dispose();
    this.propColliderContainer?.dispose();
    for (const s of this.staticShapes) {
      s.dispose();
    }
    this.staticShapes.length = 0;
    this.propColliderNode?.dispose();

    for (const m of this.mergedMeshes) {
      m.dispose();
    }
    this.mergedMeshes.length = 0;

    this.trunkMesh?.dispose();
    this.canopyLowMesh?.dispose();
    this.canopyMidMesh?.dispose();
    this.canopyTopMesh?.dispose();
    this.bushMesh?.dispose();
  }
}
