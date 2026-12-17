import '@babylonjs/loaders/glTF';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { Scene } from '@babylonjs/core/scene';
import { PLAYER_CONFIG } from '../config/gameConstants';
import { resolveAssetUrl } from '../config/platform';
import type { CharacterAssetMode, PlayerLocomotionState } from '../types/events';
import {
  computeCombatArmTargets,
  quaternionFromUnitVectors,
  solveTwoBoneElbowWorld,
  type AvatarCombatPose,
} from './armIkMath';
import {
  computeAnimationSpeedRatio,
  computePostureOffsets,
  matchLocomotionClips,
} from './characterAnimationMath';

const CHARACTER_MAX_LIGHTS = 6;

interface CharacterCandidate {
  url: string;
  mode: Exclude<CharacterAssetMode, 'fallback-rig'>;
  facingOffsetY: number;
  verifyHeadFirst: boolean;
}

interface ArmBoneNodes {
  rightArm: TransformNode | null;
  rightForeArm: TransformNode | null;
  rightHand: TransformNode | null;
  rightFinger: TransformNode | null;
  leftArm: TransformNode | null;
  leftForeArm: TransformNode | null;
  leftHand: TransformNode | null;
}

interface FallbackRigJoints {
  pelvis: TransformNode;
  torso: TransformNode;
  head: TransformNode;
  leftShoulder: TransformNode;
  rightShoulder: TransformNode;
  leftElbow: TransformNode;
  rightElbow: TransformNode;
  rightHandTip: TransformNode;
  leftHip: TransformNode;
  rightHip: TransformNode;
  leftKnee: TransformNode;
  rightKnee: TransformNode;
}

export class CharacterAvatar {
  public readonly root: TransformNode;
  private readonly scene: Scene;
  private readonly postureNode: TransformNode;
  private readonly visualRoot: TransformNode;
  /** World-space unscaled socket synced directly to the character's right palm every frame. */
  private readonly weaponAttachSocket: TransformNode;
  private readonly meshes: AbstractMesh[] = [];

  private assetMode: CharacterAssetMode = 'fallback-rig';
  private container: AssetContainer | null = null;
  private readonly animMap = new Map<PlayerLocomotionState, AnimationGroup>();
  private readonly animWeights = new Map<AnimationGroup, number>();
  private hasNativeCrouch = false;
  private hasNativeJump = false;
  private activeState: PlayerLocomotionState = 'idle';

  private armBones: ArmBoneNodes = {
    rightArm: null,
    rightForeArm: null,
    rightHand: null,
    rightFinger: null,
    leftArm: null,
    leftForeArm: null,
    leftHand: null,
  };
  private combatPose: AvatarCombatPose = {
    weaponId: 'knife',
    isAiming: false,
    isReloading: false,
    reloadProgress: 0,
    slashProgress: 0,
    recoilKick: 0,
    aimPitchRad: 0,
  };

  private afterAnimObserver: Observer<Scene> | null = null;
  private fallbackJoints: FallbackRigJoints | null = null;
  private proceduralPhase = 0;
  private currentYaw = 0;

  // Scratch math objects for zero-GC per-frame IK
  private readonly scratchInvParent = new Matrix();
  private readonly scratchCurWorld = new Vector3();
  private readonly scratchDesWorld = new Vector3();
  private readonly scratchCurLocal = new Vector3();
  private readonly scratchDesLocal = new Vector3();
  private readonly scratchQuat = new Quaternion();
  private readonly scratchPalmPos = new Vector3();

  constructor(scene: Scene) {
    this.scene = scene;
    this.root = new TransformNode('playerAvatarRoot', scene);
    this.postureNode = new TransformNode('playerAvatarPosture', scene);
    this.postureNode.parent = this.root;
    this.visualRoot = new TransformNode('playerAvatarVisual', scene);
    this.visualRoot.parent = this.postureNode;

    this.weaponAttachSocket = new TransformNode('playerWeaponSocket', scene);
    this.weaponAttachSocket.rotationQuaternion = Quaternion.Identity();

    // Runs immediately AFTER Babylon AnimationGroups evaluate and BEFORE skeleton.prepare()
    this.afterAnimObserver = this.scene.onAfterAnimationsObservable.add(() => {
      this.applyCombatArmIkAndWeaponGrip();
    });
  }

