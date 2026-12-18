import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';

const WORLD_MAX_LIGHTS = 5;

// Subtle per-instance multipliers so zombies vary around the sickly gray-green & dark rag bases
const SKIN_TINTS: readonly Color4[] = [
  new Color4(1.08, 1.04, 1.08, 1.0), // Pale corpse gray-green
  new Color4(0.9, 1.08, 0.86, 1.0), // Sickly rot green
  new Color4(0.84, 0.82, 0.92, 1.0), // Bruised ashen gray
];

const CLOTHING_TINTS: readonly Color4[] = [
  new Color4(0.96, 0.96, 1.0, 1.0), // Dirty charcoal rags
  new Color4(1.22, 1.04, 0.82, 1.0), // Mud-stained brown rags
  new Color4(0.84, 0.94, 1.24, 1.0), // Faded dark slate rags
];

export interface ZombieRigInstance {
  root: TransformNode;
  pelvis: TransformNode;
  torso: TransformNode;
  head: TransformNode;
  leftArm: TransformNode;
  rightArm: TransformNode;
  leftLeg: TransformNode;
  rightLeg: TransformNode;
  instances: InstancedMesh[];
}

/**
 * Builds one shared set of zombie body-part template meshes with frozen PBR materials,
 * one shared procedural blood/grime texture, and instanced color buffers for visual variety.
 * Every spawned zombie uses lightweight GPU InstancedMeshes (~5 draw calls total for 10 zombies)
 * and zero extra scene lights.
 */
export class ZombieMeshLibrary {
  private readonly scene: Scene;
  private readonly templates: Mesh[] = [];
  private readonly materials: Array<PBRMaterial | StandardMaterial> = [];
  private readonly sharedHorrorTexture: DynamicTexture;

  private readonly torsoTemplate: Mesh;
  private readonly headTemplate: Mesh;
  private readonly eyeTemplate: Mesh;
  private readonly upperArmTemplate: Mesh;
  private readonly legTemplate: Mesh;

  // Single pooled crimson blood-mist impact burst (1 draw call only while visible)
  private readonly bloodBurstMesh: Mesh;
  private bloodBurstTimer = 0;

