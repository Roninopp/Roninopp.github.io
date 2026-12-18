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
import type { WeaponGripMode } from '../weapons/weaponTypes';
import type { TwoHandGripNodes } from '../weapons/WeaponVisuals';
import {
  computeArmCombatTargets,
  quaternionFromUnitVectors,
  type ArmCombatPoseInput,
  type Vec3Like,
} from './armPoseMath';
import {
  computeAnimationSpeedRatio,
  computePostureOffsets,
  matchLocomotionClips,
} from './characterAnimationMath';
import {
  computeRifleBodyPoseLocal,
  solveTwoBoneIk,
  stepArmBlendWeight,
} from './twoBoneIkMath';

const CHARACTER_MAX_LIGHTS = 6;
const ARM_BLEND_DURATION_SEC = 0.12;
const RIGHT_ELBOW_POLE_LOCAL: Vec3Like = { x: 0.55, y: -0.92, z: -0.22 };
const LEFT_ELBOW_POLE_LOCAL: Vec3Like = { x: -0.68, y: -0.92, z: -0.15 };

export interface AvatarCombatPoseInput extends ArmCombatPoseInput {
  gripMode: WeaponGripMode;
}

interface CharacterCandidate {
  url: string;
  mode: Exclude<CharacterAssetMode, 'fallback-rig'>;
  facingOffsetY: number;
  verifyHeadFirst: boolean;
}

interface ArmChain {
  upperArm: TransformNode;
  foreArm: TransformNode;
  hand: TransformNode;
}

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

export class CharacterAvatar {
  public readonly root: TransformNode;
  private readonly scene: Scene;
  private readonly postureNode: TransformNode;
  private readonly visualRoot: TransformNode;
  private readonly weaponAttachSocket: TransformNode;
  private readonly meshes: AbstractMesh[] = [];

  private assetMode: CharacterAssetMode = 'fallback-rig';
  private container: AssetContainer | null = null;
  private readonly animMap = new Map<PlayerLocomotionState, AnimationGroup>();
  private readonly animWeights = new Map<AnimationGroup, number>();
  private hasNativeCrouch = false;
  private hasNativeJump = false;
  private activeState: PlayerLocomotionState = 'idle';

  private rightArmChain: ArmChain | null = null;
  private leftArmChain: ArmChain | null = null;
  private twoHandGripNodes: TwoHandGripNodes | null = null;
  private afterAnimObserver: Observer<Scene> | null = null;

  private combatPose: AvatarCombatPoseInput = {
    weaponId: 'knife',
    gripMode: 'melee',
    isAiming: false,
    isReloading: false,
    slashProgress: 0,
    recoilKick: 0,
    aimPitchRad: 0,
  };
  private rightArmBlend = 0.9;
  private leftArmBlend = 0;
  private isScopeHidden = false;

  // Scratch math objects to keep per-frame bone posing & 2-bone IK allocation-free
  private readonly scratchParentInv = new Matrix();
  private readonly scratchRotMat = new Matrix();
  private readonly scratchCurrDirWorld = new Vector3();
  private readonly scratchDesDirWorld = new Vector3();
  private readonly scratchCurrDirLocal = new Vector3();
  private readonly scratchDesDirLocal = new Vector3();
  private readonly scratchCurrQuat = new Quaternion();
  private readonly scratchDeltaQuat = new Quaternion();
  private readonly scratchTargetQuat = new Quaternion();
  private readonly scratchXAxis = new Vector3();
  private readonly scratchYAxis = new Vector3();
  private readonly scratchZAxis = new Vector3();
  private readonly scratchForeDirWorld = new Vector3();
  private readonly scratchUpWorld = new Vector3();
  private readonly scratchPoleWorld = new Vector3();
  private readonly scratchGripWorld = new Vector3();
  private readonly scratchForegripWorld = new Vector3();
  private readonly scratchIkTarget = new Vector3();
  private readonly scratchToTarget = new Vector3();
  private readonly lastLeftTargetWorld = new Vector3();
  private hasLastLeftTarget = false;

  private fallbackJoints: FallbackRigJoints | null = null;
  private proceduralPhase = 0;
  private currentYaw = 0;

