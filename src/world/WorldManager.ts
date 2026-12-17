import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate';
import { PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { GraphicsPreset } from '../config/graphicsPresets';

const MAX_TEST_CRATES = 12;

export class WorldManager {
  private readonly scene: Scene;
  private moonLight!: DirectionalLight;
  private shadowGenerator: ShadowGenerator | null = null;
  private readonly shadowCasters: AbstractMesh[] = [];
  private readonly testCrates: Array<{ mesh: Mesh; aggregate: PhysicsAggregate }> = [];
  private trunkMesh: Mesh | null = null;
  private canopyMesh: Mesh | null = null;
  private crateMaterial!: PBRMaterial;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public build(preset: GraphicsPreset): void {
    this.configureAtmosphere(preset);
    this.createLighting(preset);
    this.createGroundAndRoad();
    this.createGreyboxLandmarks();
    this.createInstancedForest(preset.maxTreeInstances);
    this.spawnPhysicsTestCrate();
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.scene.fogDensity = preset.fogDensity;
    this.rebuildShadowGenerator(preset);
    this.rebuildForestCount(preset.maxTreeInstances);
  }

  public spawnPhysicsTestCrate(): void {
    // Recycle oldest dynamic crate so mobile memory and physics stay bounded
    if (this.testCrates.length >= MAX_TEST_CRATES) {
      const oldest = this.testCrates.shift();
      if (oldest) {
        this.removeShadowCaster(oldest.mesh);
        oldest.aggregate.dispose();
        oldest.mesh.dispose();
      }
    }

    const offsetX = (Math.random() - 0.5) * 4.0;
    const offsetZ = (Math.random() - 0.5) * 4.0;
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

    this.addShadowCaster(crate);
    this.testCrates.push({ mesh: crate, aggregate });
  }

  public getActiveDynamicBodyCount(): number {
    return this.testCrates.length;
  }

  private configureAtmosphere(preset: GraphicsPreset): void {
    const nightColor = new Color3(0.03, 0.045, 0.065);
    this.scene.clearColor = new Color4(nightColor.r, nightColor.g, nightColor.b, 1.0);
    this.scene.ambientColor = new Color3(0.05, 0.065, 0.085);

    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = nightColor;
    this.scene.fogDensity = preset.fogDensity;

    // Built-in PBR ACES tone mapping + subtle horror vignette (zero extra render-target cost)
    const img = this.scene.imageProcessingConfiguration;
    img.toneMappingEnabled = true;
    img.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    img.exposure = 0.95;
    img.contrast = 1.25;
    img.vignetteEnabled = true;
    img.vignetteWeight = 2.4;
    img.vignetteColor = new Color4(0, 0, 0, 1);
  }

  private createLighting(preset: GraphicsPreset): void {
    const ambientSky = new HemisphericLight('nightSkyLight', new Vector3(0, 1, 0), this.scene);
    ambientSky.intensity = 0.28;
    ambientSky.diffuse = new Color3(0.32, 0.42, 0.56);
    ambientSky.groundColor = new Color3(0.06, 0.07, 0.08);

    this.moonLight = new DirectionalLight(
      'moonDirectionalLight',
      new Vector3(-0.45, -1.0, -0.35).normalize(),
      this.scene,
    );
    this.moonLight.position = new Vector3(24, 42, 18);
    this.moonLight.intensity = 1.35;
    this.moonLight.diffuse = new Color3(0.58, 0.7, 0.88);
    this.moonLight.specular = new Color3(0.4, 0.48, 0.6);

    this.rebuildShadowGenerator(preset);
  }

  private rebuildShadowGenerator(preset: GraphicsPreset): void {
    if (this.shadowGenerator) {
      this.shadowGenerator.dispose();
      this.shadowGenerator = null;
    }

    if (!preset.shadowsEnabled) return;

    this.shadowGenerator = new ShadowGenerator(preset.shadowMapSize, this.moonLight);
    this.shadowGenerator.bias = 0.0008;
    this.shadowGenerator.normalBias = 0.02;

    if (preset.softShadows) {
      this.shadowGenerator.usePercentageCloserFiltering = true;
      this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
    }

    for (const caster of this.shadowCasters) {
      this.shadowGenerator.addShadowCaster(caster, false);
    }
  }

  private createGroundAndRoad(): void {
    const size = WORLD_CONFIG.SIZE_METERS;

    const groundMat = new PBRMaterial('groundGreyboxMat', this.scene);
    groundMat.albedoColor = new Color3(0.11, 0.13, 0.1);
    groundMat.roughness = 0.94;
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

    // Abandoned road strip running north-south through the 150m sector
    const roadMat = new PBRMaterial('roadGreyboxMat', this.scene);
    roadMat.albedoColor = new Color3(0.14, 0.145, 0.155);
    roadMat.roughness = 0.86;
    roadMat.metallic = 0.05;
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
    this.crateMaterial.albedoColor = new Color3(0.45, 0.31, 0.2);
    this.crateMaterial.roughness = 0.82;
    this.crateMaterial.metallic = 0.05;
  }

  private createGreyboxLandmarks(): void {
    // Clearly labeled greybox proxy for Phase 2 player spawn height (1.75m)
    const markerMat = new PBRMaterial('spawnProxyMat', this.scene);
    markerMat.albedoColor = new Color3(0.26, 0.34, 0.42);
    markerMat.roughness = 0.65;
    markerMat.metallic = 0.1;

    const playerProxy = MeshBuilder.CreateCapsule(
      'phase1PlayerScaleProxy',
      { height: 1.75, radius: 0.35 },
      this.scene,
    );
    playerProxy.position = new Vector3(-2.4, 0.875, 0);
    playerProxy.material = markerMat;
    playerProxy.receiveShadows = true;
    this.addShadowCaster(playerProxy);

    // Marked footprint shell of the first abandoned house (to be replaced in Phase 3)
    const houseMat = new PBRMaterial('houseFootprintMat', this.scene);
    houseMat.albedoColor = new Color3(0.18, 0.16, 0.15);
    houseMat.roughness = 0.92;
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
    this.addShadowCaster(houseShell);

    new PhysicsAggregate(
      houseShell,
      PhysicsShapeType.BOX,
      { mass: 0, friction: 0.8 },
      this.scene,
    );
  }

  private createInstancedForest(treeCount: number): void {
    const trunkMat = new PBRMaterial('greyboxTrunkMat', this.scene);
    trunkMat.albedoColor = new Color3(0.15, 0.11, 0.08);
    trunkMat.roughness = 0.95;
    trunkMat.metallic = 0.0;
    trunkMat.freeze();

    const canopyMat = new PBRMaterial('greyboxCanopyMat', this.scene);
    canopyMat.albedoColor = new Color3(0.06, 0.12, 0.08);
    canopyMat.roughness = 0.9;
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

    this.rebuildForestCount(treeCount);
  }

  private rebuildForestCount(treeCount: number): void {
    if (!this.trunkMesh || !this.canopyMesh) return;

    const trunkMatrices = new Float32Array(treeCount * 16);
    const canopyMatrices = new Float32Array(treeCount * 16);
    const half = WORLD_CONFIG.HALF_SIZE_METERS - 4;

    // Deterministic pseudo-random placement keeping the road and house clearing unobstructed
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

      // Clear central road corridor & house zone
      if (Math.abs(x) < WORLD_CONFIG.ROAD_WIDTH_METERS + 2.5) continue;
      if (x > 4 && x < 23 && z > 4 && z < 24) continue;

      const scale = 0.8 + rand() * 0.7;
      const rotY = rand() * Math.PI * 2;

      const trunkMatrix = Matrix.Compose(
        new Vector3(scale, scale, scale),
        Matrix.RotationY(rotY).toQuaternion(),
        new Vector3(x, 2.25 * scale, z),
      );
      trunkMatrix.copyToArray(trunkMatrices, placed * 16);

      const canopyMatrix = Matrix.Compose(
        new Vector3(scale, scale, scale),
        Matrix.RotationY(rotY).toQuaternion(),
        new Vector3(x, 5.8 * scale, z),
      );
      canopyMatrix.copyToArray(canopyMatrices, placed * 16);

      placed++;
    }

    this.trunkMesh.thinInstanceSetBuffer('matrix', trunkMatrices.subarray(0, placed * 16), 16, true);
    this.canopyMesh.thinInstanceSetBuffer(
      'matrix',
      canopyMatrices.subarray(0, placed * 16),
      16,
      true,
    );
  }

  private addShadowCaster(mesh: AbstractMesh): void {
    this.shadowCasters.push(mesh);
    this.shadowGenerator?.addShadowCaster(mesh, false);
  }

  private removeShadowCaster(mesh: AbstractMesh): void {
    const idx = this.shadowCasters.indexOf(mesh);
    if (idx !== -1) this.shadowCasters.splice(idx, 1);
    this.shadowGenerator?.removeShadowCaster(mesh, false);
  }

  public dispose(): void {
    for (const item of this.testCrates) {
      item.aggregate.dispose();
      item.mesh.dispose();
    }
    this.testCrates.length = 0;
    this.shadowGenerator?.dispose();
  }
}
