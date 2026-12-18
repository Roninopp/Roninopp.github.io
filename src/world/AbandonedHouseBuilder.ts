import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeBox, PhysicsShapeContainer } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { HOUSE_CONFIG } from '../config/gameConstants';
import type { InteractPromptPayload } from '../types/events';
import {
  computeDoorWorldTransform,
  isPointInsideHorizontalBounds,
  stepDoorAngle,
  type HorizontalBounds,
} from './zoneLightingMath';

const WORLD_MAX_LIGHTS = 5;

interface SwingingDoor {
  id: string;
  labelClosed: string;
  labelOpen: string;
  hingeX: number;
  hingeZ: number;
  centerY: number;
  halfWidth: number;
  baseYawRad: number;
  openSwingRad: number;
  currentSwingRad: number;
  isOpen: boolean;
  mesh: Mesh;
  body: PhysicsBody;
  shape: PhysicsShapeBox;
}

export interface HouseBuildResult {
  shadowCasters: AbstractMesh[];
  flashlightShadowCasters: AbstractMesh[];
  interiorBounds: HorizontalBounds;
  roofBounds: HorizontalBounds;
}

export class AbandonedHouseBuilder {
  private readonly scene: Scene;
  private readonly mergedMeshes: Mesh[] = [];
  private readonly doors: SwingingDoor[] = [];
  private readonly staticShapes: PhysicsShapeBox[] = [];
  private colliderNode: TransformNode | null = null;
  private colliderContainer: PhysicsShapeContainer | null = null;
  private colliderBody: PhysicsBody | null = null;

  public readonly interiorBounds: HorizontalBounds = {
    minX: HOUSE_CONFIG.INTERIOR_MIN_X,
    maxX: HOUSE_CONFIG.INTERIOR_MAX_X,
    minZ: HOUSE_CONFIG.INTERIOR_MIN_Z,
    maxZ: HOUSE_CONFIG.INTERIOR_MAX_Z,
  };

  public readonly roofBounds: HorizontalBounds = {
    minX: HOUSE_CONFIG.ROOF_MIN_X,
    maxX: HOUSE_CONFIG.ROOF_MAX_X,
    minZ: HOUSE_CONFIG.ROOF_MIN_Z,
    maxZ: HOUSE_CONFIG.ROOF_MAX_Z,
  };

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public build(): HouseBuildResult {
    const extWallMat = this.createExteriorWallMaterial();
    const intWallMat = this.createInteriorWallMaterial();
    const woodMat = this.createWeatheredWoodMaterial();
    const roofMat = this.createRoofMaterial();
    const metalPropMat = this.createRustedPropMaterial();

    const buckets = {
      extWall: [] as Mesh[],
      intWall: [] as Mesh[],
      wood: [] as Mesh[],
      roof: [] as Mesh[],
      prop: [] as Mesh[],
    };

    const colliderContainer = new PhysicsShapeContainer(this.scene);
    this.colliderContainer = colliderContainer;
    const identityQuat = Quaternion.Identity();

    const addBox = (
      name: string,
      bucket: keyof typeof buckets,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      hasCollider = true,
      rotY = 0,
      rotX = 0,
      rotZ = 0,
    ): void => {
      const box = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
      box.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        box.rotation.set(rotX, rotY, rotZ);
      }
      box.computeWorldMatrix(true);
      buckets[bucket].push(box);

      if (hasCollider) {
        const shape = new PhysicsShapeBox(Vector3.Zero(), identityQuat, new Vector3(w, h, d), this.scene);
        shape.material = { friction: 0.8, restitution: 0.05 };
        this.staticShapes.push(shape);
        const quat =
          rotX !== 0 || rotY !== 0 || rotZ !== 0
            ? Quaternion.RotationYawPitchRoll(rotY, rotX, rotZ)
            : identityQuat;
        colliderContainer.addChild(shape, new Vector3(x, y, z), quat);
      }
    };

    const floorTopY = 0.16;
    const wallH = 3.4;
    const wallMidY = floorTopY + wallH * 0.5;
    const doorH = 2.4;
    const doorHeaderH = wallH - doorH;
    const doorHeaderY = floorTopY + doorH + doorHeaderH * 0.5;
    const t = 0.26; // Exterior wall thickness
    const pt = 0.2; // Interior partition thickness

