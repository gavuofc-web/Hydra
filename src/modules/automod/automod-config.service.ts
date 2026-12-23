import {
  AUTOMOD_LIMIT_DEFINITIONS,
  AUTOMOD_MODULES,
  type AutomodLimitKey,
  type AutomodModuleKey,
} from '../../config/constants.js';
import type { Database } from '../../database/database.js';
import { ValidationError } from '../../utils/errors.js';
import type { StoredAutomodRule, ViolationSeverity } from './types.js';

export interface AutomodConfigRow {
  guild_id: string;
  enabled: number;
  anti_spam: number;
  anti_flood: number;
  anti_raid: number;
  anti_link: number;
  anti_invite: number;
  anti_mention: number;
  ai_analysis: number;
  spam_count: number;
  spam_window_seconds: number;
  flood_count: number;
  flood_window_seconds: number;
  mention_limit: number;
  raid_joins: number;
  raid_window_seconds: number;
  raid_min_account_age_days: number;
  log_channel_id: string | null;
  updated_at: string;
}

export interface AutomodViolationRecord {
  id: number;
  guild_id: string;
  user_id: string;
  channel_id: string | null;
  rule: string;
  action: string;
  severity: ViolationSeverity;
  message_excerpt: string | null;
  metadata_json: string | null;
  created_at: string;
}

export interface RecordViolationInput {
  guildId: string;
  userId: string;
  channelId?: string | null;
  rule: StoredAutomodRule;
  action: string;
  severity: ViolationSeverity;
  messageExcerpt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AutomodStats {
  total: number;
  today: number;
  last24h: number;
  byRule: Array<{ rule: string; count: number }>;
  byAction: Array<{ action: string; count: number }>;
  topUsers: Array<{ userId: string; count: number }>;
}

const LIMIT_BY_KEY = new Map(AUTOMOD_LIMIT_DEFINITIONS.map((definition) => [definition.key, definition]));

export class AutomodConfigService {
  constructor(private readonly db: Database) {}

  ensure(guildId: string): void {
    this.db.connection
      .prepare('INSERT OR IGNORE INTO automod_configs (guild_id, updated_at) VALUES (?, ?)')
      .run(guildId, new Date().toISOString());
  }

  get(guildId: string): AutomodConfigRow {
    this.ensure(guildId);
    return this.db.connection.prepare('SELECT * FROM automod_configs WHERE guild_id = ?').get(guildId) as AutomodConfigRow;
  }

  setEnabled(guildId: string, enabled: boolean): AutomodConfigRow {
    this.ensure(guildId);
    this.db.connection
      .prepare('UPDATE automod_configs SET enabled = ?, updated_at = ? WHERE guild_id = ?')
      .run(enabled ? 1 : 0, new Date().toISOString(), guildId);
    return this.get(guildId);
  }

  setModule(guildId: string, module: AutomodModuleKey, enabled: boolean): AutomodConfigRow {
    if (!AUTOMOD_MODULES.includes(module)) {
      throw new ValidationError('Módulo de Automod inválido.', 'Módulo de Automod desconhecido.');
    }
    this.ensure(guildId);
    // O nome da coluna vem exclusivamente da lista fixa AUTOMOD_MODULES.
    this.db.connection
      .prepare(`UPDATE automod_configs SET ${module} = ?, updated_at = ? WHERE guild_id = ?`)
      .run(enabled ? 1 : 0, new Date().toISOString(), guildId);
    return this.get(guildId);
  }

  updateLimit(guildId: string, key: AutomodLimitKey, value: number): AutomodConfigRow {
    const definition = LIMIT_BY_KEY.get(key);
    if (!definition) throw new ValidationError('Limite de Automod inválido.', 'Limite de Automod desconhecido.');
    if (!Number.isInteger(value) || value < definition.min || value > definition.max) {
      throw new ValidationError(
        `Valor fora do intervalo para ${key}: ${definition.min}–${definition.max}.`,
        `O limite "${definition.label}" deve estar entre ${definition.min} e ${definition.max} ${definition.unit}.`,
      );
    }
    this.ensure(guildId);
    // A coluna vem exclusivamente de AUTOMOD_LIMIT_DEFINITIONS.
    this.db.connection
      .prepare(`UPDATE automod_configs SET ${definition.key} = ?, updated_at = ? WHERE guild_id = ?`)
      .run(value, new Date().toISOString(), guildId);
    return this.get(guildId);
  }

