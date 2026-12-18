import '@babylonjs/loaders/glTF';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeBox, PhysicsShapeContainer } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Node } from '@babylonjs/core/node';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { resolveAssetUrl } from '../config/platform';
import {
  isDriveableVehiclePropId,
  type DriveableVehiclePropId,
  type DriveableVehicleSpawn,
  type DynamicVehicleVisual,
} from '../vehicles/vehicleTypes';
import {
  WORLD_PROP_CATALOG,
  WORLD_PROP_DIR,
  type BoxExtent,
  type PropPlacement,
  type WorldPropId,
} from './propTypes';
import { selectNearestShadowProps } from './worldLayoutMath';

const WORLD_MAX_LIGHTS = 5;
const NEAR_SHADOW_RADIUS_METERS = 30;
const MAX_ACTIVE_SHADOW_PROPS = 10;

type WheelPartTag = 'body' | 'frontL' | 'frontR' | 'back';

interface TemplateMeshPart {
  sourceMesh: Mesh;
  localPosition: Vector3;
  localRotation: Quaternion;
  localScaling: Vector3;
  wheelTag: WheelPartTag;
}

interface PropTemplate {
  id: WorldPropId;
  container: AssetContainer;
  rootRotation: Quaternion;
  rootScaling: Vector3;
  groundOffsetY: number;
  measuredBounds: BoxExtent;
  boundsCenterLocal: Vector3;
  /** True when FrontWheel nodes sit at -Z in Babylon space so dynamic cars flip 180 deg to drive along +Z. */
  needsForwardFlip: boolean;
  parts: TemplateMeshPart[];
}

interface PlacedPropRecord {
  id: string;
  propId: WorldPropId;
  x: number;
  z: number;
  root: TransformNode;
  instances: InstancedMesh[];
  castsShadow: boolean;
  body: PhysicsBody | null;
  shapeContainer: PhysicsShapeContainer | null;
  boxShape: PhysicsShapeBox | null;
}

export interface PropLampFixtureRequest {
  id: string;
  basePosition: Vector3;
  bulbHeight: number;
  phaseOffset: number;
}

/**
 * Loads each Quaternius CC0 glTF prop once, unifies the embedded 'Atlas' material into
 * a single night-calibrated frozen PBRMaterial (maxSimultaneousLights = 5), places all static
 * props and dynamic vehicles with GPU InstancedMesh (createInstance), attaches static Havok box
 * colliders to wrecks/props, and enables moon shadows only on the nearest props for 60+ FPS mobile.
 */
export class PropLibrary {
  private readonly scene: Scene;
  private readonly templates = new Map<WorldPropId, PropTemplate>();
  private readonly placedProps: PlacedPropRecord[] = [];
  private readonly activeShadowPropIds = new Set<string>();

  private sharedAtlasMaterial: PBRMaterial | null = null;
  private readonly sharedExtraMaterials = new Map<string, Material>();
  private lastShadowUpdateX = Number.POSITIVE_INFINITY;
  private lastShadowUpdateZ = Number.POSITIVE_INFINITY;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /**
   * Preloads all distinct glTF models required by `placements` once, places static props
   * with Havok box colliders, and returns spawn descriptors for any driveable vehicles.
   */
  public async loadAndPlaceLayout(placements: readonly PropPlacement[]): Promise<{
    flashlightShadowCasters: AbstractMesh[];
    lampFixtures: PropLampFixtureRequest[];
    driveableSpawns: DriveableVehicleSpawn[];
  }> {
    const uniqueIds = Array.from(new Set(placements.map((p) => p.id)));
    await Promise.all(uniqueIds.map((id) => this.loadTemplateOnce(id)));

    const flashlightShadowCasters: AbstractMesh[] = [];
    const lampFixtures: PropLampFixtureRequest[] = [];
    const driveableSpawns: DriveableVehicleSpawn[] = [];

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];

      // Driveable vehicles are instantiated dynamically by VehicleManager using the same cached glTF template
      if (p.driveable && isDriveableVehiclePropId(p.id)) {
        driveableSpawns.push({
          id: `driveable_${p.id}_${i}`,
          propId: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
          yawRad: p.yawRad,
          scale: p.scale,
        });
        continue;
      }