  constructor(scene: Scene) {
    this.scene = scene;
    this.root = new TransformNode('playerAvatarRoot', scene);
    this.postureNode = new TransformNode('playerAvatarPosture', scene);
    this.postureNode.parent = this.root;
    this.visualRoot = new TransformNode('playerAvatarVisual', scene);
    this.visualRoot.parent = this.postureNode;

    // World-space weapon socket synced to the right hand (knife/pistol) or rifle shoulder pose (M416)
    this.weaponAttachSocket = new TransformNode('playerWeaponSocket', scene);
    this.weaponAttachSocket.rotationQuaternion = Quaternion.Identity();

    this.afterAnimObserver = this.scene.onAfterAnimationsObservable.add(() => {
      this.applyRightArmCombatPoseAndSyncHand();
    });
  }

  public getWeaponAttachNode(): TransformNode {
    return this.weaponAttachSocket;
  }

  public setTwoHandGripNodes(nodes: TwoHandGripNodes): void {
    this.twoHandGripNodes = nodes;
  }

  public setCombatPose(pose: AvatarCombatPoseInput, dt = 0.016): void {
    const prevWeapon = this.combatPose.weaponId;
    this.combatPose = pose;

    // Reset right arm blend slightly on weapon swap so the arm eases smoothly over ~0.12s
    if (pose.weaponId !== prevWeapon) {
      this.rightArmBlend = Math.min(this.rightArmBlend, 0.35);
    }

    const isTwoHand = pose.gripMode === 'twoHand';
    this.rightArmBlend = stepArmBlendWeight(this.rightArmBlend, 1.0, dt, ARM_BLEND_DURATION_SEC);
    this.leftArmBlend = stepArmBlendWeight(
      this.leftArmBlend,
      isTwoHand ? 1.0 : 0.0,
      dt,
      ARM_BLEND_DURATION_SEC,
    );
  }

  /**
   * Hides the third-person character meshes while fully zoomed into a scope overlay
   * so the shoulder/head never obscures the optic view.
   */
  public setScopeHidden(hidden: boolean): void {
    if (this.isScopeHidden === hidden) return;
    this.isScopeHidden = hidden;
    for (const mesh of this.meshes) {
      mesh.isVisible = !hidden;
    }
    this.weaponAttachSocket.setEnabled(!hidden);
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

    this.rightArmChain = this.resolveRightArmBones(container);
    this.leftArmChain = this.resolveLeftArmBones(container);
  }

  /**
   * Locates RightArm, RightForeArm, and RightHand TransformNodes across both Mixamo (Soldier.glb)
   * and standard humanoid GLB rigs (Quaternius UAL).
   */
  private resolveRightArmBones(container: AssetContainer): ArmChain | null {
    return this.resolveArmBonesForSide(container, 'right');
  }

  /**
   * Locates LeftArm, LeftForeArm, and LeftHand TransformNodes across both Mixamo (Soldier.glb)
   * and standard humanoid GLB rigs (Quaternius UAL).
   */
  private resolveLeftArmBones(container: AssetContainer): ArmChain | null {
    return this.resolveArmBonesForSide(container, 'left');
  }

  private resolveArmBonesForSide(
    container: AssetContainer,
    side: 'left' | 'right',
  ): ArmChain | null {
    const candidates: TransformNode[] = [];
    const seen = new Set<TransformNode>();

    for (const skel of container.skeletons) {
      for (const bone of skel.bones) {
        const tn = bone.getTransformNode();
        if (tn && !seen.has(tn)) {
          seen.add(tn);
          candidates.push(tn);
        }
      }
    }
    for (const tn of container.transformNodes) {
      if (!seen.has(tn)) {
        seen.add(tn);
        candidates.push(tn);
      }
    }

    const findMatch = (patterns: RegExp[]): TransformNode | null => {
      for (const rx of patterns) {
        const hit = candidates.find((n) => rx.test(n.name));
        if (hit) return hit;
      }
      return null;
    };

    const s = side;
    const short = side === 'right' ? 'r' : 'l';

    const upperArm = findMatch([
      new RegExp(`${s}[_:. -]?upper[_:. -]?arm`, 'i'),
      new RegExp(`${s}[_:. -]?arm$`, 'i'),
      new RegExp(`upper[_:. -]?arm[_:. -]?${short}$`, 'i'),
      new RegExp(`arm[_:. -]?${short}$`, 'i'),
    ]);
    const foreArm = findMatch([
      new RegExp(`${s}[_:. -]?fore[_:. -]?arm`, 'i'),
      new RegExp(`${s}[_:. -]?lower[_:. -]?arm`, 'i'),
      new RegExp(`fore[_:. -]?arm[_:. -]?${short}$`, 'i'),
      new RegExp(`lower[_:. -]?arm[_:. -]?${short}$`, 'i'),
    ]);
    const hand = findMatch([
      new RegExp(`${s}[_:. -]?hand$`, 'i'),
      new RegExp(`hand[_:. -]?${short}$`, 'i'),
      new RegExp(`${s}[_:. -]?hand(?!.*(thumb|index|middle|ring|pinky|end|tip))`, 'i'),
    ]);

    if (upperArm && foreArm && hand) {
      return { upperArm, foreArm, hand };
    }
    return null;
  }