  constructor(scene: Scene) {
    this.scene = scene;
    this.sharedHorrorTexture = this.createSharedBloodAndGrimeTexture(scene);

    const skinMat = new PBRMaterial('zombieSkinPbrMat', scene);
    skinMat.albedoTexture = this.sharedHorrorTexture;
    skinMat.albedoColor = new Color3(0.22, 0.3, 0.22);
    skinMat.roughness = 0.95;
    skinMat.metallic = 0.02;
    skinMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;

    const ragsMat = new PBRMaterial('zombieRagsPbrMat', scene);
    ragsMat.albedoTexture = this.sharedHorrorTexture;
    ragsMat.albedoColor = new Color3(0.1, 0.09, 0.1);
    ragsMat.roughness = 0.95;
    ragsMat.metallic = 0.0;
    ragsMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;

    const pantsMat = new PBRMaterial('zombiePantsPbrMat', scene);
    pantsMat.albedoTexture = this.sharedHorrorTexture;
    pantsMat.albedoColor = new Color3(0.09, 0.09, 0.11);
    pantsMat.roughness = 0.95;
    pantsMat.metallic = 0.0;
    pantsMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;

    const eyeMat = new StandardMaterial('zombieEyeEmissiveMat', scene);
    eyeMat.disableLighting = true;
    eyeMat.emissiveColor = new Color3(1.85, 0.14, 0.09);

    const bloodMat = new StandardMaterial('zombieBloodBurstMat', scene);
    bloodMat.disableLighting = true;
    bloodMat.emissiveColor = new Color3(0.68, 0.08, 0.08);
    bloodMat.alpha = 0.88;
    bloodMat.disableDepthWrite = true;

    this.materials.push(skinMat, ragsMat, pantsMat, eyeMat, bloodMat);

    const prepTemplate = (
      mesh: Mesh,
      mat: PBRMaterial | StandardMaterial,
      useInstancedColor: boolean,
    ): Mesh => {
      mesh.material = mat;
      mesh.position.set(0, -100, 0);
      mesh.isVisible = false;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.alwaysSelectAsActiveMesh = true;
      if (useInstancedColor) {
        mesh.registerInstancedBuffer('color', 4);
        mesh.instancedBuffers.color = new Color4(1, 1, 1, 1);
      }
      this.templates.push(mesh);
      return mesh;
    };

    // UV regions inside the single shared 128x128 4-quadrant procedural texture
    const uvFaceBlood = new Vector4(0.01, 0.51, 0.49, 0.99);
    const uvSkinGrime = new Vector4(0.51, 0.51, 0.99, 0.99);
    const uvTorsoBlood = new Vector4(0.01, 0.01, 0.49, 0.49);
    const uvRagsDirty = new Vector4(0.51, 0.01, 0.99, 0.49);

    // Face index 0 in CreateBox is +Z (the zombie's front)
    this.torsoTemplate = prepTemplate(
      MeshBuilder.CreateBox(
        'zombieTplTorso',
        {
          width: 0.44,
          height: 0.56,
          depth: 0.24,
          wrap: true,
          faceUV: [uvTorsoBlood, uvRagsDirty, uvRagsDirty, uvRagsDirty, uvRagsDirty, uvRagsDirty],
        },
        scene,
      ),
      ragsMat,
      true,
    );
    this.headTemplate = prepTemplate(
      MeshBuilder.CreateBox(
        'zombieTplHead',
        {
          width: 0.24,
          height: 0.27,
          depth: 0.24,
          wrap: true,
          faceUV: [uvFaceBlood, uvSkinGrime, uvSkinGrime, uvSkinGrime, uvSkinGrime, uvSkinGrime],
        },
        scene,
      ),
      skinMat,
      true,
    );
    this.eyeTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplEye', { width: 0.056, height: 0.036, depth: 0.03 }, scene),
      eyeMat,
      false,
    );
    this.upperArmTemplate = prepTemplate(
      MeshBuilder.CreateBox(
        'zombieTplArm',
        {
          width: 0.11,
          height: 0.58,
          depth: 0.11,
          wrap: true,
          faceUV: [uvSkinGrime, uvSkinGrime, uvSkinGrime, uvSkinGrime, uvSkinGrime, uvSkinGrime],
        },
        scene,
      ),
      skinMat,
      true,
    );
    this.legTemplate = prepTemplate(
      MeshBuilder.CreateBox(
        'zombieTplLeg',
        {
          width: 0.15,
          height: 0.84,
          depth: 0.16,
          wrap: true,
          faceUV: [uvRagsDirty, uvRagsDirty, uvRagsDirty, uvRagsDirty, uvRagsDirty, uvRagsDirty],
        },
        scene,
      ),
      pantsMat,
      true,
    );

    // Freeze materials after instanced color buffers are registered on all template meshes
    for (const mat of this.materials) {
      mat.freeze();
    }

