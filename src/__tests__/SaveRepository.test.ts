import { describe, expect, it } from 'vitest';
import { LocalStorageSaveRepository } from '../ui/SaveRepository';

class MemoryStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

describe('LocalStorageSaveRepository', () => {
  it('persists and restores valid user settings', () => {
    const repo = new LocalStorageSaveRepository(new MemoryStorage());
    repo.saveSettings({
      graphicsQuality: 'low',
      adaptiveResolution: false,
      showDiagnostics: false,
    });

    expect(repo.loadSettings()).toEqual({
      graphicsQuality: 'low',
      adaptiveResolution: false,
      showDiagnostics: false,
    });
  });

  it('falls back to defaults on corrupted JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem('deadfall.v1.settings', '{invalid-json');
    const repo = new LocalStorageSaveRepository(storage);
    const loaded = repo.loadSettings();
    expect(['low', 'medium', 'high']).toContain(loaded.graphicsQuality);
  });
});