      const def = WORLD_PROP_CATALOG[p.id];
      const record = this.placeInstance(p, i);
      if (record && def.castsShadow) {
        // Large vehicles, containers, and barriers cast crisp flashlight shadows
        if (
          p.id.startsWith('Vehicle_') ||
          p.id.startsWith('Container_') ||
          p.id.startsWith('TrafficBarrier_') ||
          p.id === 'PlasticBarrier'
        ) {
          flashlightShadowCasters.push(...record.instances);
        }
      }

      if (p.registerLampLight && def.lampBulbHeight !== undefined) {
        lampFixtures.push({
          id: `gltfStreetLamp_${i}`,
          basePosition: new Vector3(p.x, p.y, p.z),
          bulbHeight: def.lampBulbHeight * p.scale,
          phaseOffset: 0.9 + i * 0.73,
        });
      }
    }

    return { flashlightShadowCasters, lampFixtures, driveableSpawns };
  }

  /**
   * Instantiates a dynamic driveable vehicle from its cached glTF template via createInstance()
   * (zero clones, shared Atlas material), auto-aligned so front wheels point along local +Z.
   */
  public instantiateDynamicVehicle(
    propId: DriveableVehiclePropId,
    instanceId: string,
    scale: number,
  ): DynamicVehicleVisual | null {
    const template = this.templates.get(propId);
    if (!template || template.parts.length === 0) return null;

    const root = new TransformNode(instanceId, this.scene);

    // Child visual container allows visual-only suspension pitch/roll in Checkpoint 2
    const bodyVisualNode = new TransformNode(`${instanceId}_bodyVisual`, this.scene);
    bodyVisualNode.parent = root;
    bodyVisualNode.scaling.setAll(scale);

    // Ensure vehicle forward axis aligns with local +Z regardless of glTF export facing
    const alignNode = new TransformNode(`${instanceId}_align`, this.scene);
    alignNode.parent = bodyVisualNode;
    if (template.needsForwardFlip) {
      alignNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI, 0, 0);
    }

    const gltfSpaceNode = new TransformNode(`${instanceId}_gltfSpace`, this.scene);
    gltfSpaceNode.parent = alignNode;
    gltfSpaceNode.position.set(0, template.groundOffsetY, 0);
    gltfSpaceNode.rotationQuaternion = template.rootRotation.clone();
    gltfSpaceNode.scaling.copyFrom(template.rootScaling);

    const instances: InstancedMesh[] = [];
    const frontWheelL: InstancedMesh[] = [];
    const frontWheelR: InstancedMesh[] = [];
    const backWheels: InstancedMesh[] = [];

    for (let i = 0; i < template.parts.length; i++) {
      const part = template.parts[i];
      const inst = part.sourceMesh.createInstance(`${instanceId}_part_${i}`);
      inst.parent = gltfSpaceNode;
      inst.position.copyFrom(part.localPosition);
      inst.rotationQuaternion = part.localRotation.clone();
      inst.scaling.copyFrom(part.localScaling);
      inst.isPickable = false;
      instances.push(inst);

      if (part.wheelTag === 'frontL') {
        frontWheelL.push(inst);
      } else if (part.wheelTag === 'frontR') {
        frontWheelR.push(inst);
      } else if (part.wheelTag === 'back') {
        backWheels.push(inst);
      }
    }

    const boundsCenterLocal = template.needsForwardFlip
      ? new Vector3(
          -template.boundsCenterLocal.x,
          template.boundsCenterLocal.y,
          -template.boundsCenterLocal.z,
        )
      : template.boundsCenterLocal.clone();

    return {
      root,
      bodyVisualNode,
      instances,
      frontWheelL,
      frontWheelR,
      backWheels,
      bounds: { ...template.measuredBounds },
      boundsCenterLocal,
    };
  }

  /**
   * Dynamically enables moon shadows only on the nearest shadow-eligible static props around the player.
   */
  public updateNearestMoonShadows(
    focusPos: Vector3,
    addShadowCaster: (mesh: AbstractMesh) => void,
    removeShadowCaster: (mesh: AbstractMesh) => void,
    force = false,
  ): void {
    const dx = focusPos.x - this.lastShadowUpdateX;
    const dz = focusPos.z - this.lastShadowUpdateZ;
    if (!force && dx * dx + dz * dz < 9.0) return;

    this.lastShadowUpdateX = focusPos.x;
    this.lastShadowUpdateZ = focusPos.z;

    const shadowEligible = this.placedProps.filter((p) => p.castsShadow);
    const nearest = selectNearestShadowProps(
      shadowEligible,
      focusPos.x,
      focusPos.z,
      NEAR_SHADOW_RADIUS_METERS,
      MAX_ACTIVE_SHADOW_PROPS,
    );
    const nextIds = new Set(nearest.map((p) => p.id));

    for (const record of shadowEligible) {
      const wasActive = this.activeShadowPropIds.has(record.id);
      const shouldBeActive = nextIds.has(record.id);
      if (wasActive && !shouldBeActive) {
        for (const inst of record.instances) {
          removeShadowCaster(inst);
        }
        this.activeShadowPropIds.delete(record.id);
      } else if (!wasActive && shouldBeActive) {
        for (const inst of record.instances) {
          addShadowCaster(inst);
        }
        this.activeShadowPropIds.add(record.id);
      }
    }
  }

  private async loadTemplateOnce(id: WorldPropId): Promise<PropTemplate | null> {
    const existing = this.templates.get(id);
    if (existing) return existing;

    const def = WORLD_PROP_CATALOG[id];
    const url = resolveAssetUrl(`${WORLD_PROP_DIR}/${def.fileName}`);

    try {
      const container = await LoadAssetContainerAsync(url, this.scene, {
        pluginExtension: '.gltf',
      });
      container.addAllToScene();

      const gltfRoot = container.meshes[0];
      if (!gltfRoot) {
        container.dispose();
        return null;
      }

      // Compute exact world transforms & bounding box before parking template off-world
      gltfRoot.computeWorldMatrix(true);
      for (const m of container.meshes) {
        m.computeWorldMatrix(true);
      }

      const bounds = gltfRoot.getHierarchyBoundingVectors(true);
      const rawW = bounds.max.x - bounds.min.x;
      const rawH = bounds.max.y - bounds.min.y;
      const rawD = bounds.max.z - bounds.min.z;

      const measuredBounds: BoxExtent = {
        width: Number.isFinite(rawW) && rawW > 0.05 ? rawW : def.defaultBounds.width,
        height: Number.isFinite(rawH) && rawH > 0.01 ? rawH : def.defaultBounds.height,
        depth: Number.isFinite(rawD) && rawD > 0.05 ? rawD : def.defaultBounds.depth,
      };
      const groundOffsetY = Number.isFinite(bounds.min.y) ? -bounds.min.y : 0;
      const boundsCenterLocal = new Vector3(
        Number.isFinite(bounds.min.x + bounds.max.x) ? (bounds.min.x + bounds.max.x) * 0.5 : 0,
        measuredBounds.height * 0.5,
        Number.isFinite(bounds.min.z + bounds.max.z) ? (bounds.min.z + bounds.max.z) * 0.5 : 0,
      );

      const rootWorldInv = gltfRoot.getWorldMatrix().clone().invert();
      const rootRotation = gltfRoot.rotationQuaternion
        ? gltfRoot.rotationQuaternion.clone()
        : Quaternion.RotationYawPitchRoll(
            gltfRoot.rotation.y,
            gltfRoot.rotation.x,
            gltfRoot.rotation.z,
          );
      const rootScaling = gltfRoot.scaling.clone();

      const parts: TemplateMeshPart[] = [];
      const duplicateMaterials = new Set<Material>();
      let frontWheelZSum = 0;
      let frontWheelCount = 0;
      let backWheelZSum = 0;
      let backWheelCount = 0;

      for (const rawMesh of container.meshes) {
        if (!(rawMesh instanceof Mesh) || rawMesh.getTotalVertices() === 0) continue;

        const relMatrix = rawMesh.getWorldMatrix().multiply(rootWorldInv);
        const localScaling = new Vector3();
        const localRotation = new Quaternion();
        const localPosition = new Vector3();
        relMatrix.decompose(localScaling, localRotation, localPosition);

        const wheelTag = this.classifyWheelPart(rawMesh, gltfRoot);
        const worldZ = rawMesh.getAbsolutePosition().z;
        if (wheelTag === 'frontL' || wheelTag === 'frontR') {
          frontWheelZSum += worldZ;
          frontWheelCount++;
        } else if (wheelTag === 'back') {
          backWheelZSum += worldZ;
          backWheelCount++;
        }

        this.unifyAndCalibrateMaterial(rawMesh, def.isDecal === true, duplicateMaterials);

        // Hide template source mesh while keeping it active for GPU instancing
        rawMesh.receiveShadows = true;
        rawMesh.isPickable = false;
        rawMesh.isVisible = false;

        parts.push({
          sourceMesh: rawMesh,
          localPosition,
          localRotation,
          localScaling,
          wheelTag,
        });
      }

      const needsForwardFlip =
        frontWheelCount > 0 &&
        backWheelCount > 0 &&
        frontWheelZSum / frontWheelCount < backWheelZSum / backWheelCount;

      // Park template hierarchy underground so it never renders or interferes with scene bounds
      gltfRoot.position.set(0, -240, 0);
      gltfRoot.computeWorldMatrix(true);

      // Dispose duplicate Atlas materials & their redundant embedded textures to save mobile RAM
      for (const dupMat of duplicateMaterials) {
        const textures: BaseTexture[] = dupMat.getActiveTextures();
        dupMat.dispose(false, false);
        for (const tex of textures) {
          tex.dispose();
        }
      }

      const template: PropTemplate = {
        id,
        container,
        rootRotation,
        rootScaling,
        groundOffsetY,
        measuredBounds,
        boundsCenterLocal,
        needsForwardFlip,
        parts,
      };
      this.templates.set(id, template);
      return template;
    } catch (err) {
      console.warn(`[PropLibrary] Could not load ${url}:`, err);
      return null;
    }
  }

  private classifyWheelPart(mesh: Mesh, gltfRoot: Node): WheelPartTag {
    let curr: Node | null = mesh;
    while (curr && curr !== gltfRoot) {
      const n = curr.name;
      if (/frontwheel_l/i.test(n)) return 'frontL';
      if (/frontwheel_r/i.test(n)) return 'frontR';
      if (/backwheels?/i.test(n)) return 'back';
      curr = curr.parent;
    }
    return 'body';
  }

  /**
   * Unifies all 'Atlas' materials across every Quaternius glTF onto one darkened,
   * cool night-tinted frozen PBRMaterial (maxSimultaneousLights = 5).
   */
  private unifyAndCalibrateMaterial(
    mesh: Mesh,
    isDecal: boolean,
    duplicateBucket: Set<Material>,
  ): void {
    const mat = mesh.material;
    if (!mat) return;

    const isAtlas = /atlas/i.test(mat.name);
    if (isAtlas && mat instanceof PBRMaterial) {
      if (!this.sharedAtlasMaterial) {
        // Darken & cool-tint bright Quaternius colors (yellow/blue/red) to fit the moonlit horror night
        mat.albedoColor = new Color3(0.41, 0.46, 0.55);
        mat.roughness = Math.max(mat.roughness ?? 0.85, 0.84);
        mat.metallic = Math.min(mat.metallic ?? 0.08, 0.14);
        mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
        mat.freeze();
        this.sharedAtlasMaterial = mat;
      } else if (mat !== this.sharedAtlasMaterial) {
        mesh.material = this.sharedAtlasMaterial;
        duplicateBucket.add(mat);
      }
      return;
    }

    // Share non-Atlas materials (e.g., vehicle windows or streetlamp glass) by name across models
    const key = `${mat.name}_${isDecal ? 'decal' : 'solid'}`;
    const cached = this.sharedExtraMaterials.get(key);
    if (cached && cached !== mat) {
      mesh.material = cached;
      duplicateBucket.add(mat);
      return;
    }

    if (mat instanceof PBRMaterial) {
      const ec = mat.emissiveColor;
      const isEmissive = Boolean(ec) && ec.r * ec.r + ec.g * ec.g + ec.b * ec.b > 0.05;
      if (!isEmissive) {
        mat.albedoColor = mat.albedoColor.multiply(new Color3(0.42, 0.47, 0.56));
      }
      mat.roughness = Math.max(mat.roughness ?? 0.7, 0.55);
      mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
      mat.freeze();
    } else if (mat instanceof StandardMaterial) {
      mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
      mat.freeze();
    }

    this.sharedExtraMaterials.set(key, mat);
  }

  private placeInstance(placement: PropPlacement, index: number): PlacedPropRecord | null {
    const template = this.templates.get(placement.id);
    if (!template || template.parts.length === 0) return null;

    const def = WORLD_PROP_CATALOG[placement.id];
    const recordId = `${placement.id}_${index}`;

    const root = new TransformNode(recordId, this.scene);
    root.position.set(placement.x, placement.y, placement.z);
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(placement.yawRad, 0, 0);
    root.scaling.setAll(placement.scale);

    // Replicates glTF __root__ right-to-left handedness so InstancedMesh winding matches sourceMesh
    const gltfSpaceNode = new TransformNode(`${recordId}_gltfSpace`, this.scene);
    gltfSpaceNode.parent = root;
    gltfSpaceNode.position.set(0, template.groundOffsetY, 0);
    gltfSpaceNode.rotationQuaternion = template.rootRotation.clone();
    gltfSpaceNode.scaling.copyFrom(template.rootScaling);

    const instances: InstancedMesh[] = [];
    for (let i = 0; i < template.parts.length; i++) {
      const part = template.parts[i];
      const inst = part.sourceMesh.createInstance(`${recordId}_part_${i}`);
      inst.parent = gltfSpaceNode;
      inst.position.copyFrom(part.localPosition);
      inst.rotationQuaternion = part.localRotation.clone();
      inst.scaling.copyFrom(part.localScaling);
      inst.isPickable = false;
      inst.freezeWorldMatrix();
      instances.push(inst);
    }

    root.computeWorldMatrix(true);
    gltfSpaceNode.computeWorldMatrix(true);

    // Build static Havok box collider (one compound body per physical prop; decals have no collider)
    let body: PhysicsBody | null = null;
    let shapeContainer: PhysicsShapeContainer | null = null;
    let boxShape: PhysicsShapeBox | null = null;

    if (!def.isDecal) {
      const boxDims = def.colliderOverride ?? template.measuredBounds;
      const sx = boxDims.width * placement.scale;
      const sy = boxDims.height * placement.scale;
      const sz = boxDims.depth * placement.scale;

      const localCenter = def.colliderOverride
        ? new Vector3(0, sy * 0.5, 0)
        : new Vector3(
            template.boundsCenterLocal.x * placement.scale,
            sy * 0.5,
            template.boundsCenterLocal.z * placement.scale,
          );

      boxShape = new PhysicsShapeBox(
        Vector3.Zero(),
        Quaternion.Identity(),
        new Vector3(sx, sy, sz),
        this.scene,
      );
      boxShape.material = { friction: 0.75, restitution: 0.05 };

      shapeContainer = new PhysicsShapeContainer(this.scene);
      shapeContainer.addChild(boxShape, localCenter, Quaternion.Identity());

      body = new PhysicsBody(root, PhysicsMotionType.STATIC, false, this.scene);
      body.shape = shapeContainer;
    }

    const record: PlacedPropRecord = {
      id: recordId,
      propId: placement.id,
      x: placement.x,
      z: placement.z,
      root,
      instances,
      castsShadow: def.castsShadow,
      body,
      shapeContainer,
      boxShape,
    };
    this.placedProps.push(record);
    return record;
  }

  public dispose(): void {
    this.activeShadowPropIds.clear();
    for (const record of this.placedProps) {
      record.body?.dispose();
      record.shapeContainer?.dispose();
      record.boxShape?.dispose();
      record.root.dispose(false, true);
    }
    this.placedProps.length = 0;

    for (const tpl of this.templates.values()) {
      tpl.container.dispose();
    }
    this.templates.clear();
    this.sharedAtlasMaterial = null;
    this.sharedExtraMaterials.clear();
  }
}
