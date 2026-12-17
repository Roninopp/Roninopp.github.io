import '@babylonjs/loaders/glTF';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { Scene } from '@babylonjs/core/scene';
import { PLAYER_CONFIG } from '../config/gameConstants';
import { resolveAssetUrl } from '../config/platform';
import type { CharacterAssetMode, PlayerLocomotionState } from '../types/events';

interface FallbackRigJoints {
  pelvis: TransformNode;
  torso: TransformNode;
  head: TransformNode;
  leftShoulder: TransformNode;
  rightShoulder: TransformNode;
  leftElbow: TransformNode;
  rightElbow: TransformNode;
  leftHip: TransformNode;
  rightHip: TransformNode;
  leftKnee: TransformNode;
  rightKnee: TransformNode;
}

const ANIM_PATTERNS: Record<PlayerLocomotionState, RegExp[]> = {
  idle: [/^idle$/i, /idle/i, /stand/i],
  walk: [/^walk$/i, /walk(?!.*crouch)/i],
  run: [/^run$/i, /jog/i, /run/i],
  sprint: [/sprint/i, /fast.*run/i, /^run$/i],
  crouchIdle: [/crouch.*idle/i, /crouch_idle/i, /^crouch$/i],
  crouchWalk: [/crouch.*walk/i, /crouch.*move/i, /sneak/i, /crouch/i],
  jump: [/jump.*start/i, /^jump$/i, /jump/i],
  fall: [/fall/i, /air/i, /jump/i],
};

export class CharacterAvatar {
  public readonly root: TransformNode;
  private readonly scene: Scene;
  private readonly visualRoot: TransformNode;
  private readonly meshes: AbstractMesh[] = [];

  private assetMode: CharacterAssetMode = 'fallback-rig';
  private container: AssetContainer | null = null;
  private readonly animMap = new Map<PlayerLocomotionState, AnimationGroup>();
  private readonly animWeights = new Map<AnimationGroup, number>();
  private activeState: PlayerLocomotionState = 'idle';

  private fallbackJoints: FallbackRigJoints | null = null;
  private proceduralPhase = 0;
  private currentYaw = 0;

  constructor(scene: Scene) {
    this.scene = scene;
    this.root = new TransformNode('playerAvatarRoot', scene);
    this.visualRoot = new TransformNode('playerAvatarVisual', scene);
    this.visualRoot.parent = this.root;
  }

  public async load(): Promise<{ mode: CharacterAssetMode; shadowCasters: AbstractMesh[] }> {
    const modelUrl = resolveAssetUrl(PLAYER_CONFIG.CHARACTER_GLB_PATH);
    const glbAvailable = await this.checkGlbAvailable(modelUrl);

    if (glbAvailable) {
      try {
        await this.loadGlbCharacter(modelUrl);
        this.assetMode = 'glb';
        return { mode: this.assetMode, shadowCasters: [...this.meshes] };
      } catch (err) {
        console.warn('[CharacterAvatar] Failed to parse survivor.glb, falling back to articulated test rig:', err);
      }
    }

    this.buildArticulatedTestRig();
    this.assetMode = 'fallback-rig';
    return { mode: this.assetMode, shadowCasters: [...this.meshes] };
  }

  public getAssetMode(): CharacterAssetMode {
    return this.assetMode;
  }

  public setFeetPosition(feetPosition: Vector3): void {
    this.root.position.copyFrom(feetPosition);
  }

  public setFacingYaw(targetYaw: number, dt: number): void {
    let delta = targetYaw - this.currentYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;

    const blend = 1 - Math.exp(-PLAYER_CONFIG.TURN_SPEED * dt);
    this.currentYaw += delta * blend;
    this.root.rotation.y = this.currentYaw;
  }

  public updateAnimation(dt: number, state: PlayerLocomotionState, horizontalSpeed: number): void {
    this.activeState = state;

    if (this.assetMode === 'glb') {
      this.updateGlbBlend(dt, state);
    } else {
      this.updateFallbackRigAnimation(dt, state, horizontalSpeed);
    }
  }

