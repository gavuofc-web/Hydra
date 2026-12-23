export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  openedUntil: number | null;
  halfOpenInFlight: boolean;
}

/**
 * Circuit breaker por provedor. Depois de aberto, só permite uma nova tentativa
 * de teste (half-open) quando o período de abertura termina.
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedUntil: number | null = null;
  private halfOpenInFlight = false;

  constructor(
    private readonly failureThreshold: number,
    private readonly openMs: number,
  ) {}

  canAttempt(now = Date.now()): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      if (this.openedUntil !== null && now >= this.openedUntil) {
        this.state = 'half_open';
        this.halfOpenInFlight = true;
        this.openedUntil = null;
        return true;
      }
      return false;
    }
    if (!this.halfOpenInFlight) {
      this.halfOpenInFlight = true;
      return true;
    }
    return false;
  }

  onSuccess(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedUntil = null;
    this.halfOpenInFlight = false;
  }

  onFailure(now = Date.now()): void {
    if (this.state === 'half_open') {
      this.open(now);
      return;
    }
    if (this.state === 'open') {
      this.openedUntil = now + this.openMs;
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) this.open(now);
  }

  private open(now: number): void {
    this.state = 'open';
    this.openedUntil = now + this.openMs;
    this.halfOpenInFlight = false;
  }

  snapshot(): CircuitSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      openedUntil: this.openedUntil,
      halfOpenInFlight: this.halfOpenInFlight,
    };
  }
}
