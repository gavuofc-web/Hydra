/**
 * Detecta volume excessivo de mensagens de um mesmo usuário em um canal.
 */
export class FloodTracker {
  private readonly history = new Map<string, number[]>();

  check(key: string, maxCount: number, windowMs: number, now = Date.now()): boolean {
    const threshold = Math.max(2, Math.floor(maxCount));
    const entries = (this.history.get(key) ?? []).filter((timestamp) => now - timestamp <= windowMs);
    entries.push(now);
    const trimmed = entries.slice(-120);
    this.history.set(key, trimmed);
    return trimmed.length >= threshold;
  }

  clear(): void {
    this.history.clear();
  }
}