  private async checkGlbAvailable(url: string): Promise<boolean> {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (!res.ok) return false;
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      // GitHub Pages serves text/html for missing files; reject HTML responses cleanly
      if (contentType.includes('text/html')) return false;
      return true;
    } catch {
      return false;
    }
  }

  private async loadGlbCharacter(url: string): Promise<void> {
    const container = await LoadAssetContainerAsync(url, this.scene);
    this.container = container;
    container.addAllToScene();

    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const mesh of container.meshes) {
      if (!mesh.parent) {
        mesh.parent = this.visualRoot;
      }
      mesh.receiveShadows = true;
      if (mesh.getTotalVertices() > 0) {
        this.meshes.push(mesh);
        mesh.computeWorldMatrix(true);
        const bb = mesh.getBoundingInfo().boundingBox;
        minY = Math.min(minY, bb.minimumWorld.y);
        maxY = Math.max(maxY, bb.maximumWorld.y);
      }
    }

    if (Number.isFinite(minY) && Number.isFinite(maxY) && maxY - minY > 0.2) {
      const scale = PLAYER_CONFIG.STANDING_HEIGHT / (maxY - minY);
      this.visualRoot.scaling.setAll(scale);
      this.visualRoot.position.y = -minY * scale;
    }

    // glTF humanoid models face +Z in right-handed space; align facing +Z in Babylon left-handed world
    this.visualRoot.rotation.y = Math.PI;

    this.mapAnimationGroups(container.animationGroups);
  }

  private mapAnimationGroups(groups: AnimationGroup[]): void {
    for (const group of groups) {
      group.stop();
      group.setWeightForAllAnimatables(0);
      this.animWeights.set(group, 0);
    }

    const states = Object.keys(ANIM_PATTERNS) as PlayerLocomotionState[];
    for (const state of states) {
      const patterns = ANIM_PATTERNS[state];
      let matched: AnimationGroup | undefined;
      for (const rx of patterns) {
        matched = groups.find((g) => rx.test(g.name));
        if (matched) break;
      }
      if (matched) {
        this.animMap.set(state, matched);
      }
    }

    const initial = this.animMap.get('idle') ?? groups[0];
    if (initial) {
      initial.start(true, 1.0);
      initial.setWeightForAllAnimatables(1.0);
      this.animWeights.set(initial, 1.0);
    }
  }

  private updateGlbBlend(dt: number, state: PlayerLocomotionState): void {
    const targetGroup =
      this.animMap.get(state) ?? this.animMap.get('idle') ?? this.container?.animationGroups[0];
    if (!targetGroup) return;

    const blendRate = dt / 0.16;
    const isLooping = state !== 'jump';

    for (const [group, weight] of this.animWeights) {
      const isTarget = group === targetGroup;
      const nextWeight = isTarget
        ? Math.min(1, weight + blendRate)
        : Math.max(0, weight - blendRate);

      if (isTarget && !group.isPlaying) {
        group.start(isLooping, state === 'sprint' ? 1.15 : 1.0);
      }

      group.setWeightForAllAnimatables(nextWeight);
      this.animWeights.set(group, nextWeight);

      if (!isTarget && nextWeight <= 0.001 && group.isPlaying) {
        group.stop();
      }
    }
  }

  /**
   * Temporary articulated humanoid test mannequin used ONLY until
   * public/assets/models/survivor.glb is uploaded.
   */
  private buildArticulatedTestRig(): void {
    const jacketMat = new PBRMaterial('testRigJacketMat', this.scene);
    jacketMat.albedoColor = new Color3(0.22, 0.25, 0.23);
    jacketMat.roughness = 0.88;
    jacketMat.metallic = 0.04;

    const pantsMat = new PBRMaterial('testRigPantsMat', this.scene);
    pantsMat.albedoColor = new Color3(0.14, 0.16, 0.19);
    pantsMat.roughness = 0.9;
    pantsMat.metallic = 0.02;

    const skinMat = new PBRMaterial('testRigSkinMat', this.scene);
    skinMat.albedoColor = new Color3(0.58, 0.45, 0.37);
    skinMat.roughness = 0.72;
    skinMat.metallic = 0.0;

    const gearMat = new PBRMaterial('testRigGearMat', this.scene);
    gearMat.albedoColor = new Color3(0.11, 0.1, 0.09);
    gearMat.roughness = 0.78;
    gearMat.metallic = 0.12;

    const registerMesh = (mesh: AbstractMesh, mat: PBRMaterial): void => {
      mesh.material = mat;
      mesh.receiveShadows = true;
      this.meshes.push(mesh);
    };

    const pelvis = new TransformNode('rigPelvis', this.scene);
    pelvis.parent = this.visualRoot;
    pelvis.position.y = 0.92;

    const pelvisMesh = MeshBuilder.CreateBox('rigPelvisMesh', { width: 0.34, height: 0.18, depth: 0.2 }, this.scene);
    pelvisMesh.parent = pelvis;
    registerMesh(pelvisMesh, pantsMat);

    const torso = new TransformNode('rigTorso', this.scene);
    torso.parent = pelvis;
    torso.position.y = 0.1;

    const chestMesh = MeshBuilder.CreateBox('rigChestMesh', { width: 0.42, height: 0.46, depth: 0.24 }, this.scene);
    chestMesh.parent = torso;
    chestMesh.position.y = 0.23;
    registerMesh(chestMesh, jacketMat);

    // Backpack gives an unmistakable forward/back silhouette in third-person view
    const packMesh = MeshBuilder.CreateBox('rigPackMesh', { width: 0.3, height: 0.38, depth: 0.15 }, this.scene);
    packMesh.parent = torso;
    packMesh.position = new Vector3(0, 0.24, -0.17);
    registerMesh(packMesh, gearMat);

    const head = new TransformNode('rigHead', this.scene);
    head.parent = torso;
    head.position.y = 0.5;

    const headMesh = MeshBuilder.CreateSphere('rigHeadMesh', { diameter: 0.24, segments: 10 }, this.scene);
    headMesh.parent = head;
    headMesh.position.y = 0.12;
    registerMesh(headMesh, skinMat);

    const createArm = (side: -1 | 1): { shoulder: TransformNode; elbow: TransformNode } => {
      const shoulder = new TransformNode(`rigShoulder_${side}`, this.scene);
      shoulder.parent = torso;
      shoulder.position = new Vector3(side * 0.27, 0.41, 0);

      const upperArm = MeshBuilder.CreateCapsule(`rigUpperArm_${side}`, { height: 0.3, radius: 0.06 }, this.scene);
      upperArm.parent = shoulder;
      upperArm.position.y = -0.14;
      registerMesh(upperArm, jacketMat);

      const elbow = new TransformNode(`rigElbow_${side}`, this.scene);
      elbow.parent = shoulder;
      elbow.position.y = -0.28;

      const forearm = MeshBuilder.CreateCapsule(`rigForearm_${side}`, { height: 0.28, radius: 0.05 }, this.scene);
      forearm.parent = elbow;
      forearm.position.y = -0.13;
      registerMesh(forearm, skinMat);

      return { shoulder, elbow };
    };

    const createLeg = (side: -1 | 1): { hip: TransformNode; knee: TransformNode } => {
      const hip = new TransformNode(`rigHip_${side}`, this.scene);
      hip.parent = pelvis;
      hip.position = new Vector3(side * 0.11, -0.05, 0);

      const thigh = MeshBuilder.CreateCapsule(`rigThigh_${side}`, { height: 0.46, radius: 0.085 }, this.scene);
      thigh.parent = hip;
      thigh.position.y = -0.22;
      registerMesh(thigh, pantsMat);

      const knee = new TransformNode(`rigKnee_${side}`, this.scene);
      knee.parent = hip;
      knee.position.y = -0.44;

      const shin = MeshBuilder.CreateCapsule(`rigShin_${side}`, { height: 0.44, radius: 0.068 }, this.scene);
      shin.parent = knee;
      shin.position.y = -0.21;
      registerMesh(shin, pantsMat);

      const boot = MeshBuilder.CreateBox(`rigBoot_${side}`, { width: 0.11, height: 0.09, depth: 0.22 }, this.scene);
      boot.parent = knee;
      boot.position = new Vector3(0, -0.42, 0.05);
      registerMesh(boot, gearMat);

      return { hip, knee };
    };

    const leftArm = createArm(-1);
    const rightArm = createArm(1);
    const leftLeg = createLeg(-1);
    const rightLeg = createLeg(1);

    this.fallbackJoints = {
      pelvis,
      torso,
      head,
      leftShoulder: leftArm.shoulder,
      rightShoulder: rightArm.shoulder,
      leftElbow: leftArm.elbow,
      rightElbow: rightArm.elbow,
      leftHip: leftLeg.hip,
      rightHip: rightLeg.hip,
      leftKnee: leftLeg.knee,
      rightKnee: rightLeg.knee,
    };
  }

  private updateFallbackRigAnimation(
    dt: number,
    state: PlayerLocomotionState,
    horizontalSpeed: number,
  ): void {
    const j = this.fallbackJoints;
    if (!j) return;

    const isCrouching = state === 'crouchIdle' || state === 'crouchWalk';
    const isAirborne = state === 'jump' || state === 'fall';
    const isSprinting = state === 'sprint';

    const cycleSpeed = isAirborne
      ? 2.0
      : horizontalSpeed > 0.15
        ? Math.max(4.5, horizontalSpeed * 2.1)
        : 1.8;
    this.proceduralPhase += dt * cycleSpeed;
    const s = Math.sin(this.proceduralPhase);
    const c = Math.cos(this.proceduralPhase);

    const strideAmp = isAirborne
      ? 0.25
      : state === 'sprint'
        ? 0.85
        : state === 'run'
          ? 0.62
          : state === 'walk' || state === 'crouchWalk'
            ? 0.36
            : 0.02;

    const armAmp = strideAmp * (isSprinting ? 1.05 : 0.78);
    const targetPelvisY = isCrouching ? 0.64 : isAirborne ? 0.96 : 0.92 + Math.abs(c) * strideAmp * 0.06;
    const targetTorsoPitch = isCrouching ? 0.36 : isSprinting ? 0.22 : state === 'run' ? 0.1 : 0.02;

    const lerpRate = 1 - Math.exp(-14 * dt);
    const lerp = (a: number, b: number): number => a + (b - a) * lerpRate;

    j.pelvis.position.y = lerp(j.pelvis.position.y, targetPelvisY);
    j.torso.rotation.x = lerp(j.torso.rotation.x, targetTorsoPitch);
    j.head.rotation.x = lerp(j.head.rotation.x, -targetTorsoPitch * 0.65);

    if (isAirborne) {
      j.leftHip.rotation.x = lerp(j.leftHip.rotation.x, -0.45);
      j.rightHip.rotation.x = lerp(j.rightHip.rotation.x, 0.25);
      j.leftKnee.rotation.x = lerp(j.leftKnee.rotation.x, 0.75);
      j.rightKnee.rotation.x = lerp(j.rightKnee.rotation.x, 0.35);
      j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -0.4);
      j.rightShoulder.rotation.x = lerp(j.rightShoulder.rotation.x, 0.35);
      j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, -0.6);
      j.rightElbow.rotation.x = lerp(j.rightElbow.rotation.x, -0.6);
      return;
    }

    const crouchLegBend = isCrouching ? -0.58 : 0;
    const crouchKneeBend = isCrouching ? 1.12 : 0.06;

    const leftHipTarget = crouchLegBend + s * strideAmp;
    const rightHipTarget = crouchLegBend - s * strideAmp;
    const leftKneeTarget = crouchKneeBend + Math.max(0, -c) * strideAmp * 0.95;
    const rightKneeTarget = crouchKneeBend + Math.max(0, c) * strideAmp * 0.95;

    j.leftHip.rotation.x = lerp(j.leftHip.rotation.x, leftHipTarget);
    j.rightHip.rotation.x = lerp(j.rightHip.rotation.x, rightHipTarget);
    j.leftKnee.rotation.x = lerp(j.leftKnee.rotation.x, leftKneeTarget);
    j.rightKnee.rotation.x = lerp(j.rightKnee.rotation.x, rightKneeTarget);

    j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -s * armAmp);
    j.rightShoulder.rotation.x = lerp(j.rightShoulder.rotation.x, s * armAmp);
    const elbowBend = isSprinting ? -1.1 : -0.35;
    j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, elbowBend);
    j.rightElbow.rotation.x = lerp(j.rightElbow.rotation.x, elbowBend);
  }

  public getActiveState(): PlayerLocomotionState {
    return this.activeState;
  }

  public dispose(): void {
    this.container?.dispose();
    this.root.dispose(false, true);
    this.meshes.length = 0;
    this.animMap.clear();
    this.animWeights.clear();
  }
}
