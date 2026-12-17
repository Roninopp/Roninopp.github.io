import { describe, expect, it } from 'vitest';
import { resolveAssetUrl } from '../config/platform';

describe('resolveAssetUrl', () => {
  it('resolves root base path for User Pages (Roninopp.github.io)', () => {
    expect(resolveAssetUrl('havok/HavokPhysics.wasm', '/')).toBe('/havok/HavokPhysics.wasm');
  });

  it('resolves subpath base URLs cleanly without double slashes', () => {
    expect(resolveAssetUrl('/assets/models/house.glb', '/zombie-game/')).toBe(
      '/zombie-game/assets/models/house.glb',
    );
  });

  it('resolves relative base URL for future Capacitor APK packaging', () => {
    expect(resolveAssetUrl('havok/HavokPhysics.wasm', './')).toBe('./havok/HavokPhysics.wasm');
  });
});