    // 1. Foundation floor slab (x: 8..18, z: 8..20) + front porch + smooth entry ramp
    addBox('houseFloorSlab', 'wood', 13.0, floorTopY * 0.5, 14.0, 10.2, floorTopY, 12.2, true);
    addBox('porchDeck', 'wood', 7.0, floorTopY * 0.5, 13.5, 2.0, floorTopY, 5.4, true);

    // Gentle sloped threshold ramp on West porch edge so Havok character steps up effortlessly
    addBox('porchRamp', 'wood', 5.65, 0.06, 13.5, 0.85, 0.12, 2.6, true, 0, 0, 0.16);

    // Porch posts & sloped porch awning
    addBox('porchPostS', 'wood', 6.15, floorTopY + 1.45, 11.0, 0.18, 2.9, 0.18, true);
    addBox('porchPostN', 'wood', 6.15, floorTopY + 1.45, 16.0, 0.18, 2.9, 0.18, true);
    addBox('porchRailS', 'wood', 6.15, floorTopY + 0.85, 11.75, 0.12, 0.12, 1.5, true);
    addBox('porchRailN', 'wood', 6.15, floorTopY + 0.85, 15.25, 0.12, 0.12, 1.5, true);
    addBox('porchAwning', 'roof', 6.9, 3.18, 13.5, 2.4, 0.16, 5.8, false, 0, 0, 0.14);

    // Helper for a wall segment containing a boarded horror window
    const addWindowedWallZ = (
      prefix: string,
      wallX: number,
      zStart: number,
      zEnd: number,
      winZStart: number,
      winZEnd: number,
    ): void => {
      const preLen = winZStart - zStart;
      if (preLen > 0.05) {
        addBox(`${prefix}_a`, 'extWall', wallX, wallMidY, zStart + preLen * 0.5, t, wallH, preLen);
      }
      const postLen = zEnd - winZEnd;
      if (postLen > 0.05) {
        addBox(`${prefix}_b`, 'extWall', wallX, wallMidY, winZEnd + postLen * 0.5, t, wallH, postLen);
      }
      const winLen = winZEnd - winZStart;
      const winMidZ = (winZStart + winZEnd) * 0.5;
      const sillH = 1.05;
      const winH = 1.15;
      const headH = wallH - sillH - winH;
      addBox(`${prefix}_sill`, 'extWall', wallX, floorTopY + sillH * 0.5, winMidZ, t, sillH, winLen);
      addBox(
        `${prefix}_head`,
        'extWall',
        wallX,
        floorTopY + sillH + winH + headH * 0.5,
        winMidZ,
        t,
        headH,
        winLen,
      );
      // Angled wooden planks nailed across window (blocks passage while letting moonlight slits in)
      addBox(
        `${prefix}_plank1`,
        'wood',
        wallX,
        floorTopY + sillH + 0.35,
        winMidZ,
        0.08,
        0.16,
        winLen + 0.25,
        true,
        0,
        0.08,
        0,
      );
      addBox(
        `${prefix}_plank2`,
        'wood',
        wallX,
        floorTopY + sillH + 0.82,
        winMidZ,
        0.08,
        0.16,
        winLen + 0.25,
        false,
        0,
        -0.06,
        0,
      );
    };

    const addWindowedWallX = (
      prefix: string,
      wallZ: number,
      xStart: number,
      xEnd: number,
      winXStart: number,
      winXEnd: number,
    ): void => {
      const preLen = winXStart - xStart;
      if (preLen > 0.05) {
        addBox(`${prefix}_a`, 'extWall', xStart + preLen * 0.5, wallMidY, wallZ, preLen, wallH, t);
      }
      const postLen = xEnd - winXEnd;
      if (postLen > 0.05) {
        addBox(`${prefix}_b`, 'extWall', winXEnd + postLen * 0.5, wallMidY, wallZ, postLen, wallH, t);
      }
      const winLen = winXEnd - winXStart;
      const winMidX = (winXStart + winXEnd) * 0.5;
      const sillH = 1.05;
      const winH = 1.15;
      const headH = wallH - sillH - winH;
      addBox(`${prefix}_sill`, 'extWall', winMidX, floorTopY + sillH * 0.5, wallZ, winLen, sillH, t);
      addBox(
        `${prefix}_head`,
        'extWall',
        winMidX,
        floorTopY + sillH + winH + headH * 0.5,
        wallZ,
        winLen,
        headH,
        t,
      );
      addBox(
        `${prefix}_plank1`,
        'wood',
        winMidX,
        floorTopY + sillH + 0.36,
        wallZ,
        winLen + 0.25,
        0.16,
        0.08,
        true,
        0,
        0,
        0.07,
      );
      addBox(
        `${prefix}_plank2`,
        'wood',
        winMidX,
        floorTopY + sillH + 0.82,
        wallZ,
        winLen + 0.25,
        0.16,
        0.08,
        false,
        0,
        0,
        -0.06,
      );
    };

