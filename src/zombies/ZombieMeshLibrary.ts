import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';

const WORLD_MAX_LIGHTS = 5;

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
 * Builds one shared set of zombie body-part template meshes with frozen PBR materials.
 * Every spawned zombie uses lightweight GPU InstancedMeshes (~6 draw calls total for 10 zombies)
 * and zero extra scene lights.
 */
export class ZombieMeshLibrary {
  private readonly scene: Scene;
  private readonly templates: Mesh[] = [];
  private readonly materials: Array<PBRMaterial | StandardMaterial> = [];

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

    const skinMat = new PBRMaterial('zombieSkinPbrMat', scene);
    skinMat.albedoColor = new Color3(0.36, 0.43, 0.34);
    skinMat.roughness = 0.86;
    skinMat.metallic = 0.02;
    skinMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    skinMat.freeze();

    const ragsMat = new PBRMaterial('zombieRagsPbrMat', scene);
    ragsMat.albedoColor = new Color3(0.22, 0.19, 0.21);
    ragsMat.roughness = 0.94;
    ragsMat.metallic = 0.0;
    ragsMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    ragsMat.freeze();

    const pantsMat = new PBRMaterial('zombiePantsPbrMat', scene);
    pantsMat.albedoColor = new Color3(0.16, 0.17, 0.2);
    pantsMat.roughness = 0.92;
    pantsMat.metallic = 0.0;
    pantsMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;
    pantsMat.freeze();

    const eyeMat = new StandardMaterial('zombieEyeEmissiveMat', scene);
    eyeMat.disableLighting = true;
    eyeMat.emissiveColor = new Color3(0.95, 0.32, 0.18);
    eyeMat.freeze();

    const bloodMat = new StandardMaterial('zombieBloodBurstMat', scene);
    bloodMat.disableLighting = true;
    bloodMat.emissiveColor = new Color3(0.68, 0.08, 0.08);
    bloodMat.alpha = 0.88;
    bloodMat.disableDepthWrite = true;
    bloodMat.freeze();

    this.materials.push(skinMat, ragsMat, pantsMat, eyeMat, bloodMat);

    const prepTemplate = (mesh: Mesh, mat: PBRMaterial | StandardMaterial): Mesh => {
      mesh.material = mat;
      mesh.position.set(0, -100, 0);
      mesh.isVisible = false;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.alwaysSelectAsActiveMesh = true;
      this.templates.push(mesh);
      return mesh;
    };

    this.torsoTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplTorso', { width: 0.44, height: 0.56, depth: 0.24 }, scene),
      ragsMat,
    );
    this.headTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplHead', { width: 0.24, height: 0.27, depth: 0.24 }, scene),
      skinMat,
    );
    this.eyeTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplEye', { width: 0.045, height: 0.028, depth: 0.025 }, scene),
      eyeMat,
    );
    this.upperArmTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplArm', { width: 0.11, height: 0.58, depth: 0.11 }, scene),
      skinMat,
    );
    this.legTemplate = prepTemplate(
      MeshBuilder.CreateBox('zombieTplLeg', { width: 0.15, height: 0.84, depth: 0.16 }, scene),
      pantsMat,
    );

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

    const instances: InstancedMesh[] = [];
    const spawnInst = (tpl: Mesh, name: string, parent: TransformNode, pos: Vector3): InstancedMesh => {
      const inst = tpl.createInstance(`${id}_${name}`);
      inst.parent = parent;
      inst.position.copyFrom(pos);
      inst.isPickable = false;
      instances.push(inst);
      return inst;
    };

    spawnInst(this.torsoTemplate, 'torsoMesh', torso, new Vector3(0, 0.28, 0));

    const head = new TransformNode(`${id}_head`, this.scene);
    head.parent = torso;
    head.position.set(0, 0.58, 0.04);
    spawnInst(this.headTemplate, 'headMesh', head, new Vector3(0, 0.13, 0));
    spawnInst(this.eyeTemplate, 'eyeL', head, new Vector3(-0.055, 0.15, 0.12));
    spawnInst(this.eyeTemplate, 'eyeR', head, new Vector3(0.055, 0.15, 0.12));

    // Arms pivot at shoulders; geometry hangs along -Y so pitching -X reaches forward (+Z)
    const leftArm = new TransformNode(`${id}_leftArm`, this.scene);
    leftArm.parent = torso;
    leftArm.position.set(-0.28, 0.5, 0.02);
    spawnInst(this.upperArmTemplate, 'leftArmMesh', leftArm, new Vector3(0, -0.27, 0));

    const rightArm = new TransformNode(`${id}_rightArm`, this.scene);
    rightArm.parent = torso;
    rightArm.position.set(0.28, 0.5, 0.02);
    spawnInst(this.upperArmTemplate, 'rightArmMesh', rightArm, new Vector3(0, -0.27, 0));

    const leftLeg = new TransformNode(`${id}_leftLeg`, this.scene);
    leftLeg.parent = pelvis;
    leftLeg.position.set(-0.11, 0, 0);
    spawnInst(this.legTemplate, 'leftLegMesh', leftLeg, new Vector3(0, -0.42, 0));

    const rightLeg = new TransformNode(`${id}_rightLeg`, this.scene);
    rightLeg.parent = pelvis;
    rightLeg.position.set(0.11, 0, 0);
    spawnInst(this.legTemplate, 'rightLegMesh', rightLeg, new Vector3(0, -0.42, 0));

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

  public dispose(): void {
    this.bloodBurstMesh.dispose();
    for (const tpl of this.templates) {
      tpl.dispose();
    }
    this.templates.length = 0;
    for (const mat of this.materials) {
      mat.dispose();
    }
    this.materials.length = 0;
  }
}
