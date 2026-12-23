export interface RaidTrackerConfig {
  joins: number;
  windowSeconds: number;
  minAccountAgeDays: number;
}

export interface RaidCheckResult {
  triggered: boolean;
  raidActive: boolean;
  quarantine: boolean;
  recentJoins: number;
}

/**
 * Detecta entradas em massa. O modo raid permanece ativo por pelo menos 60s
 * (ou 4x a janela configurada). Contas jovens podem ser isoladas apenas
 * enquanto o modo raid estiver ativo e a regra anti-raid estiver habilitada.
 */
export class RaidTracker {
  private readonly joins = new Map<string, number[]>();
  private readonly raidUntil = new Map<string, number>();

  recordJoin(guildId: string, accountCreatedAtMs: number, config: RaidTrackerConfig, now = Date.now()): RaidCheckResult {
    const windowMs = Math.max(1, config.windowSeconds) * 1000;
    const recent = (this.joins.get(guildId) ?? []).filter((timestamp) => now - timestamp < windowMs);
    recent.push(now);
    const trimmed = recent.slice(-500);
    this.joins.set(guildId, trimmed);

    const wasActive = (this.raidUntil.get(guildId) ?? 0) > now;
    const threshold = Math.max(1, config.joins);
    let triggered = false;
    if (trimmed.length >= threshold && !wasActive) {
      triggered = true;
      this.raidUntil.set(guildId, now + Math.max(windowMs * 4, 60_000));
    }

    const raidActive = (this.raidUntil.get(guildId) ?? 0) > now;
    const accountAgeMs = Math.max(0, now - accountCreatedAtMs);
    const tooNew = config.minAccountAgeDays > 0 && accountAgeMs < config.minAccountAgeDays * 86_400_000;
    return {
      triggered,
      raidActive,
      quarantine: raidActive && tooNew,
      recentJoins: trimmed.length,
    };
  }

  isActive(guildId: string, now = Date.now()): boolean {
    return (this.raidUntil.get(guildId) ?? 0) > now;
  }

  reset(guildId?: string): void {
    if (guildId) {
      this.joins.delete(guildId);
      this.raidUntil.delete(guildId);
    } else {
      this.joins.clear();
      this.raidUntil.clear();
    }
  }
}