    // 2. Exterior Perimeter Walls (West front doorway at z = [12.8, 14.2])
    addWindowedWallZ('wallWestS', 8.0, 8.0, 12.8, 9.5, 11.1);
    addBox('wallWestDoorHead', 'extWall', 8.0, doorHeaderY, 13.5, t, doorHeaderH, 1.4);
    addWindowedWallZ('wallWestN', 8.0, 14.2, 20.0, 16.4, 18.0);

    addWindowedWallX('wallSouth', 8.0, 8.0, 18.0, 11.2, 12.8);
    addWindowedWallX('wallNorth', 20.0, 8.0, 18.0, 11.2, 12.8);
    addWindowedWallZ('wallEast', 18.0, 8.0, 20.0, 13.2, 14.8);

    // 3. Interior Corridor & Multi-Room Partitions
    // Corridor South wall (z = 12.2) with open archway into Living Room (x = [10.0, 11.6])
    addBox('partCorrS_W', 'intWall', 9.06, wallMidY, 12.2, 1.88, wallH, pt);
    addBox('partCorrS_Head', 'intWall', 10.8, doorHeaderY, 12.2, 1.6, doorHeaderH, pt);
    addBox('partCorrS_E', 'intWall', 12.9, wallMidY, 12.2, 2.6, wallH, pt);

    // Corridor North wall (z = 15.0) with doorway into Kitchen Alcove (x = [10.2, 11.6])
    addBox('partCorrN_W', 'intWall', 9.16, wallMidY, 15.0, 2.08, wallH, pt);
    addBox('partCorrN_Head', 'intWall', 10.9, doorHeaderY, 15.0, 1.4, doorHeaderH, pt);
    addBox('partCorrN_E', 'intWall', 12.9, wallMidY, 15.0, 2.6, wallH, pt);

    // East Wing Partition (x = 14.2) with Back Study Doorway (z = [12.9, 14.3])
    addBox('partEast_S', 'intWall', 14.2, wallMidY, 10.52, pt, wallH, 4.76);
    addBox('partEast_Head', 'intWall', 14.2, doorHeaderY, 13.6, pt, doorHeaderH, 1.4);
    addBox('partEast_N', 'intWall', 14.2, wallMidY, 17.08, pt, wallH, 5.56);

    // 4. Ceiling & Pitched Roof (blocks moonlight & rain from entering dark corridors)
    addBox('houseCeiling', 'roof', 13.0, floorTopY + wallH + 0.12, 14.0, 10.6, 0.24, 12.6, true);
    addBox('roofSlopeW', 'roof', 10.4, floorTopY + wallH + 1.05, 14.0, 6.2, 0.22, 13.0, false, 0, 0, 0.34);
    addBox('roofSlopeE', 'roof', 15.6, floorTopY + wallH + 1.05, 14.0, 6.2, 0.22, 13.0, false, 0, 0, -0.34);

    // 5. Interior Abandoned Props & Furniture (keeps clear walking paths + sets up Phase 4 study desk)
    // Living Room (South Wing): weathered table, broken cabinet, overturned crate
    addBox('livingTableTop', 'wood', 11.2, floorTopY + 0.78, 9.4, 1.7, 0.1, 0.9, true);
    addBox('livingTableBase', 'wood', 11.2, floorTopY + 0.37, 9.4, 1.4, 0.72, 0.65, false);
    addBox('livingCabinet', 'prop', 13.55, floorTopY + 0.9, 9.0, 0.65, 1.8, 1.4, true);
    addBox('livingDebrisBox', 'wood', 9.0, floorTopY + 0.35, 11.3, 0.75, 0.7, 0.75, true, 0.32);

