interface SpamEntry {
  normalized: string;
  at: number;
}

function normalizeContent(content: string): string {
  return content
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[!?.,;:~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detecta mensagens repetidas (idênticas após normalização) dentro de uma janela.
 */
export class SpamTracker {
  private readonly history = new Map<string, SpamEntry[]>();

  check(key: string, content: string, maxCount: number, windowMs: number, now = Date.now()): boolean {
    const normalized = normalizeContent(content);
    if (!normalized) return false;
    const threshold = Math.max(2, Math.floor(maxCount));
    const entries = (this.history.get(key) ?? []).filter((entry) => now - entry.at <= windowMs);
    entries.push({ normalized, at: now });
    const trimmed = entries.slice(-80);
    this.history.set(key, trimmed);
    const matching = trimmed.filter((entry) => entry.normalized === normalized).length;
    return matching >= threshold;
  }

  clear(): void {
    this.history.clear();
  }
}