  /**
   * Runs inside scene.onAfterAnimationsObservable so procedural arm aiming/slashing (1-hand)
   * and analytic 2-bone IK rifle gripping (2-hand) cleanly override hanging locomotion arms.
   */
  private applyRightArmCombatPoseAndSyncHand(): void {
    this.root.computeWorldMatrix(true);
    this.postureNode.computeWorldMatrix(true);
    this.visualRoot.computeWorldMatrix(true);

    if (this.combatPose.gripMode === 'twoHand') {
      this.applyTwoHandedRiflePose();
      return;
    }

    this.applyOneHandedPose();

    // Smoothly relax the left arm back to locomotion animation over 0.12s after leaving rifle mode
    if (this.leftArmChain && this.leftArmBlend > 0.001 && this.hasLastLeftTarget) {
      this.solveArmChainWithTwoBoneIk(
        this.leftArmChain,
        this.lastLeftTargetWorld,
        LEFT_ELBOW_POLE_LOCAL,
        this.leftArmBlend,
      );
    }
  }

  private applyOneHandedPose(): void {
    const chain = this.rightArmChain;
    if (!chain) {
      // Fallback placement if an unknown GLB has no named arm bones
      const yaw = this.currentYaw;
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      this.weaponAttachSocket.position.set(
        this.root.position.x + cos * 0.28 + sin * 0.32,
        this.root.position.y + 1.16 * this.postureNode.scaling.y,
        this.root.position.z - sin * 0.28 + cos * 0.32,
      );
      Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, this.weaponAttachSocket.rotationQuaternion!);
      return;
    }

    const targets = computeArmCombatTargets(this.combatPose);
    const weight = targets.blendWeight * this.rightArmBlend;

    // Aim upper arm (shoulder -> elbow) in reflection-safe parent-local coordinates
    this.localToWorldDirection(targets.upperDir, this.scratchDesDirWorld);
    this.aimBoneTowardWorldDir(chain.upperArm, chain.foreArm, this.scratchDesDirWorld, weight);

    // Aim forearm (elbow -> hand) after upper arm update
    this.localToWorldDirection(targets.foreDir, this.scratchDesDirWorld);
    this.aimBoneTowardWorldDir(chain.foreArm, chain.hand, this.scratchDesDirWorld, weight);

    // Refresh final hand & forearm world positions so weapon sits squarely inside the closed palm
    chain.foreArm.computeWorldMatrix(true);
    chain.hand.computeWorldMatrix(true);

    const elbowWorld = chain.foreArm.getAbsolutePosition();
    const handWorld = chain.hand.getAbsolutePosition();
    this.scratchForeDirWorld.copyFrom(handWorld).subtractInPlace(elbowWorld);
    if (this.scratchForeDirWorld.lengthSquared() > 0.00001) {
      this.scratchForeDirWorld.normalize();
    } else {
      this.localToWorldDirection(targets.foreDir, this.scratchForeDirWorld);
    }

    // Offset ~0.065m past wrist joint into the center of the palm/fingers
    const palmOffset = this.combatPose.weaponId === 'pistol' ? 0.075 : 0.065;
    this.weaponAttachSocket.position.set(
      handWorld.x + this.scratchForeDirWorld.x * palmOffset,
      handWorld.y + this.scratchForeDirWorld.y * palmOffset,
      handWorld.z + this.scratchForeDirWorld.z * palmOffset,
    );

