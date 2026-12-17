import HavokPhysics from '@babylonjs/havok';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Logger } from '@babylonjs/core/Misc/logger';
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin';
import '@babylonjs/core/Physics/v2/physicsEngineComponent';
import type { Scene } from '@babylonjs/core/scene';
import { WORLD_CONFIG } from '../config/gameConstants';
import { resolveAssetUrl } from '../config/platform';

export class PhysicsManager {
  private ready = false;

  public async initialize(scene: Scene): Promise<void> {
    const wasmUrl = resolveAssetUrl('havok/HavokPhysics.wasm');

    const probe = await fetch(wasmUrl, { method: 'HEAD' }).catch(() => null);
    if (probe && !probe.ok) {
      throw new Error(`Havok WASM file returned HTTP ${probe.status} at ${wasmUrl}`);
    }

    const havokInstance = await HavokPhysics({
      locateFile: (file: string) => (file.endsWith('.wasm') ? wasmUrl : file),
    });

    const plugin = new HavokPlugin(true, havokInstance);
    if (!plugin.isSupported()) {
      throw new Error('HavokPlugin initialized without a valid Havok WASM runtime.');
    }

    Logger.ClearLogCache();
    const enabled = scene.enablePhysics(new Vector3(0, WORLD_CONFIG.GRAVITY_Y, 0), plugin);
    if (!enabled) {
      const detail = Logger.LogCache.trim();
      throw new Error(
        detail
          ? `Babylon.js failed to attach HavokPlugin: ${detail}`
          : 'Babylon.js failed to attach HavokPlugin to the active scene.',
      );
    }

    this.ready = true;
  }

  public isReady(): boolean {
    return this.ready;
  }
}
