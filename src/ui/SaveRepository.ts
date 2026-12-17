import { STORAGE_KEYS } from '../config/gameConstants';
import { getDefaultGraphicsQuality, isMobileDevice } from '../config/platform';
import type { GraphicsQuality } from '../config/graphicsPresets';
import type { UserSettings } from '../types/events';

export interface ISaveRepository {
  loadSettings(): UserSettings;
  saveSettings(settings: UserSettings): void;
  resetSettings(): UserSettings;
}

const VALID_QUALITIES: ReadonlySet<string> = new Set<GraphicsQuality>(['low', 'medium', 'high']);

export function createDefaultSettings(): UserSettings {
  return {
    graphicsQuality: getDefaultGraphicsQuality(),
    adaptiveResolution: true,
    showDiagnostics: true,
    showTouchControls: isMobileDevice(),
    lightningEnabled: true,
  };
}

export class LocalStorageSaveRepository implements ISaveRepository {
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

  constructor(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
    if (storage !== undefined) {
      this.storage = storage;
    } else {
      try {
        this.storage = window.localStorage;
      } catch {
        this.storage = null;
      }
    }
  }

  public loadSettings(): UserSettings {
    const defaults = createDefaultSettings();
    if (!this.storage) return defaults;

    try {
      const raw = this.storage.getItem(STORAGE_KEYS.SETTINGS);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<UserSettings>;

      return {
        graphicsQuality:
          typeof parsed.graphicsQuality === 'string' && VALID_QUALITIES.has(parsed.graphicsQuality)
            ? parsed.graphicsQuality
            : defaults.graphicsQuality,
        adaptiveResolution:
          typeof parsed.adaptiveResolution === 'boolean'
            ? parsed.adaptiveResolution
            : defaults.adaptiveResolution,
        showDiagnostics:
          typeof parsed.showDiagnostics === 'boolean'
            ? parsed.showDiagnostics
            : defaults.showDiagnostics,
        showTouchControls:
          typeof parsed.showTouchControls === 'boolean'
            ? parsed.showTouchControls
            : defaults.showTouchControls,
        lightningEnabled:
          typeof parsed.lightningEnabled === 'boolean'
            ? parsed.lightningEnabled
            : defaults.lightningEnabled,
      };
    } catch {
      return defaults;
    }
  }

  public saveSettings(settings: UserSettings): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore storage quota or private-browsing exceptions on mobile browsers
    }
  }

  public resetSettings(): UserSettings {
    const defaults = createDefaultSettings();
    if (this.storage) {
      try {
        this.storage.removeItem(STORAGE_KEYS.SETTINGS);
      } catch {
        // Ignore storage errors
      }
    }
    return defaults;
  }
}
