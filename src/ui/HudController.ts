import type { EventBus } from '../core/EventBus';
import type { GraphicsQuality } from '../config/graphicsPresets';
import type { DiagnosticsSnapshot, GameEventMap, UserSettings } from '../types/events';
import type { ISaveRepository } from './SaveRepository';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

export class HudController {
  private readonly bus: EventBus<GameEventMap>;
  private readonly saveRepo: ISaveRepository;
  private currentSettings: UserSettings;

  private readonly loadingOverlay = requireEl<HTMLDivElement>('loading-overlay');
  private readonly loadingStatus = requireEl<HTMLParagraphElement>('loading-status');
  private readonly loadingBar = requireEl<HTMLDivElement>('loading-bar');

  private readonly errorOverlay = requireEl<HTMLDivElement>('error-overlay');
  private readonly errorTitle = requireEl<HTMLHeadingElement>('error-title');
  private readonly errorMessage = requireEl<HTMLParagraphElement>('error-message');
  private readonly errorDetails = requireEl<HTMLPreElement>('error-details');

  private readonly hudTop = requireEl<HTMLElement>('hud-top');
  private readonly hudBottom = requireEl<HTMLElement>('hud-bottom');
  private readonly diagPanel = requireEl<HTMLDivElement>('diag-panel');

  private readonly statFps = requireEl<HTMLElement>('stat-fps');
  private readonly statDraws = requireEl<HTMLElement>('stat-draws');
  private readonly statTris = requireEl<HTMLElement>('stat-tris');
  private readonly statScale = requireEl<HTMLElement>('stat-scale');
  private readonly statHavok = requireEl<HTMLElement>('stat-havok');

  private readonly settingsModal = requireEl<HTMLDivElement>('settings-modal');
  private readonly selectQuality = requireEl<HTMLSelectElement>('select-quality');
  private readonly toggleAdaptive = requireEl<HTMLInputElement>('toggle-adaptive');
  private readonly toggleDiagnostics = requireEl<HTMLInputElement>('toggle-diagnostics');

  constructor(bus: EventBus<GameEventMap>, saveRepo: ISaveRepository, initialSettings: UserSettings) {
    this.bus = bus;
    this.saveRepo = saveRepo;
    this.currentSettings = { ...initialSettings };

    this.syncSettingsControls();
    this.bindDomEvents();
    this.bindBusEvents();
  }

  private bindDomEvents(): void {
    requireEl<HTMLButtonElement>('btn-retry').addEventListener('click', () => {
      window.location.reload();
    });

    requireEl<HTMLButtonElement>('btn-physics-test').addEventListener('click', () => {
      this.bus.emit('physics:spawnTestBody', undefined);
    });

    requireEl<HTMLButtonElement>('btn-fullscreen').addEventListener('click', () => {
      void this.toggleFullscreen();
    });

    requireEl<HTMLButtonElement>('btn-settings').addEventListener('click', () => {
      this.setSettingsOpen(true);
    });

    requireEl<HTMLButtonElement>('btn-close-settings').addEventListener('click', () => {
      this.setSettingsOpen(false);
    });

    requireEl<HTMLButtonElement>('btn-apply-close').addEventListener('click', () => {
      this.setSettingsOpen(false);
    });

    requireEl<HTMLButtonElement>('btn-reset-settings').addEventListener('click', () => {
      this.currentSettings = this.saveRepo.resetSettings();
      this.syncSettingsControls();
      this.bus.emit('settings:changed', { ...this.currentSettings });
    });

    this.selectQuality.addEventListener('change', () => {
      this.updateSetting({ graphicsQuality: this.selectQuality.value as GraphicsQuality });
    });

    this.toggleAdaptive.addEventListener('change', () => {
      this.updateSetting({ adaptiveResolution: this.toggleAdaptive.checked });
    });

    this.toggleDiagnostics.addEventListener('change', () => {
      this.updateSetting({ showDiagnostics: this.toggleDiagnostics.checked });
    });
  }

  private bindBusEvents(): void {
    this.bus.on('loading:progress', ({ percent, message }) => {
      this.loadingStatus.textContent = message;
      this.loadingBar.style.width = `${Math.min(100, Math.max(0, percent))}%`;
    });

    this.bus.on('loading:ready', () => {
      this.loadingOverlay.classList.remove('visible');
      this.hudTop.classList.remove('hidden');
      this.hudBottom.classList.remove('hidden');
      this.diagPanel.classList.toggle('hidden', !this.currentSettings.showDiagnostics);
    });

    this.bus.on('error:fatal', ({ title, message, details }) => {
      this.loadingOverlay.classList.remove('visible');
      this.errorTitle.textContent = title;
      this.errorMessage.textContent = message;
      this.errorDetails.textContent = details ?? 'No additional stack trace available.';
      this.errorOverlay.classList.add('visible');
    });

    this.bus.on('diagnostics:update', (snapshot) => {
      this.renderDiagnostics(snapshot);
    });
  }

  private updateSetting(patch: Partial<UserSettings>): void {
    this.currentSettings = { ...this.currentSettings, ...patch };
    this.saveRepo.saveSettings(this.currentSettings);
    this.diagPanel.classList.toggle('hidden', !this.currentSettings.showDiagnostics);
    this.bus.emit('settings:changed', { ...this.currentSettings });
  }

  private syncSettingsControls(): void {
    this.selectQuality.value = this.currentSettings.graphicsQuality;
    this.toggleAdaptive.checked = this.currentSettings.adaptiveResolution;
    this.toggleDiagnostics.checked = this.currentSettings.showDiagnostics;
    this.diagPanel.classList.toggle('hidden', !this.currentSettings.showDiagnostics);
  }

  private setSettingsOpen(open: boolean): void {
    this.settingsModal.classList.toggle('visible', open);
    this.settingsModal.setAttribute('aria-hidden', String(!open));
  }

  private renderDiagnostics(s: DiagnosticsSnapshot): void {
    this.statFps.textContent = String(Math.round(s.fps));
    this.statFps.className = s.fps >= 30 ? 'ok' : 'warn';
    this.statDraws.textContent = String(s.drawCalls);
    this.statTris.textContent = `${(s.activeTriangles / 1000).toFixed(1)}k`;
    this.statScale.textContent = s.renderScaleLabel;
    this.statHavok.textContent = s.havokReady ? `OK (${s.activePhysicsBodies})` : 'FAIL';
    this.statHavok.className = s.havokReady ? 'ok' : 'warn';
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Some mobile browsers restrict fullscreen without gesture or in PWA mode
    }
  }
}