  setLogChannel(guildId: string, channelId: string | null): AutomodConfigRow {
    this.ensure(guildId);
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.connection
        .prepare('UPDATE automod_configs SET log_channel_id = ?, updated_at = ? WHERE guild_id = ?')
        .run(channelId, now, guildId);
      if (channelId) {
        this.db.connection
          .prepare(
            `INSERT INTO guild_settings (guild_id, key, value, updated_at)
             VALUES (?, 'log_channel_id', ?, ?)
             ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
          .run(guildId, channelId, now);
      } else {
        this.db.connection
          .prepare("DELETE FROM guild_settings WHERE guild_id = ? AND key = 'log_channel_id'")
          .run(guildId);
      }
    });
    return this.get(guildId);
  }

  isModuleEnabled(config: AutomodConfigRow, module: AutomodModuleKey): boolean {
    return config.enabled === 1 && config[module] === 1;
  }

  recordViolation(input: RecordViolationInput): number {
    const result = this.db.connection
      .prepare(
        `INSERT INTO automod_violations
           (guild_id, user_id, channel_id, rule, action, severity, message_excerpt, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.guildId,
        input.userId,
        input.channelId ?? null,
        input.rule,
        input.action,
        input.severity,
        input.messageExcerpt?.slice(0, 300) ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        new Date().toISOString(),
      );
    return Number(result.lastInsertRowid);
  }

  countViolationsSince(guildId: string, userId: string, sinceIso: string): number {
    const row = this.db.connection
      .prepare('SELECT COUNT(*) AS total FROM automod_violations WHERE guild_id = ? AND user_id = ? AND created_at >= ?')
      .get(guildId, userId, sinceIso) as { total: number };
    return row.total;
  }

  /** Conta apenas infrações de regras determinísticas de mensagem, para escalonar punições. */
  countMessageViolationsSince(guildId: string, userId: string, sinceIso: string): number {
    const row = this.db.connection
      .prepare(
        `SELECT COUNT(*) AS total FROM automod_violations
         WHERE guild_id = ? AND user_id = ? AND created_at >= ?
           AND rule IN ('anti_spam', 'anti_flood', 'anti_link', 'anti_invite', 'anti_mention')`,
      )
      .get(guildId, userId, sinceIso) as { total: number };
    return row.total;
  }

  listViolations(guildId: string, limit = 10): AutomodViolationRecord[] {
    return this.db.connection
      .prepare('SELECT * FROM automod_violations WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, Math.min(Math.max(limit, 1), 100)) as AutomodViolationRecord[];
  }

  getStats(guildId: string): AutomodStats {
    const db = this.db.connection;
    const total = (db.prepare('SELECT COUNT(*) AS total FROM automod_violations WHERE guild_id = ?').get(guildId) as { total: number }).total;
    const today = (
      db
        .prepare("SELECT COUNT(*) AS total FROM automod_violations WHERE guild_id = ? AND date(created_at) = date('now')")
        .get(guildId) as { total: number }
    ).total;
    const last24h = (
      db
        .prepare(
          "SELECT COUNT(*) AS total FROM automod_violations WHERE guild_id = ? AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')",
        )
        .get(guildId) as { total: number }
    ).total;
    const byRule = db
      .prepare('SELECT rule, COUNT(*) AS count FROM automod_violations WHERE guild_id = ? GROUP BY rule ORDER BY count DESC')
      .all(guildId) as Array<{ rule: string; count: number }>;
    const byAction = db
      .prepare('SELECT action, COUNT(*) AS count FROM automod_violations WHERE guild_id = ? GROUP BY action ORDER BY count DESC')
      .all(guildId) as Array<{ action: string; count: number }>;
    const topUsers = db
      .prepare(
        'SELECT user_id AS userId, COUNT(*) AS count FROM automod_violations WHERE guild_id = ? GROUP BY user_id ORDER BY count DESC LIMIT 5',
      )
      .all(guildId) as Array<{ userId: string; count: number }>;
    return { total, today, last24h, byRule, byAction, topUsers };
  }
}
