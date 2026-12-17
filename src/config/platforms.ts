import type { GraphicsQuality } from './graphicsPresets';

/**
 * Resolves a static asset path safely against Vite's configured base URL
 * ('/' on Roninopp.github.io, '/subpath/' on project pages, or './' in Capacitor).
 */
export function resolveAssetUrl(relativePath: string, baseUrl: string = import.meta.env.BASE_URL): string {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanPath = relativePath.replace(/^\/+/, '');
  return `${cleanBase}${cleanPath}`;
}

export function isMobileDevice(userAgent: string = navigator.userAgent): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

export function getDefaultGraphicsQuality(): GraphicsQuality {
  return isMobileDevice() ? 'medium' : 'high';
}

export interface CapabilityCheckResult {
  ok: boolean;
  reason?: string;
}

export function checkRuntimeCapabilities(): CapabilityCheckResult {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    return {
      ok: false,
      reason: 'WebAssembly is not supported in this browser. Havok Physics V2 requires WebAssembly.',
    };
  }

  const testCanvas = document.createElement('canvas');
  const gl2 = testCanvas.getContext('webgl2');
  const gl1 = gl2 ? null : testCanvas.getContext('webgl');
  if (!gl2 && !gl1) {
    return {
      ok: false,
      reason: 'WebGL is unavailable or disabled on this device.',
    };
  }

  return { ok: true };
}
