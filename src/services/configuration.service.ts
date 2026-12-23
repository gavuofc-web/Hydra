export const SETTING_KEYS = {
  logChannelId: 'log_channel_id',
} as const;

export class ConfigurationService {
  constructor(private readonly db: import('../database/database.js').Database) {}

  get(guildId: string, key: string): string | null {
    const row = this.db.connection
      .prepare('SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?')
      .get(guildId, key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  set(guildId: string, key: string, value: string | null): void {
    if (value === null || value === '') {
      this.db.connection.prepare('DELETE FROM guild_settings WHERE guild_id = ? AND key = ?').run(guildId, key);
      return;
    }
    this.db.connection
      .prepare(
        `INSERT INTO guild_settings (guild_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(guildId, key, value, new Date().toISOString());
  }

  getJson<T>(guildId: string, key: string, fallback: T): T {
    const raw = this.get(guildId, key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  setJson(guildId: string, key: string, value: unknown): void {
    this.set(guildId, key, JSON.stringify(value));
  }

  getLogChannelId(guildId: string): string | null {
    return this.get(guildId, SETTING_KEYS.logChannelId);
  }

  setLogChannelId(guildId: string, channelId: string | null): void {
    this.set(guildId, SETTING_KEYS.logChannelId, channelId);
  }
}