    // Kitchen Alcove (North Wing): counter along North wall, rusted fridge/cabinet
    addBox('kitchenCounter', 'prop', 11.8, floorTopY + 0.48, 19.35, 3.2, 0.96, 0.78, true);
    addBox('kitchenFridge', 'prop', 8.85, floorTopY + 1.0, 19.25, 0.9, 2.0, 0.85, true);

    // Back Study Room (East Wing — future Phase 4 Pistol Desk location)
    addBox('studyDeskTop', 'wood', 16.95, floorTopY + 0.8, 13.6, 0.95, 0.1, 2.1, true);
    addBox('studyDeskPedL', 'wood', 16.95, floorTopY + 0.38, 12.85, 0.8, 0.76, 0.48, false);
    addBox('studyDeskPedR', 'wood', 16.95, floorTopY + 0.38, 14.35, 0.8, 0.76, 0.48, false);
    addBox('studyShelfS', 'prop', 16.4, floorTopY + 1.05, 8.65, 2.2, 2.1, 0.55, true);
    addBox('studyShelfN', 'prop', 16.4, floorTopY + 1.05, 19.35, 2.2, 2.1, 0.55, true);

    // Merge static buckets into ~5 draw calls total
    const shadowCasters: AbstractMesh[] = [];
    const flashlightShadowCasters: AbstractMesh[] = [];

    const mergeBucket = (
      name: string,
      meshes: Mesh[],
      material: PBRMaterial,
      castMoonShadow: boolean,
      castFlashlightShadow: boolean,
    ): void => {
      if (meshes.length === 0) return;
      const merged = Mesh.MergeMeshes(meshes, true, true, undefined, false, false);
      if (!merged) return;
      merged.name = name;
      merged.material = material;
      merged.receiveShadows = true;
      merged.freezeWorldMatrix();
      this.mergedMeshes.push(merged);
      if (castMoonShadow) shadowCasters.push(merged);
      if (castFlashlightShadow) flashlightShadowCasters.push(merged);
    };

    mergeBucket('houseExteriorWalls', buckets.extWall, extWallMat, true, true);
    mergeBucket('houseInteriorWalls', buckets.intWall, intWallMat, false, true);
    mergeBucket('houseWoodStructure', buckets.wood, woodMat, true, true);
    mergeBucket('houseRoofStructure', buckets.roof, roofMat, true, false);
    mergeBucket('houseInteriorProps', buckets.prop, metalPropMat, false, true);

    // Attach 1 single static Havok compound body for the entire house
    const colliderNode = new TransformNode('abandonedHouseColliderRoot', this.scene);
    const body = new PhysicsBody(colliderNode, PhysicsMotionType.STATIC, false, this.scene);
    body.shape = colliderContainer;
    this.colliderNode = colliderNode;
    this.colliderBody = body;

    // 6. Create 2 Interactive Swinging Doors (Front Porch Door + Back Study Door)
    const doorMat = this.createDoorMaterial();
    const frontDoor = this.createSwingingDoor({
      id: 'house_front_door',
      labelClosed: 'OPEN FRONT DOOR',
      labelOpen: 'CLOSE FRONT DOOR',
      hingeX: 8.0,
      hingeZ: 12.82,
      centerY: floorTopY + 1.18,
      width: 1.36,
      height: 2.34,
      thickness: 0.08,
      baseYawRad: -Math.PI / 2,
      openSwingRad: 1.62,
      material: doorMat,
    });
    const studyDoor = this.createSwingingDoor({
      id: 'house_study_door',
      labelClosed: 'OPEN STUDY DOOR',
      labelOpen: 'CLOSE STUDY DOOR',
      hingeX: 14.2,
      hingeZ: 12.92,
      centerY: floorTopY + 1.18,
      width: 1.36,
      height: 2.34,
      thickness: 0.08,
      baseYawRad: -Math.PI / 2,
      openSwingRad: 1.58,
      material: doorMat,
    });

    shadowCasters.push(frontDoor.mesh);
    flashlightShadowCasters.push(frontDoor.mesh, studyDoor.mesh);

