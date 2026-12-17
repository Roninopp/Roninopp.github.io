import { PLAYER_CONFIG } from '../config/gameConstants';
import type { PlayerVitalsSnapshot } from '../types/events';

export class PlayerVitals {
  private health: number = PLAYER_CONFIG.MAX_HEALTH;
  private stamina: number = PLAYER_CONFIG.MAX_STAMINA;
  private sprintExhausted = false;
  private staminaRegenDelayTimer = 0;

  public canSprint(): boolean {
    return !this.sprintExhausted && this.stamina > 0;
  }

  public canJump(): boolean {
    return this.stamina >= PLAYER_CONFIG.JUMP_STAMINA_COST;
  }

  public consumeJumpStamina(): boolean {
    if (!this.canJump()) return false;
    this.drainStamina(PLAYER_CONFIG.JUMP_STAMINA_COST);
    return true;
  }

  public drainStamina(amount: number): void {
    if (amount <= 0 || this.isDead()) return;
    this.stamina = Math.max(0, this.stamina - amount);
    this.staminaRegenDelayTimer = PLAYER_CONFIG.STAMINA_REGEN_DELAY_SECONDS;
    if (this.stamina <= 0) {
      this.sprintExhausted = true;
    }
  }

  public update(dt: number, isSprinting: boolean, isMoving: boolean): void {
    if (dt <= 0 || this.isDead()) return;

    if (isSprinting && isMoving) {
      this.stamina = Math.max(0, this.stamina - PLAYER_CONFIG.SPRINT_STAMINA_DRAIN_PER_SEC * dt);
      this.staminaRegenDelayTimer = PLAYER_CONFIG.STAMINA_REGEN_DELAY_SECONDS;
      if (this.stamina <= 0) {
        this.sprintExhausted = true;
      }
      return;
    }

    let regenDt = dt;
    if (this.staminaRegenDelayTimer > 0) {
      if (regenDt <= this.staminaRegenDelayTimer) {
        this.staminaRegenDelayTimer -= regenDt;
        return;
      }
      regenDt -= this.staminaRegenDelayTimer;
      this.staminaRegenDelayTimer = 0;
    }

    if (this.stamina < PLAYER_CONFIG.MAX_STAMINA && regenDt > 0) {
      const rate = isMoving
        ? PLAYER_CONFIG.STAMINA_REGEN_MOVING_PER_SEC
        : PLAYER_CONFIG.STAMINA_REGEN_IDLE_PER_SEC;
      this.stamina = Math.min(PLAYER_CONFIG.MAX_STAMINA, this.stamina + rate * regenDt);
      if (this.sprintExhausted && this.stamina >= PLAYER_CONFIG.SPRINT_RECOVERY_THRESHOLD) {
        this.sprintExhausted = false;
      }
    }
  }

  public takeDamage(amount: number): void {
    if (amount <= 0 || this.isDead()) return;
    this.health = Math.max(0, this.health - amount);
  }

  public heal(amount: number): void {
    if (amount <= 0 || this.isDead()) return;
    this.health = Math.min(PLAYER_CONFIG.MAX_HEALTH, this.health + amount);
  }

  public isDead(): boolean {
    return this.health <= 0;
  }

  public respawn(): void {
    this.health = PLAYER_CONFIG.MAX_HEALTH;
    this.stamina = PLAYER_CONFIG.MAX_STAMINA;
    this.sprintExhausted = false;
    this.staminaRegenDelayTimer = 0;
  }

  public getSnapshot(): PlayerVitalsSnapshot {
    return {
      health: Math.round(this.health),
      maxHealth: PLAYER_CONFIG.MAX_HEALTH,
      stamina: Math.round(this.stamina),
      maxStamina: PLAYER_CONFIG.MAX_STAMINA,
      exhausted: this.sprintExhausted,
      isDead: this.isDead(),
    };
  }
}
