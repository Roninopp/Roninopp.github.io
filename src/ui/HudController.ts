import type { EventBus } from '../core/EventBus';
import type { GraphicsQuality } from '../config/graphicsPresets';
import type {
  DiagnosticsSnapshot,
  GameEventMap,
  PlayerLocomotionState,
  PlayerVitalsSnapshot,
  UserSettings,
} from '../types/events';
import type { WeaponHudSnapshot } from '../weapons/weaponTypes';
import type { ISaveRepository } from './SaveRepository';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

const STATE_LABELS: Record<PlayerLocomotionState, string> = {
  idle: 'IDLE',
  walk: 'WALK',
  run: 'RUN',
  sprint: 'SPRINT',
  crouchIdle: 'CROUCH',
  crouchWalk: 'CROUCH WALK',
  jump: 'JUMP',
  fall: 'AIR',
};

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
  private readonly vitalsPanel = requireEl<HTMLDivElement>('vitals-panel');
  private readonly diagPanel = requireEl<HTMLDivElement>('diag-panel');

  private readonly statFps = requireEl<HTMLElement>('stat-fps');
  private readonly statDraws = requireEl<HTMLElement>('stat-draws');
  private readonly statTris = requireEl<HTMLElement>('stat-tris');
  private readonly statScale = requireEl<HTMLElement>('stat-scale');
  private readonly statHavok = requireEl<HTMLElement>('stat-havok');
  private readonly statModel = requireEl<HTMLElement>('stat-model');

  private readonly healthBarFill = requireEl<HTMLDivElement>('health-bar-fill');
  private readonly healthValue = requireEl<HTMLSpanElement>('health-value');
  private readonly staminaBarFill = requireEl<HTMLDivElement>('stamina-bar-fill');
  private readonly staminaValue = requireEl<HTMLSpanElement>('stamina-value');
  private readonly stanceBadge = requireEl<HTMLSpanElement>('stance-badge');
  private readonly zoneBadge = requireEl<HTMLSpanElement>('zone-badge');

  private readonly combatReticle = requireEl<HTMLDivElement>('combat-reticle');
  private readonly scopeOverlay = requireEl<HTMLDivElement>('scope-overlay');
  private readonly hitMarker = requireEl<HTMLDivElement>('hit-marker');
  private readonly weaponPanel = requireEl<HTMLDivElement>('weapon-panel');
  private readonly weaponName = requireEl<HTMLSpanElement>('weapon-name');
  private readonly weaponAmmo = requireEl<HTMLSpanElement>('weapon-ammo');
  private readonly reloadTrack = requireEl<HTMLDivElement>('reload-track');
  private readonly reloadBar = requireEl<HTMLDivElement>('reload-bar');
  private readonly pickupToast = requireEl<HTMLDivElement>('pickup-toast');

  private readonly statZombies = requireEl<HTMLSpanElement>('stat-zombies');
  private readonly statKills = requireEl<HTMLSpanElement>('stat-kills');
  private readonly damageVignette = requireEl<HTMLDivElement>('damage-vignette');
  private readonly deathOverlay = requireEl<HTMLDivElement>('death-overlay');
  private readonly deathKillsText = requireEl<HTMLParagraphElement>('death-kills-text');

  private readonly settingsModal = requireEl<HTMLDivElement>('settings-modal');
  private readonly selectQuality = requireEl<HTMLSelectElement>('select-quality');
  private readonly toggleAdaptive = requireEl<HTMLInputElement>('toggle-adaptive');
  private readonly toggleDiagnostics = requireEl<HTMLInputElement>('toggle-diagnostics');
  private readonly toggleTouchControls = requireEl<HTMLInputElement>('toggle-touch-controls');
  private readonly toggleLightning = requireEl<HTMLInputElement>('toggle-lightning');

  private isDriving = false;
  private hitMarkerTimer: number | null = null;
  private toastTimer: number | null = null;
  private damageFlashTimer: number | null = null;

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

    requireEl<HTMLButtonElement>('btn-respawn').addEventListener('click', () => {
      this.deathOverlay.classList.remove('visible');
      this.bus.emit('player:respawn', undefined);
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

    this.toggleTouchControls.addEventListener('change', () => {
      this.updateSetting({ showTouchControls: this.toggleTouchControls.checked });
    });

    this.toggleLightning.addEventListener('change', () => {
      this.updateSetting({ lightningEnabled: this.toggleLightning.checked });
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
      this.vitalsPanel.classList.remove('hidden');
      this.weaponPanel.classList.remove('hidden');
      this.combatReticle.classList.remove('hidden');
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

    this.bus.on('player:vitals', (vitals) => {
      this.renderVitals(vitals);
    });

    this.bus.on('player:state', ({ state }) => {
      if (!this.isDriving) {
        this.stanceBadge.textContent = STATE_LABELS[state];
      }
    });

    this.bus.on('world:zone', ({ zone }) => {
      this.zoneBadge.textContent = zone;
      this.zoneBadge.classList.toggle('interior', zone === 'ABANDONED HOUSE');
    });

    this.bus.on('combat:weapon', (weapon) => {
      this.renderWeaponHud(weapon);
    });

    this.bus.on('combat:hit', ({ killed }) => {
      this.flashHitMarker(killed);
    });

    this.bus.on('combat:toast', ({ message }) => {
      this.showToast(message);
    });

    this.bus.on('zombies:hud', ({ activeCount, kills }) => {
      this.statZombies.textContent = `ZOMBIES ${activeCount}`;
      this.statKills.textContent = `KILLS ${kills}`;
    });

    this.bus.on('vehicle:hud', ({ isDriving }) => {
      if (this.isDriving === isDriving) return;
      this.isDriving = isDriving;
      if (isDriving) {
        this.stanceBadge.textContent = 'DRIVING';
        this.weaponPanel.classList.add('hidden');
        this.combatReticle.classList.add('hidden');
        this.scopeOverlay.classList.add('hidden');
      } else {
        this.weaponPanel.classList.remove('hidden');
        this.combatReticle.classList.remove('hidden');
      }
    });

    this.bus.on('player:damaged', () => {
      this.flashDamageVignette();
    });

    this.bus.on('player:died', ({ kills }) => {
      this.scopeOverlay.classList.add('hidden');
      this.deathKillsText.textContent = `Zombies Eliminated: ${kills}`;
      this.deathOverlay.classList.add('visible');
    });
  }

  private renderWeaponHud(w: WeaponHudSnapshot): void {
    this.weaponName.textContent = w.weaponName;
    if (w.isMelee) {
      this.weaponAmmo.textContent = 'MELEE';
      this.reloadTrack.classList.add('hidden');
    } else if (w.isReloading) {
      this.weaponAmmo.textContent = 'RELOADING…';
      this.reloadTrack.classList.remove('hidden');
      this.reloadBar.style.width = `${Math.round(w.reloadProgress * 100)}%`;
    } else {
      this.weaponAmmo.textContent = `${w.ammoInMag} / ${w.reserveAmmo}`;
      this.reloadTrack.classList.add('hidden');
    }

    if (this.isDriving) {
      this.scopeOverlay.classList.add('hidden');
      this.combatReticle.classList.add('hidden');
      return;
    }

    // Show the 2X optic overlay only for weapons that explicitly have a scope (e.g., 9mm Pistol)
    const showScope = w.hasScopeOverlay && w.isAiming;
    this.scopeOverlay.classList.toggle('hidden', !showScope);
    this.combatReticle.classList.toggle('hidden', showScope);
    this.combatReticle.classList.toggle('melee', w.isMelee);
    this.combatReticle.classList.toggle('aiming', w.isAiming);
    const spreadPx = Math.round(6 + w.spreadNormalized * 16);
    this.combatReticle.style.setProperty('--reticle-gap', `${spreadPx}px`);
  }

  private flashHitMarker(killed: boolean): void {
    this.hitMarker.classList.remove('hidden', 'kill');
    if (killed) {
      this.hitMarker.classList.add('kill');
    }
    if (this.hitMarkerTimer !== null) {
      window.clearTimeout(this.hitMarkerTimer);
    }
    this.hitMarkerTimer = window.setTimeout(() => {
      this.hitMarker.classList.add('hidden');
      this.hitMarkerTimer = null;
    }, killed ? 220 : 120);
  }

  private showToast(message: string): void {
    this.pickupToast.textContent = message;
    this.pickupToast.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.pickupToast.classList.add('hidden');
      this.toastTimer = null;
    }, 3200);
  }

  private flashDamageVignette(): void {
    this.damageVignette.classList.add('visible');
    if (this.damageFlashTimer !== null) {
      window.clearTimeout(this.damageFlashTimer);
    }
    this.damageFlashTimer = window.setTimeout(() => {
      this.damageVignette.classList.remove('visible');
      this.damageFlashTimer = null;
    }, 260);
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
    this.toggleTouchControls.checked = this.currentSettings.showTouchControls;
    this.toggleLightning.checked = this.currentSettings.lightningEnabled;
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

    if (s.characterAssetMode === 'glb-local') {
      this.statModel.textContent = 'GLB (LOCAL)';
      this.statModel.className = 'ok';
    } else if (s.characterAssetMode === 'glb-soldier') {
      this.statModel.textContent = 'GLB (SOLDIER)';
      this.statModel.className = 'ok';
    } else {
      this.statModel.textContent = 'TEST RIG';
      this.statModel.className = 'warn';
    }
  }

  private renderVitals(v: PlayerVitalsSnapshot): void {
    const hpPct = Math.max(0, Math.min(100, (v.health / v.maxHealth) * 100));
    const stPct = Math.max(0, Math.min(100, (v.stamina / v.maxStamina) * 100));

    this.healthBarFill.style.width = `${hpPct}%`;
    this.healthValue.textContent = `${v.health}`;
    this.staminaBarFill.style.width = `${stPct}%`;
    this.staminaBarFill.classList.toggle('exhausted', v.exhausted);
    this.staminaValue.textContent = `${v.stamina}`;
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Some mobile browsers restrict fullscreen without gesture
    }
  }
}