  public getWeaponAttachNode(): TransformNode {
    return this.weaponAttachSocket;
  }

  public setCombatPose(pose: AvatarCombatPose): void {
    this.combatPose = pose;
  }

  public async load(): Promise<{ mode: CharacterAssetMode; shadowCasters: AbstractMesh[] }> {
    const candidates: CharacterCandidate[] = [
      {
        url: resolveAssetUrl(PLAYER_CONFIG.CHARACTER_GLB_PATH),
        mode: 'glb-local',
        facingOffsetY: 0,
        verifyHeadFirst: true,
      },
      ...PLAYER_CONFIG.CHARACTER_REMOTE_FALLBACK_URLS.map((url): CharacterCandidate => ({
        url,
        mode: 'glb-soldier',
        facingOffsetY: Math.PI,
        verifyHeadFirst: false,
      })),
    ];

    for (const candidate of candidates) {
      if (candidate.verifyHeadFirst) {
        const available = await this.checkLocalGlbAvailable(candidate.url);
        if (!available) continue;
      }

      try {
        await this.loadGlbCharacter(candidate.url, candidate.facingOffsetY);
        this.assetMode = candidate.mode;
        return { mode: this.assetMode, shadowCasters: [...this.meshes] };
      } catch (err) {
        console.warn(`[CharacterAvatar] Unable to load ${candidate.url}:`, err);
        this.cleanupPartialLoad();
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

    if (this.assetMode !== 'fallback-rig') {
      this.updateGlbAnimation(dt, state, horizontalSpeed);
    } else {
      this.updateFallbackRigAnimation(dt, state, horizontalSpeed);
    }
  }

  private async checkLocalGlbAvailable(url: string): Promise<boolean> {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (!res.ok) return false;
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      return !contentType.includes('text/html');
    } catch {
      return false;
    }
  }

  private async loadGlbCharacter(url: string, facingOffsetY: number): Promise<void> {
    const container = await LoadAssetContainerAsync(url, this.scene, {
      pluginExtension: '.glb',
    });
    this.container = container;
    container.addAllToScene();

    for (const mesh of container.meshes) {
      if (!mesh.parent) {
        mesh.parent = this.visualRoot;
      }
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      if (mesh.getTotalVertices() > 0) {
        mesh.alwaysSelectAsActiveMesh = true;
        this.meshes.push(mesh);
      }
    }

    // Allow 6 simultaneous lights (sky + moon + flashlight + 2 pooled lamps + player-only rim light)
    for (const mat of container.materials) {
      if (mat instanceof PBRMaterial) {
        mat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;
        mat.directIntensity = Math.max(mat.directIntensity, 1.15);
        mat.roughness = Math.max(mat.roughness ?? 0.75, 0.55);
      } else if (mat instanceof StandardMaterial) {
        mat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;
      }
    }

    this.mapAnimationGroups(container.animationGroups);
    this.discoverArmBones(container);
    this.visualRoot.rotation.y = facingOffsetY;
    this.visualRoot.computeWorldMatrix(true);
    for (const mesh of container.meshes) {
      mesh.computeWorldMatrix(true);
    }

    const bounds = this.visualRoot.getHierarchyBoundingVectors(true);
    const rawHeight = bounds.max.y - bounds.min.y;
    if (Number.isFinite(rawHeight) && rawHeight > 0.25 && rawHeight < 500) {
      const scale = PLAYER_CONFIG.STANDING_HEIGHT / rawHeight;
      this.visualRoot.scaling.setAll(scale);
      const groundedY = -bounds.min.y * scale;
      if (Number.isFinite(groundedY) && Math.abs(groundedY) < 1.2) {
        this.visualRoot.position.y = groundedY;
      }
    }
  }

  private discoverArmBones(container: AssetContainer): void {
    const nodes: TransformNode[] = [...container.transformNodes];
    for (const skel of container.skeletons) {
      for (const bone of skel.bones) {
        const linked = bone.getTransformNode();
        if (linked && !nodes.includes(linked)) {
          nodes.push(linked);
        }
      }
    }

    const findNode = (include: RegExp, exclude?: RegExp): TransformNode | null =>
      nodes.find((n) => include.test(n.name) && (!exclude || !exclude.test(n.name))) ?? null;

    const fingerExclude = /thumb|index|middle|ring|pinky|end|tip|twist|roll/i;

    this.armBones = {
      rightArm: findNode(
        /(right.*upper.*arm|rightarm|upperarm.*r$)/i,
        /fore|lower|shoulder|hand|twist|roll/i,
      ),
      rightForeArm: findNode(
        /(right.*fore.*arm|right.*lower.*arm|forearm.*r$|lowerarm.*r$)/i,
        /hand|twist|roll/i,
      ),
      rightHand: findNode(/(right.*hand$|hand[._-]?r$)/i, fingerExclude),
      rightFinger: findNode(/(right.*middle1|middle1[._-]?r$)/i),
      leftArm: findNode(
        /(left.*upper.*arm|leftarm|upperarm.*l$)/i,
        /fore|lower|shoulder|hand|twist|roll/i,
      ),
      leftForeArm: findNode(
        /(left.*fore.*arm|left.*lower.*arm|forearm.*l$|lowerarm.*l$)/i,
        /hand|twist|roll/i,
      ),
      leftHand: findNode(/(left.*hand$|hand[._-]?l$)/i, fingerExclude),
    };
  }

  /**
   * Drives the rigged GLB character's right arm (and left support arm for pistol) via
   * world-space 2-bone IK right after locomotion animations evaluate, then locks the
   * weapon socket directly into the character's moving right palm.
   */
  private applyCombatArmIkAndWeaponGrip(): void {
    const sinYaw = Math.sin(this.currentYaw);
    const cosYaw = Math.cos(this.currentYaw);
    // Character basis on world XZ plane (yaw = 0 faces +Z, right is +X)
    const fwdX = sinYaw;
    const fwdZ = cosYaw;
    const rightX = cosYaw;
    const rightZ = -sinYaw;

    const localToWorldFrom = (origin: Vector3, ox: number, oy: number, oz: number): Vector3 =>
      new Vector3(
        origin.x + rightX * ox + fwdX * oz,
        origin.y + oy,
        origin.z + rightZ * ox + fwdZ * oz,
      );

    const { rightArm, rightForeArm, rightHand, rightFinger, leftArm, leftForeArm, leftHand } =
      this.armBones;

    if (this.assetMode !== 'fallback-rig' && rightArm && rightForeArm && rightHand) {
      this.root.computeWorldMatrix(true);
      this.postureNode.computeWorldMatrix(true);
      this.visualRoot.computeWorldMatrix(true);
      rightArm.computeWorldMatrix(true);
      rightForeArm.computeWorldMatrix(true);
      rightHand.computeWorldMatrix(true);

      const rightShoulderPos = rightArm.getAbsolutePosition().clone();
      const targets = computeCombatArmTargets(this.combatPose);

      const rightTargetWorld = localToWorldFrom(
        rightShoulderPos,
        targets.rightHand.x,
        targets.rightHand.y,
        targets.rightHand.z,
      );
      const rightPoleWorld = localToWorldFrom(
        rightShoulderPos,
        targets.rightElbowHint.x,
        targets.rightElbowHint.y,
        targets.rightElbowHint.z,
      );

      this.solveAndApplyArmChain(rightArm, rightForeArm, rightHand, rightTargetWorld, rightPoleWorld);

      if (targets.useLeftHandSupport && leftArm && leftForeArm && leftHand) {
        leftArm.computeWorldMatrix(true);
        leftForeArm.computeWorldMatrix(true);
        leftHand.computeWorldMatrix(true);

        const leftShoulderPos = leftArm.getAbsolutePosition().clone();
        const leftTargetWorld = localToWorldFrom(
          rightShoulderPos,
          targets.leftHand.x,
          targets.leftHand.y,
          targets.leftHand.z,
        );
        const leftPoleWorld = localToWorldFrom(
          leftShoulderPos,
          targets.leftElbowHint.x,
          targets.leftElbowHint.y,
          targets.leftElbowHint.z,
        );
        this.solveAndApplyArmChain(leftArm, leftForeArm, leftHand, leftTargetWorld, leftPoleWorld);
      }

      // Compute exact world palm position so the handle sits inside the closed right fist
      rightForeArm.computeWorldMatrix(true);
      rightHand.computeWorldMatrix(true);
      const wristPos = rightHand.getAbsolutePosition();
      if (rightFinger) {
        rightFinger.computeWorldMatrix(true);
        Vector3.LerpToRef(wristPos, rightFinger.getAbsolutePosition(), 0.48, this.scratchPalmPos);
      } else {
        const elbowPos = rightForeArm.getAbsolutePosition();
        this.scratchCurWorld.copyFrom(wristPos).subtractInPlace(elbowPos);
        if (this.scratchCurWorld.lengthSquared() > 0.0001) {
          this.scratchCurWorld.normalize().scaleInPlace(0.06);
          this.scratchPalmPos.copyFrom(wristPos).addInPlace(this.scratchCurWorld);
        } else {
          this.scratchPalmPos.copyFrom(wristPos);
        }
      }

      this.weaponAttachSocket.position.copyFrom(this.scratchPalmPos);
      this.orientWeaponSocket(wristPos, rightForeArm.getAbsolutePosition());
      return;
    }

    // Fallback rig hand tracking
    if (this.fallbackJoints) {
      this.fallbackJoints.rightHandTip.computeWorldMatrix(true);
      this.fallbackJoints.rightElbow.computeWorldMatrix(true);
      const handPos = this.fallbackJoints.rightHandTip.getAbsolutePosition();
      const elbowPos = this.fallbackJoints.rightElbow.getAbsolutePosition();
      this.weaponAttachSocket.position.copyFrom(handPos);
      this.orientWeaponSocket(handPos, elbowPos);
    }
  }

  private solveAndApplyArmChain(
    upperNode: TransformNode,
    foreNode: TransformNode,
    handNode: TransformNode,
    targetWorld: Vector3,
    poleHintWorld: Vector3,
  ): void {
    const shoulderPos = upperNode.getAbsolutePosition().clone();
    const elbowPos = foreNode.getAbsolutePosition().clone();
    const handPos = handNode.getAbsolutePosition().clone();

    const upperLen = Vector3.Distance(shoulderPos, elbowPos);
    const lowerLen = Vector3.Distance(elbowPos, handPos);
    if (upperLen < 0.05 || lowerLen < 0.05) return;

    const { elbow: desiredElbow } = solveTwoBoneElbowWorld(
      shoulderPos,
      targetWorld,
      poleHintWorld,
      upperLen,
      lowerLen,
    );

    this.alignBoneSegment(
      upperNode,
      shoulderPos,
      elbowPos,
      new Vector3(desiredElbow.x, desiredElbow.y, desiredElbow.z),
    );

    upperNode.computeWorldMatrix(true);
    foreNode.computeWorldMatrix(true);
    handNode.computeWorldMatrix(true);

    const updatedElbowPos = foreNode.getAbsolutePosition().clone();
    const updatedHandPos = handNode.getAbsolutePosition().clone();
    this.alignBoneSegment(foreNode, updatedElbowPos, updatedHandPos, targetWorld);

    foreNode.computeWorldMatrix(true);
    handNode.computeWorldMatrix(true);
  }

  private alignBoneSegment(
    boneNode: TransformNode,
    bonePos: Vector3,
    curChildPos: Vector3,
    desChildPos: Vector3,
  ): void {
    const parent = boneNode.parent;
    if (!parent) return;

    this.scratchCurWorld.copyFrom(curChildPos).subtractInPlace(bonePos);
    this.scratchDesWorld.copyFrom(desChildPos).subtractInPlace(bonePos);
    if (
      this.scratchCurWorld.lengthSquared() < 0.00001 ||
      this.scratchDesWorld.lengthSquared() < 0.00001
    ) {
      return;
    }
    this.scratchCurWorld.normalize();
    this.scratchDesWorld.normalize();

    // Transform both world directions into parent space (handles Mixamo scale & glTF -Z reflection safely)
    parent.computeWorldMatrix(true);
    parent.getWorldMatrix().invertToRef(this.scratchInvParent);
    Vector3.TransformNormalToRef(this.scratchCurWorld, this.scratchInvParent, this.scratchCurLocal);
    Vector3.TransformNormalToRef(this.scratchDesWorld, this.scratchInvParent, this.scratchDesLocal);
    if (
      this.scratchCurLocal.lengthSquared() < 0.00001 ||
      this.scratchDesLocal.lengthSquared() < 0.00001
    ) {
      return;
    }
    this.scratchCurLocal.normalize();
    this.scratchDesLocal.normalize();

    const q = quaternionFromUnitVectors(this.scratchCurLocal, this.scratchDesLocal);
    this.scratchQuat.set(q.x, q.y, q.z, q.w);

    if (!boneNode.rotationQuaternion) {
      boneNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(
        boneNode.rotation.y,
        boneNode.rotation.x,
        boneNode.rotation.z,
      );
    }

    // Apply current bone rotation first, then our parent-space correction delta
    this.scratchQuat.multiplyToRef(boneNode.rotationQuaternion, boneNode.rotationQuaternion);
    boneNode.rotationQuaternion.normalize();
  }

  private orientWeaponSocket(handWorld: Vector3, elbowWorld: Vector3): void {
    if (!this.weaponAttachSocket.rotationQuaternion) {
      this.weaponAttachSocket.rotationQuaternion = Quaternion.Identity();
    }

    if (this.combatPose.weaponId === 'pistol') {
      // Barrel tracks aim elevation cleanly while gripped in the hand
      const reloadRoll = this.combatPose.isReloading ? -0.45 : 0;
      const reloadPitch = this.combatPose.isReloading ? 0.35 : 0;
      const recoilPitch = -this.combatPose.recoilKick * 0.22;
      Quaternion.RotationYawPitchRollToRef(
        this.currentYaw,
        -this.combatPose.aimPitchRad + reloadPitch + recoilPitch,
        reloadRoll,
        this.weaponAttachSocket.rotationQuaternion,
      );
      return;
    }

    // Survival Knife follows the forearm->hand swing direction so the blade sweeps with the arm
    this.scratchCurWorld.copyFrom(handWorld).subtractInPlace(elbowWorld);
    const armYaw =
      this.scratchCurWorld.lengthSquared() > 0.0004
        ? Math.atan2(this.scratchCurWorld.x, this.scratchCurWorld.z)
        : this.currentYaw;
    const slashRoll = this.combatPose.slashProgress > 0 ? -0.85 : -0.15;
    const slashYawOffset =
      this.combatPose.slashProgress > 0
        ? Math.sin(this.combatPose.slashProgress * Math.PI) * -0.45
        : 0;

    Quaternion.RotationYawPitchRollToRef(
      armYaw + slashYawOffset,
      0.12,
      slashRoll,
      this.weaponAttachSocket.rotationQuaternion,
    );
  }

  private mapAnimationGroups(groups: AnimationGroup[]): void {
    for (const group of groups) {
      group.stop();
      group.setWeightForAllAnimatables(0);
      this.animWeights.set(group, 0);
    }

    const mapped = matchLocomotionClips(groups);
    this.hasNativeCrouch = mapped.hasNativeCrouch;
    this.hasNativeJump = mapped.hasNativeJump;

    for (const [state, group] of Object.entries(mapped.stateMap) as Array<
      [PlayerLocomotionState, AnimationGroup]
    >) {
      this.animMap.set(state, group);
    }

    const initial = this.animMap.get('idle') ?? groups[0];
    if (initial) {
      initial.start(true, 1.0, initial.from, initial.to, false);
      initial.setWeightForAllAnimatables(1.0);
      this.animWeights.set(initial, 1.0);
    }
  }

  private updateGlbAnimation(
    dt: number,
    state: PlayerLocomotionState,
    horizontalSpeed: number,
  ): void {
    const targetGroup =
      this.animMap.get(state) ?? this.animMap.get('idle') ?? this.container?.animationGroups[0];
    if (!targetGroup) return;

    const targetSpeedRatio = computeAnimationSpeedRatio(state, horizontalSpeed, this.hasNativeJump);
    targetGroup.speedRatio = targetSpeedRatio;

    const blendDuration = state === 'jump' || state === 'fall' ? 0.09 : 0.14;
    const blendStep = dt / blendDuration;
    const shouldLoop = state !== 'jump' || !this.hasNativeJump;

    for (const [group, weight] of this.animWeights) {
      const isTarget = group === targetGroup;
      const nextWeight = isTarget
        ? Math.min(1, weight + blendStep)
        : Math.max(0, weight - blendStep);

      if (isTarget && !group.isPlaying) {
        group.start(shouldLoop, targetSpeedRatio, group.from, group.to, false);
      }

      group.setWeightForAllAnimatables(nextWeight);
      this.animWeights.set(group, nextWeight);

      if (!isTarget && nextWeight <= 0.001 && group.isPlaying) {
        group.stop();
      }
    }

    // Smooth feet-anchored posture scaling/lean so crouching lowers silhouette without sinking feet
    const posture = computePostureOffsets(state, this.hasNativeCrouch, this.hasNativeJump);
    const postureBlend = 1 - Math.exp(-12 * dt);
    this.postureNode.position.y += (posture.yOffset - this.postureNode.position.y) * postureBlend;
    this.postureNode.scaling.y += (posture.scaleY - this.postureNode.scaling.y) * postureBlend;
    this.postureNode.scaling.x += (posture.scaleXZ - this.postureNode.scaling.x) * postureBlend;
    this.postureNode.scaling.z += (posture.scaleXZ - this.postureNode.scaling.z) * postureBlend;
    this.postureNode.rotation.x += (posture.pitchRad - this.postureNode.rotation.x) * postureBlend;
  }

  private cleanupPartialLoad(): void {
    this.container?.dispose();
    this.container = null;
    this.meshes.length = 0;
    this.animMap.clear();
    this.animWeights.clear();
    this.armBones = {
      rightArm: null,
      rightForeArm: null,
      rightHand: null,
      rightFinger: null,
      leftArm: null,
      leftForeArm: null,
      leftHand: null,
    };
    this.postureNode.position.set(0, 0, 0);
    this.postureNode.rotation.set(0, 0, 0);
    this.postureNode.scaling.setAll(1);
    this.visualRoot.position.set(0, 0, 0);
    this.visualRoot.rotation.set(0, 0, 0);
    this.visualRoot.scaling.setAll(1);
  }

  private buildArticulatedTestRig(): void {
    const jacketMat = new PBRMaterial('testRigJacketMat', this.scene);
    jacketMat.albedoColor = new Color3(0.28, 0.32, 0.29);
    jacketMat.roughness = 0.86;
    jacketMat.metallic = 0.04;
    jacketMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const pantsMat = new PBRMaterial('testRigPantsMat', this.scene);
    pantsMat.albedoColor = new Color3(0.2, 0.23, 0.27);
    pantsMat.roughness = 0.88;
    pantsMat.metallic = 0.02;
    pantsMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const skinMat = new PBRMaterial('testRigSkinMat', this.scene);
    skinMat.albedoColor = new Color3(0.66, 0.52, 0.42);
    skinMat.roughness = 0.7;
    skinMat.metallic = 0.0;
    skinMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

    const gearMat = new PBRMaterial('testRigGearMat', this.scene);
    gearMat.albedoColor = new Color3(0.16, 0.14, 0.13);
    gearMat.roughness = 0.78;
    gearMat.metallic = 0.12;
    gearMat.maxSimultaneousLights = CHARACTER_MAX_LIGHTS;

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

    const createArm = (
      side: -1 | 1,
    ): { shoulder: TransformNode; elbow: TransformNode; handTip: TransformNode } => {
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

      const handTip = new TransformNode(`rigHandTip_${side}`, this.scene);
      handTip.parent = elbow;
      handTip.position.y = -0.28;

      return { shoulder, elbow, handTip };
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
      rightHandTip: rightArm.handTip,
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
    } else {
      const crouchLegBend = isCrouching ? -0.58 : 0;
      const crouchKneeBend = isCrouching ? 1.12 : 0.06;

      j.leftHip.rotation.x = lerp(j.leftHip.rotation.x, crouchLegBend + s * strideAmp);
      j.rightHip.rotation.x = lerp(j.rightHip.rotation.x, crouchLegBend - s * strideAmp);
      j.leftKnee.rotation.x = lerp(j.leftKnee.rotation.x, crouchKneeBend + Math.max(0, -c) * strideAmp * 0.95);
      j.rightKnee.rotation.x = lerp(j.rightKnee.rotation.x, crouchKneeBend + Math.max(0, c) * strideAmp * 0.95);
    }

    // Combat arm pose for fallback rig
    if (this.combatPose.weaponId === 'pistol') {
      const targetRaise = -1.35 - this.combatPose.aimPitchRad;
      j.rightShoulder.rotation.x = lerp(j.rightShoulder.rotation.x, targetRaise);
      j.rightElbow.rotation.x = lerp(j.rightElbow.rotation.x, -0.2);
      j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, targetRaise * 0.95);
      j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, -0.35);
    } else if (this.combatPose.slashProgress > 0) {
      const swing = Math.sin(this.combatPose.slashProgress * Math.PI);
      j.rightShoulder.rotation.x = lerp(j.rightShoulder.rotation.x, -1.2 * swing - 0.3);
      j.rightShoulder.rotation.y = lerp(j.rightShoulder.rotation.y, -1.1 * swing + 0.35);
      j.rightElbow.rotation.x = lerp(j.rightElbow.rotation.x, -0.55);
      j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -s * armAmp);
      j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, -0.35);
    } else {
      j.rightShoulder.rotation.x = lerp(j.rightShoulder.rotation.x, -0.55 + s * armAmp * 0.35);
      j.rightShoulder.rotation.y = lerp(j.rightShoulder.rotation.y, 0);
      j.rightElbow.rotation.x = lerp(j.rightElbow.rotation.x, -0.65);
      j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -s * armAmp);
      j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, isSprinting ? -1.1 : -0.35);
    }
  }

  public getActiveState(): PlayerLocomotionState {
    return this.activeState;
  }

  public dispose(): void {
    if (this.afterAnimObserver) {
      this.scene.onAfterAnimationsObservable.remove(this.afterAnimObserver);
      this.afterAnimObserver = null;
    }
    this.container?.dispose();
    this.weaponAttachSocket.dispose(false, true);
    this.root.dispose(false, true);
    this.meshes.length = 0;
    this.animMap.clear();
    this.animWeights.clear();
  }
}