    return {
      shadowCasters,
      flashlightShadowCasters,
      interiorBounds: this.interiorBounds,
      roofBounds: this.roofBounds,
    };
  }

  public isPointInsideHouse(x: number, z: number): boolean {
    return isPointInsideHorizontalBounds(x, z, this.interiorBounds, 0);
  }

  public update(dt: number): void {
    for (const door of this.doors) {
      const targetAngle = door.isOpen ? door.openSwingRad : 0;
      if (Math.abs(door.currentSwingRad - targetAngle) <= 0.0005) continue;

      door.currentSwingRad = stepDoorAngle(door.currentSwingRad, targetAngle, dt, 3.4);
      this.applyDoorTransform(door);
    }
  }

  public getNearestInteractPrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
    let closest: SwingingDoor | null = null;
    let bestDistSq = HOUSE_CONFIG.DOOR_INTERACT_RANGE * HOUSE_CONFIG.DOOR_INTERACT_RANGE;

    for (const door of this.doors) {
      const dx = door.mesh.position.x - playerFeetPos.x;
      const dz = door.mesh.position.z - playerFeetPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        closest = door;
      }
    }

    if (!closest) return null;
    return {
      id: closest.id,
      label: closest.isOpen ? closest.labelOpen : closest.labelClosed,
    };
  }

  public isFrontDoorOpen(): boolean {
    const front = this.doors.find((d) => d.id === 'house_front_door');
    return front?.isOpen ?? false;
  }

  public triggerInteract(id: string): boolean {
    const door = this.doors.find((d) => d.id === id);
    if (!door) return false;
    door.isOpen = !door.isOpen;
    return true;
  }

  private createSwingingDoor(cfg: {
    id: string;
    labelClosed: string;
    labelOpen: string;
    hingeX: number;
    hingeZ: number;
    centerY: number;
    width: number;
    height: number;
    thickness: number;
    baseYawRad: number;
    openSwingRad: number;
    material: PBRMaterial;
  }): SwingingDoor {
    const mesh = MeshBuilder.CreateBox(
      cfg.id,
      { width: cfg.width, height: cfg.height, depth: cfg.thickness },
      this.scene,
    );
    mesh.material = cfg.material;
    mesh.receiveShadows = true;
    mesh.rotationQuaternion = Quaternion.Identity();

    const shape = new PhysicsShapeBox(
      Vector3.Zero(),
      Quaternion.Identity(),
      new Vector3(cfg.width, cfg.height, cfg.thickness),
      this.scene,
    );
    shape.material = { friction: 0.6, restitution: 0.05 };

    const door: SwingingDoor = {
      id: cfg.id,
      labelClosed: cfg.labelClosed,
      labelOpen: cfg.labelOpen,
      hingeX: cfg.hingeX,
      hingeZ: cfg.hingeZ,
      centerY: cfg.centerY,
      halfWidth: cfg.width * 0.5,
      baseYawRad: cfg.baseYawRad,
      openSwingRad: cfg.openSwingRad,
      currentSwingRad: 0,
      isOpen: false,
      mesh,
      body: new PhysicsBody(mesh, PhysicsMotionType.ANIMATED, false, this.scene),
      shape,
    };

    door.body.shape = shape;
    door.body.disablePreStep = false;
    this.applyDoorTransform(door);
    this.doors.push(door);
    return door;
  }

  private applyDoorTransform(door: SwingingDoor): void {
    const t = computeDoorWorldTransform(
      door.hingeX,
      door.hingeZ,
      door.baseYawRad,
      door.currentSwingRad,
      door.halfWidth,
    );
    door.mesh.position.set(t.centerX, door.centerY, t.centerZ);
    if (!door.mesh.rotationQuaternion) {
      door.mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(t.yawRad, 0, 0);
    } else {
      Quaternion.RotationYawPitchRollToRef(t.yawRad, 0, 0, door.mesh.rotationQuaternion);
    }
  }

  private createExteriorWallMaterial(): PBRMaterial {
    const tex = new DynamicTexture('houseExtWallTex', { width: 256, height: 256 }, this.scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = '#47433e';
    ctx.fillRect(0, 0, 256, 256);

    // Weathered clapboard / concrete siding seams + damp grime streaks
    for (let y = 0; y < 256; y += 24) {
      ctx.fillStyle = 'rgba(20, 18, 16, 0.38)';
      ctx.fillRect(0, y, 256, 3);
      ctx.fillStyle = 'rgba(120, 114, 106, 0.14)';
      ctx.fillRect(0, y + 3, 256, 2);
    }

    let seed = 8123;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 320; i++) {
      ctx.fillStyle = rand() > 0.45 ? 'rgba(28, 34, 24, 0.25)' : 'rgba(92, 85, 76, 0.18)';
      ctx.fillRect(rand() * 256, rand() * 256, 3 + rand() * 14, 4 + rand() * 18);
    }

    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 2;
    tex.vScale = 2;
    tex.update(true);

    const mat = new PBRMaterial('houseExtWallMat', this.scene);
    mat.albedoTexture = tex;
    mat.roughness = 0.92;
    mat.metallic = 0.02;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    mat.freeze();
    return mat;
  }

  private createInteriorWallMaterial(): PBRMaterial {
    const tex = new DynamicTexture('houseIntWallTex', { width: 256, height: 256 }, this.scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = '#3c3a35';
    ctx.fillRect(0, 0, 256, 256);

    // Peeling plaster & water-stained vertical wallpaper bands
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = 'rgba(24, 22, 20, 0.22)';
      ctx.fillRect(x, 0, 4, 256);
    }
    ctx.fillStyle = 'rgba(20, 18, 15, 0.45)';
    ctx.fillRect(0, 210, 256, 46); // Damp floorboard stain

    let seed = 3391;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 240; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(24, 24, 22, 0.25)' : 'rgba(96, 90, 78, 0.15)';
      ctx.fillRect(rand() * 256, rand() * 256, 4 + rand() * 16, 4 + rand() * 20);
    }

    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 2;
    tex.vScale = 2;
    tex.update(true);

    const mat = new PBRMaterial('houseIntWallMat', this.scene);
    mat.albedoTexture = tex;
    mat.roughness = 0.9;
    mat.metallic = 0.0;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    mat.freeze();
    return mat;
  }

  private createWeatheredWoodMaterial(): PBRMaterial {
    const tex = new DynamicTexture('houseWoodTex', { width: 256, height: 256 }, this.scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = '#4a3728';
    ctx.fillRect(0, 0, 256, 256);

    for (let y = 0; y < 256; y += 32) {
      ctx.fillStyle = 'rgba(20, 14, 10, 0.55)';
      ctx.fillRect(0, y, 256, 3);
      ctx.fillStyle = 'rgba(110, 82, 58, 0.22)';
      ctx.fillRect(0, y + 4, 256, 4);
    }
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 3;
    tex.vScale = 3;
    tex.update(true);

    const mat = new PBRMaterial('houseWoodMat', this.scene);
    mat.albedoTexture = tex;
    mat.roughness = 0.86;
    mat.metallic = 0.03;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    mat.freeze();
    return mat;
  }

  private createRoofMaterial(): PBRMaterial {
    const mat = new PBRMaterial('houseRoofMat', this.scene);
    mat.albedoColor = new Color3(0.18, 0.17, 0.19);
    mat.roughness = 0.92;
    mat.metallic = 0.08;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    mat.freeze();
    return mat;
  }

  private createRustedPropMaterial(): PBRMaterial {
    const mat = new PBRMaterial('housePropMetalMat', this.scene);
    mat.albedoColor = new Color3(0.32, 0.26, 0.23);
    mat.roughness = 0.78;
    mat.metallic = 0.32;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    mat.freeze();
    return mat;
  }

  private createDoorMaterial(): PBRMaterial {
    const mat = new PBRMaterial('houseDoorMat', this.scene);
    mat.albedoColor = new Color3(0.38, 0.25, 0.17);
    mat.roughness = 0.82;
    mat.metallic = 0.08;
    mat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    return mat;
  }

  public dispose(): void {
    for (const door of this.doors) {
      door.body.dispose();
      door.shape.dispose();
      door.mesh.dispose();
    }
    this.doors.length = 0;

    this.colliderBody?.dispose();
    this.colliderContainer?.dispose();
    for (const s of this.staticShapes) {
      s.dispose();
    }
    this.staticShapes.length = 0;
    this.colliderNode?.dispose();

    for (const mesh of this.mergedMeshes) {
      mesh.dispose();
    }
    this.mergedMeshes.length = 0;
  }
}
