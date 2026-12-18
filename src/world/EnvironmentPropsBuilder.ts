import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import {
  PhysicsShapeContainer,
  PhysicsShapeCylinder,
} from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { CircleExclusion } from './worldLayoutMath';

const WORLD_MAX_LIGHTS = 5;

/**
 * Manages the multi-tier thin-instanced pine forest, forest floor undergrowth,
 * and dynamic static Havok trunk colliders synced to graphics quality presets
 * (maxTreeInstances). All roadside vehicles and clutter are now served via PropLibrary glTFs.
 */
export class EnvironmentPropsBuilder {
  private readonly scene: Scene;
  private propExclusions: readonly CircleExclusion[] = [];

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

  public build(treeCount: number, propExclusions: readonly CircleExclusion[] = []): void {
    this.propExclusions = propExclusions;
    this.createInstancedForest(treeCount);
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

    const hitsPropExclusion = (x: number, z: number, extraPadding: number): boolean => {
      for (const ex of this.propExclusions) {
        const dx = x - ex.x;
        const dz = z - ex.z;
        const r = ex.radius + extraPadding;
        if (dx * dx + dz * dz < r * r) return true;
      }
      return false;
    };

    const isClearZone = (x: number, z: number): boolean => {
      // Keep central abandoned road corridor clear
      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS + 2.8) return true;
      // Keep abandoned house + front porch yard clear
      if (x > 3.5 && x < 23.5 && z > 4.0 && z < 24.5) return true;
      // Keep player spawn area clear
      const sdx = x - -2.4;
      const sdz = z - -2.0;
      if (sdx * sdx + sdz * sdz < 25) return true;
      // Keep glTF vehicles, containers, roadblocks, and water tower clear
      return hitsPropExclusion(x, z, 0.8);
    };

    let placed = 0;
    let attempts = 0;
    while (placed < treeCount && attempts < treeCount * 8) {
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
    while (bushesPlaced < bushCount && attempts < bushCount * 6) {
      attempts++;
      const x = (rand() * 2 - 1) * half;
      const z = (rand() * 2 - 1) * half;
      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS * 0.65) continue;
      if (x > 5.0 && x < 21.0 && z > 6.5 && z < 22.0) continue;
      if (hitsPropExclusion(x, z, 0.2)) continue;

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

    this.trunkMesh?.dispose();
    this.canopyLowMesh?.dispose();
    this.canopyMidMesh?.dispose();
    this.canopyTopMesh?.dispose();
    this.bushMesh?.dispose();
  }
}