    this.orientWeaponSocket(targets.weaponForward, targets.weaponUp);
  }

  /**
   * Positions the rifle across the chest/right shoulder pointing along camera aim pitch,
   * then solves analytic 2-bone IK for both right (pistol grip) and left (foregrip) arms.
   */
  private applyTwoHandedRiflePose(): void {
    const riflePose = computeRifleBodyPoseLocal({
      isAiming: this.combatPose.isAiming,
      isReloading: this.combatPose.isReloading,
      recoilKick: this.combatPose.recoilKick,
      aimPitchRad: this.combatPose.aimPitchRad,
      postureScaleY: this.postureNode.scaling.y,
    });

    // Place rifle socket in world space at shouldered/chest posture
    this.localToWorldPoint(riflePose.gripPosition, this.weaponAttachSocket.position);
    this.orientWeaponSocket(riflePose.forward, riflePose.up);
    this.weaponAttachSocket.computeWorldMatrix(true);

    // Resolve world-space gripPoint and foregripPoint from the rifle model hierarchy
    if (this.twoHandGripNodes) {
      this.refreshWorldMatrixChain(this.twoHandGripNodes.gripPoint);
      this.refreshWorldMatrixChain(this.twoHandGripNodes.foregripPoint);
      this.scratchGripWorld.copyFrom(this.twoHandGripNodes.gripPoint.getAbsolutePosition());
      this.scratchForegripWorld.copyFrom(this.twoHandGripNodes.foregripPoint.getAbsolutePosition());
    } else {
      this.scratchGripWorld.copyFrom(this.weaponAttachSocket.position);
      this.localToWorldDirection(riflePose.forward, this.scratchZAxis);
      this.scratchForegripWorld
        .copyFrom(this.weaponAttachSocket.position)
        .addInPlaceFromFloats(
          this.scratchZAxis.x * 0.24,
          this.scratchZAxis.y * 0.24,
          this.scratchZAxis.z * 0.24,
        );
    }

    this.lastLeftTargetWorld.copyFrom(this.scratchForegripWorld);
    this.hasLastLeftTarget = true;

    if (this.rightArmChain) {
      this.solveArmChainWithTwoBoneIk(
        this.rightArmChain,
        this.scratchGripWorld,
        RIGHT_ELBOW_POLE_LOCAL,
        this.rightArmBlend,
      );
    }

    if (this.leftArmChain) {
      this.solveArmChainWithTwoBoneIk(
        this.leftArmChain,
        this.scratchForegripWorld,
        LEFT_ELBOW_POLE_LOCAL,
        this.leftArmBlend,
      );
    }
  }

  private solveArmChainWithTwoBoneIk(
    chain: ArmChain,
    palmTargetWorld: Vector3,
    poleDirLocal: Vec3Like,
    blendWeight: number,
  ): void {
    if (blendWeight <= 0.001) return;

    chain.upperArm.computeWorldMatrix(true);
    chain.foreArm.computeWorldMatrix(true);
    chain.hand.computeWorldMatrix(true);

    const shoulderPos = chain.upperArm.getAbsolutePosition();
    const elbowPos = chain.foreArm.getAbsolutePosition();
    const handPos = chain.hand.getAbsolutePosition();

    const upperLength = Vector3.Distance(shoulderPos, elbowPos);
    const lowerLength = Vector3.Distance(elbowPos, handPos);
    if (upperLength <= 0.02 || lowerLength <= 0.02) return;

    // Pull wrist target ~5.5cm back from the palm grip point so fingers wrap onto the grip/handguard
    this.scratchToTarget.copyFrom(palmTargetWorld).subtractInPlace(shoulderPos);
    const rawDist = this.scratchToTarget.length();
    if (rawDist > 0.08) {
      const wristPullback = 0.055;
      const scale = (rawDist - wristPullback) / rawDist;
      this.scratchIkTarget.set(
        shoulderPos.x + this.scratchToTarget.x * scale,
        shoulderPos.y + this.scratchToTarget.y * scale,
        shoulderPos.z + this.scratchToTarget.z * scale,
      );
    } else {
      this.scratchIkTarget.copyFrom(palmTargetWorld);
    }

    this.localToWorldDirection(poleDirLocal, this.scratchPoleWorld);

    const sol = solveTwoBoneIk({
      shoulder: { x: shoulderPos.x, y: shoulderPos.y, z: shoulderPos.z },
      target: {
        x: this.scratchIkTarget.x,
        y: this.scratchIkTarget.y,
        z: this.scratchIkTarget.z,
      },
      poleDir: {
        x: this.scratchPoleWorld.x,
        y: this.scratchPoleWorld.y,
        z: this.scratchPoleWorld.z,
      },
      upperLength,
      lowerLength,
    });

    this.scratchDesDirWorld.set(sol.upperDir.x, sol.upperDir.y, sol.upperDir.z);
    this.aimBoneTowardWorldDir(chain.upperArm, chain.foreArm, this.scratchDesDirWorld, blendWeight);

    this.scratchDesDirWorld.set(sol.foreDir.x, sol.foreDir.y, sol.foreDir.z);
    this.aimBoneTowardWorldDir(chain.foreArm, chain.hand, this.scratchDesDirWorld, blendWeight);
  }

  private orientWeaponSocket(localForward: Vec3Like, localUp: Vec3Like): void {
    this.localToWorldDirection(localForward, this.scratchZAxis);
    this.localToWorldDirection(localUp, this.scratchUpWorld);
    Vector3.CrossToRef(this.scratchUpWorld, this.scratchZAxis, this.scratchXAxis);
    if (this.scratchXAxis.lengthSquared() < 0.0001) {
      this.scratchXAxis.set(1, 0, 0);
    } else {
      this.scratchXAxis.normalize();
    }
    Vector3.CrossToRef(this.scratchZAxis, this.scratchXAxis, this.scratchYAxis);
    this.scratchYAxis.normalize();

    Matrix.FromXYZAxesToRef(
      this.scratchXAxis,
      this.scratchYAxis,
      this.scratchZAxis,
      this.scratchRotMat,
    );
    Quaternion.FromRotationMatrixToRef(
      this.scratchRotMat,
      this.weaponAttachSocket.rotationQuaternion!,
    );
  }

  /**
   * Forces top-down world matrix computation from the attach socket down to a grip node
   * so IK reads zero-lag positions on the same frame the weapon socket moves.
   */
  private refreshWorldMatrixChain(node: TransformNode): void {
    const chain: TransformNode[] = [];
    let curr: TransformNode | null = node;
    while (curr) {
      chain.push(curr);
      curr = curr.parent as TransformNode | null;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      chain[i].computeWorldMatrix(true);
    }
  }

  private aimBoneTowardWorldDir(
    boneNode: TransformNode,
    childNode: TransformNode,
    desiredDirWorld: Vector3,
    blendWeight: number,
  ): void {
    const parent = boneNode.parent as TransformNode | null;
    if (!parent) return;

    parent.computeWorldMatrix(true);
    boneNode.computeWorldMatrix(true);
    childNode.computeWorldMatrix(true);

    const bonePos = boneNode.getAbsolutePosition();
    const childPos = childNode.getAbsolutePosition();
    this.scratchCurrDirWorld.copyFrom(childPos).subtractInPlace(bonePos);
    if (this.scratchCurrDirWorld.lengthSquared() <= 0.000001) return;
    this.scratchCurrDirWorld.normalize();

    // Transform both directions into parent-local space (immune to glTF __root__ negative-Z scale)
    parent.getWorldMatrix().invertToRef(this.scratchParentInv);
    Vector3.TransformNormalToRef(
      this.scratchCurrDirWorld,
      this.scratchParentInv,
      this.scratchCurrDirLocal,
    );
    Vector3.TransformNormalToRef(
      desiredDirWorld,
      this.scratchParentInv,
      this.scratchDesDirLocal,
    );

    if (
      this.scratchCurrDirLocal.lengthSquared() <= 0.000001 ||
      this.scratchDesDirLocal.lengthSquared() <= 0.000001
    ) {
      return;
    }
    this.scratchCurrDirLocal.normalize();
    this.scratchDesDirLocal.normalize();

    const delta = quaternionFromUnitVectors(this.scratchCurrDirLocal, this.scratchDesDirLocal);
    this.scratchDeltaQuat.set(delta.x, delta.y, delta.z, delta.w);

    if (boneNode.rotationQuaternion) {
      this.scratchCurrQuat.copyFrom(boneNode.rotationQuaternion);
    } else {
      Quaternion.RotationYawPitchRollToRef(
        boneNode.rotation.y,
        boneNode.rotation.x,
        boneNode.rotation.z,
        this.scratchCurrQuat,
      );
      boneNode.rotationQuaternion = this.scratchCurrQuat.clone();
    }

    // Babylon.js Hamilton product: qDelta * qCurr applies qCurr first, then qDelta
    this.scratchDeltaQuat.multiplyToRef(this.scratchCurrQuat, this.scratchTargetQuat);
    Quaternion.SlerpToRef(
      this.scratchCurrQuat,
      this.scratchTargetQuat,
      blendWeight,
      boneNode.rotationQuaternion,
    );
    boneNode.computeWorldMatrix(true);
  }

  private localToWorldDirection(local: Vec3Like, out: Vector3): Vector3 {
    const sin = Math.sin(this.currentYaw);
    const cos = Math.cos(this.currentYaw);
    // Character-local +Z aligns with world (sin(yaw), 0, cos(yaw)); +X aligns with (cos(yaw), 0, -sin(yaw))
    out.set(local.z * sin + local.x * cos, local.y, local.z * cos - local.x * sin);
    if (out.lengthSquared() > 0.00001) {
      out.normalize();
    }
    return out;
  }

  private localToWorldPoint(local: Vec3Like, out: Vector3): Vector3 {
    const sin = Math.sin(this.currentYaw);
    const cos = Math.cos(this.currentYaw);
    out.set(
      this.root.position.x + local.z * sin + local.x * cos,
      this.root.position.y + local.y,
      this.root.position.z + local.z * cos - local.x * sin,
    );
    return out;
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
    this.rightArmChain = null;
    this.leftArmChain = null;
    this.meshes.length = 0;
    this.animMap.clear();
    this.animWeights.clear();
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
    ): { shoulder: TransformNode; elbow: TransformNode; hand: TransformNode } => {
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

      const hand = new TransformNode(`rigHand_${side}`, this.scene);
      hand.parent = elbow;
      hand.position.y = -0.27;

      return { shoulder, elbow, hand };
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

    this.rightArmChain = {
      upperArm: rightArm.shoulder,
      foreArm: rightArm.elbow,
      hand: rightArm.hand,
    };
    this.leftArmChain = {
      upperArm: leftArm.shoulder,
      foreArm: leftArm.elbow,
      hand: leftArm.hand,
    };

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

    // Restore Euler arm swing on the fallback rig once the left arm finishes relaxing from two-hand IK
    if (this.leftArmBlend <= 0.001) {
      j.leftShoulder.rotationQuaternion = null;
      j.leftElbow.rotationQuaternion = null;
    }

    if (isAirborne) {
      j.leftHip.rotation.x = lerp(j.leftHip.rotation.x, -0.45);
      j.rightHip.rotation.x = lerp(j.rightHip.rotation.x, 0.25);
      j.leftKnee.rotation.x = lerp(j.leftKnee.rotation.x, 0.75);
      j.rightKnee.rotation.x = lerp(j.rightKnee.rotation.x, 0.35);
      if (this.leftArmBlend <= 0.001) {
        j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -0.4);
        j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, -0.6);
      }
      return;
    }

    const crouchLegBend = isCrouching ? -0.58 : 0;
    const crouchKneeBend = isCrouching ? 1.12 : 0.06;

    j.leftHip.rotation.x = lerp(j.leftHip.rotation.x, crouchLegBend + s * strideAmp);
    j.rightHip.rotation.x = lerp(j.rightHip.rotation.x, crouchLegBend - s * strideAmp);
    j.leftKnee.rotation.x = lerp(j.leftKnee.rotation.x, crouchKneeBend + Math.max(0, -c) * strideAmp * 0.95);
    j.rightKnee.rotation.x = lerp(j.rightKnee.rotation.x, crouchKneeBend + Math.max(0, c) * strideAmp * 0.95);

    if (this.leftArmBlend <= 0.001) {
      j.leftShoulder.rotation.x = lerp(j.leftShoulder.rotation.x, -s * armAmp);
      const elbowBend = isSprinting ? -1.1 : -0.35;
      j.leftElbow.rotation.x = lerp(j.leftElbow.rotation.x, elbowBend);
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
    this.weaponAttachSocket.dispose();
    this.root.dispose(false, true);
    this.meshes.length = 0;
    this.animMap.clear();
    this.animWeights.clear();
  }
}