    this.bloodBurstMesh = MeshBuilder.CreatePolyhedron(
      'zombieBloodBurst',
      { type: 1, size: 0.16 },
      scene,
    );
    this.bloodBurstMesh.material = bloodMat;
    this.bloodBurstMesh.isPickable = false;
    this.bloodBurstMesh.isVisible = false;
  }

  public createRigInstance(
    id: string,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
  ): ZombieRigInstance {
    const root = new TransformNode(`${id}_root`, this.scene);
    root.scaling.set(scaleX, scaleY, scaleZ);

    const pelvis = new TransformNode(`${id}_pelvis`, this.scene);
    pelvis.parent = root;
    pelvis.position.y = 0.84;

    const torso = new TransformNode(`${id}_torso`, this.scene);
    torso.parent = pelvis;
    torso.position.y = 0.04;

    const skinTint = SKIN_TINTS[Math.floor(Math.random() * SKIN_TINTS.length)];
    const clothTint = CLOTHING_TINTS[Math.floor(Math.random() * CLOTHING_TINTS.length)];

    const instances: InstancedMesh[] = [];
    const spawnInst = (
      tpl: Mesh,
      name: string,
      parent: TransformNode,
      pos: Vector3,
      tint?: Color4,
    ): InstancedMesh => {
      const inst = tpl.createInstance(`${id}_${name}`);
      inst.parent = parent;
      inst.position.copyFrom(pos);
      inst.isPickable = false;
      if (tint) {
        inst.instancedBuffers.color = tint;
      }
      instances.push(inst);
      return inst;
    };

    spawnInst(this.torsoTemplate, 'torsoMesh', torso, new Vector3(0, 0.28, 0), clothTint);

    const head = new TransformNode(`${id}_head`, this.scene);
    head.parent = torso;
    head.position.set(0, 0.58, 0.04);
    spawnInst(this.headTemplate, 'headMesh', head, new Vector3(0, 0.13, 0), skinTint);
    spawnInst(this.eyeTemplate, 'eyeL', head, new Vector3(-0.056, 0.155, 0.122));
    spawnInst(this.eyeTemplate, 'eyeR', head, new Vector3(0.056, 0.155, 0.122));

    // Arms pivot at shoulders; geometry hangs along -Y so pitching -X reaches forward (+Z)
    const leftArm = new TransformNode(`${id}_leftArm`, this.scene);
    leftArm.parent = torso;
    leftArm.position.set(-0.28, 0.5, 0.02);
    spawnInst(this.upperArmTemplate, 'leftArmMesh', leftArm, new Vector3(0, -0.27, 0), skinTint);

    const rightArm = new TransformNode(`${id}_rightArm`, this.scene);
    rightArm.parent = torso;
    rightArm.position.set(0.28, 0.5, 0.02);
    spawnInst(this.upperArmTemplate, 'rightArmMesh', rightArm, new Vector3(0, -0.27, 0), skinTint);

    const leftLeg = new TransformNode(`${id}_leftLeg`, this.scene);
    leftLeg.parent = pelvis;
    leftLeg.position.set(-0.11, 0, 0);
    spawnInst(this.legTemplate, 'leftLegMesh', leftLeg, new Vector3(0, -0.42, 0), clothTint);

    const rightLeg = new TransformNode(`${id}_rightLeg`, this.scene);
    rightLeg.parent = pelvis;
    rightLeg.position.set(0.11, 0, 0);
    spawnInst(this.legTemplate, 'rightLegMesh', rightLeg, new Vector3(0, -0.42, 0), clothTint);

    return {
      root,
      pelvis,
      torso,
      head,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      instances,
    };
  }

  public triggerBloodBurst(hitPoint: Vector3, isHeadshot: boolean): void {
    this.bloodBurstMesh.position.copyFrom(hitPoint);
    this.bloodBurstMesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI,
    );
    this.bloodBurstMesh.scaling.setAll(isHeadshot ? 1.55 : 1.0);
    this.bloodBurstMesh.isVisible = true;
    this.bloodBurstTimer = isHeadshot ? 0.16 : 0.11;
  }

  public updateFx(dt: number): void {
    if (this.bloodBurstTimer <= 0) return;
    this.bloodBurstTimer -= dt;
    if (this.bloodBurstTimer <= 0) {
      this.bloodBurstMesh.isVisible = false;
    } else {
      const s = 0.7 + (this.bloodBurstTimer / 0.16) * 0.9;
      this.bloodBurstMesh.scaling.setAll(s);
    }
  }

  /**
   * Builds a single shared 128x128 4-quadrant procedural texture for all zombies:
   * - Top-Left: gaunt face with dark eye sockets & blood-smeared mouth
   * - Top-Right: mottled rotting skin for sides/arms
   * - Bottom-Left: tattered torso front with dark blood-stain patches
   * - Bottom-Right: dirty dark rags for torso back/sides and legs
   */
  private createSharedBloodAndGrimeTexture(scene: Scene): DynamicTexture {
    const tex = new DynamicTexture('zombieHorrorAtlasTex', { width: 128, height: 128 }, scene, true);
    const ctx = tex.getContext();

    // Helper using save/translate/scale/arc so it matches Babylon's ICanvasRenderingContext
    const fillEllipse = (cx: number, cy: number, rx: number, ry: number): void => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Neutral bright bases let each material's albedoColor + instanced color tint accurately
    ctx.fillStyle = '#e6e8e4';
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = '#c8c6ca';
    ctx.fillRect(0, 64, 128, 128);

    // Subtle deterministic rot/grime mottling across all 4 quadrants
    let seed = 31337;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 180; i++) {
      const x = rand() * 128;
      const y = rand() * 128;
      const r = 1.5 + rand() * 4.5;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(55, 58, 52, 0.2)' : 'rgba(28, 30, 26, 0.24)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 1. Top-Left (0..64, 0..64): Zombie Face — sunken dark eye sockets + bloody mouth & chin drips
    ctx.fillStyle = 'rgba(28, 26, 28, 0.72)';
    fillEllipse(19, 25, 9, 6);
    fillEllipse(45, 25, 9, 6);

    // Blood smear halo around mouth & jaw (bright red multiplies with sickly albedo into dried blood)
    ctx.fillStyle = 'rgba(255, 18, 16, 0.92)';
    fillEllipse(32, 47, 16, 9);

    // Jagged dark blood drips down the chin
    const chinDrips: Array<[number, number, number, number]> = [
      [21, 51, 4, 10],
      [28, 52, 5, 11],
      [36, 51, 4, 12],
      [42, 50, 3, 8],
    ];
    ctx.fillStyle = 'rgba(215, 14, 12, 0.9)';
    for (const [dx, dy, dw, dh] of chinDrips) {
      ctx.fillRect(dx, dy, dw, dh);
    }

    // Dark gaping mouth cavity & ragged teeth hints
    ctx.fillStyle = '#240505';
    ctx.fillRect(20, 43, 24, 7);
    ctx.fillStyle = '#b8a892';
    ctx.fillRect(23, 43, 3, 2);
    ctx.fillRect(29, 43, 3, 3);
    ctx.fillRect(36, 43, 3, 2);
    ctx.fillRect(32, 48, 3, 2);

    // 2. Bottom-Left (0..64, 64..128): Torso Front — torn rag streaks + dark blood-stain patches
    ctx.fillStyle = 'rgba(34, 32, 36, 0.42)';
    ctx.fillRect(8, 72, 4, 48);
    ctx.fillRect(46, 68, 5, 52);
    ctx.fillRect(16, 102, 30, 5);

    // Primary chest/collar blood soak patch
    ctx.fillStyle = 'rgba(255, 20, 18, 0.92)';
    fillEllipse(30, 84, 15, 13);
    fillEllipse(22, 97, 10, 9);
    fillEllipse(42, 94, 8, 11);

    // Darker coagulated blood core & secondary gut splatter
    ctx.fillStyle = 'rgba(135, 10, 10, 0.85)';
    fillEllipse(31, 86, 8, 7);
    fillEllipse(24, 112, 7, 5);
    fillEllipse(45, 108, 5, 6);

    // 3. Bottom-Right (64..128, 64..128): Dirty rags back/sides/legs with minor torn fabric & specks
    ctx.fillStyle = 'rgba(38, 35, 38, 0.35)';
    for (let i = 0; i < 10; i++) {
      const rx = 68 + rand() * 52;
      const ry = 68 + rand() * 52;
      ctx.fillRect(rx, ry, 2 + rand() * 4, 8 + rand() * 14);
    }
    ctx.fillStyle = 'rgba(185, 18, 16, 0.55)';
    ctx.beginPath();
    ctx.arc(82, 106, 5, 0, Math.PI * 2);
    ctx.arc(110, 92, 4, 0, Math.PI * 2);
    ctx.fill();

    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    tex.update(true);
    return tex;
  }

  public dispose(): void {
    this.bloodBurstMesh.dispose();
    for (const tpl of this.templates) {
      tpl.dispose();
    }
    this.templates.length = 0;
    for (const mat of this.materials) {
      mat.dispose(false, false);
    }
    this.materials.length = 0;
    this.sharedHorrorTexture.dispose();
  }
}
