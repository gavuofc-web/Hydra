import type { Database } from '../../database/database.js';
import type {
  AiProfileName,
  AiProviderName,
  AiRuntimeConfig,
  ProviderStatusSnapshot,
} from './ai.types.js';

interface ProviderRow {
  name: string;
  enabled: number;
  base_url: string;
  default_model: string | null;
  status: string;
  consecutive_failures: number;
  total_requests: number;
  successes: number;
  failures: number;
  last_latency_ms: number | null;
  last_error: string | null;
  last_error_category: string | null;
  last_checked_at: string | null;
  cooldown_until: string | null;
  circuit_state: string;
  circuit_opened_until: string | null;
}

interface ProfileRow {
  name: string;
  description: string;
  candidates_json: string;
  updated_at: string;
}

/**
 * Persiste configuração (sem segredos) e saúde dos provedores/perfis.
 * Chaves de API nunca são gravadas no SQLite.
 */
export class AiStateRepository {
  constructor(private readonly db: Database) {}

  syncConfig(config: AiRuntimeConfig): void {
    const now = new Date().toISOString();
    const upsertProvider = this.db.connection.prepare(`
      INSERT INTO ai_providers (name, enabled, base_url, default_model, priority, updated_at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(name) DO UPDATE SET
        enabled = excluded.enabled,
        base_url = excluded.base_url,
        default_model = excluded.default_model,
        updated_at = excluded.updated_at
    `);
    const upsertProfile = this.db.connection.prepare(`
      INSERT INTO ai_profiles (name, description, candidates_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        description = excluded.description,
        candidates_json = excluded.candidates_json,
        updated_at = excluded.updated_at
    `);

    this.db.transaction(() => {
      for (const provider of Object.values(config.providers)) {
        upsertProvider.run(
          provider.name,
          provider.enabled ? 1 : 0,
          provider.baseUrl,
          provider.defaultModel ?? null,
          now,
        );
      }
      for (const profile of Object.values(config.profiles)) {
        upsertProfile.run(profile.name, profile.description, JSON.stringify(profile.candidates), now);
      }
    });
  }

  saveHealth(snapshot: ProviderStatusSnapshot): void {
    this.db.connection
      .prepare(
        `UPDATE ai_providers SET
          status = ?,
          consecutive_failures = ?,
          total_requests = ?,
          successes = ?,
          failures = ?,
          last_latency_ms = ?,
          last_error = ?,
          last_error_category = ?,
          last_checked_at = ?,
          cooldown_until = ?,
          circuit_state = ?,
          circuit_opened_until = ?,
          updated_at = ?
        WHERE name = ?`,
      )
      .run(
        snapshot.state,
        snapshot.consecutiveFailures,
        snapshot.totalRequests,
        snapshot.successes,
        snapshot.failures,
        snapshot.lastLatencyMs,
        snapshot.lastError,
        snapshot.lastErrorCategory,
        snapshot.lastCheckedAt,
        snapshot.cooldownUntil,
        snapshot.circuitState,
        snapshot.circuitOpenedUntil,
        new Date().toISOString(),
        snapshot.provider,
      );
  }

  listProviders(): ProviderRow[] {
    return this.db.connection.prepare('SELECT * FROM ai_providers ORDER BY name').all() as ProviderRow[];
  }

  listProfiles(): ProfileRow[] {
    return this.db.connection.prepare('SELECT * FROM ai_profiles ORDER BY name').all() as ProfileRow[];
  }

  findProvider(name: AiProviderName): ProviderRow | undefined {
    return this.db.connection.prepare('SELECT * FROM ai_providers WHERE name = ?').get(name) as
      | ProviderRow
      | undefined;
  }

  findProfile(name: AiProfileName): ProfileRow | undefined {
    return this.db.connection.prepare('SELECT * FROM ai_profiles WHERE name = ?').get(name) as
      | ProfileRow
      | undefined;
  }
}
