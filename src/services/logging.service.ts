import { ContainerBuilder, TextDisplayBuilder, type Client, type SendableChannels } from 'discord.js';
import { COLORS, V2_FLAGS } from '../config/constants.js';
import type { Database } from '../database/database.js';
import { logger } from '../utils/logger.js';
import { truncate } from '../utils/format.js';
import { ConfigurationService } from './configuration.service.js';

export type LogLevelName = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntryInput {
  guildId: string | null;
  category: string;
  level?: LogLevelName;
  actorId?: string | null;
  targetId?: string | null;
  message: string;
  metadata?: Record<string, unknown>;
}

interface LogRow {
  id: number;
  guild_id: string | null;
  category: string;
  level: LogLevelName;
  actor_id: string | null;
  target_id: string | null;
  message: string;
  metadata_json: string | null;
  created_at: string;
}

export class LoggingService {
  private client: Client | null = null;
  private readonly logWriter = logger.child('logs');

  constructor(
    private readonly db: Database,
    private readonly config: ConfigurationService,
  ) {}

  attachClient(client: Client): void {
    this.client = client;
  }

  /**
   * Registra no SQLite e, se houver canal de logs configurado, envia uma mensagem
   * Components V2 para o canal. Falhas de envio nunca interrompem o fluxo principal.
   */
  log(entry: LogEntryInput): void {
    const level = entry.level ?? 'info';
    const createdAt = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO system_logs (guild_id, category, level, actor_id, target_id, message, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.guildId,
        entry.category,
        level,
        entry.actorId ?? null,
        entry.targetId ?? null,
        entry.message,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
        createdAt,
      );

    const child = this.logWriter.child(entry.category);
    child[level](entry.message, {
      guildId: entry.guildId,
      actorId: entry.actorId,
      targetId: entry.targetId,
      ...(entry.metadata ?? {}),
    });

    if (entry.guildId) {
      const accent = level === 'error' ? COLORS.danger : level === 'warn' ? COLORS.warning : COLORS.neutral;
      const icon = level === 'error' ? '⛔' : level === 'warn' ? '⚠️' : '📋';
      void this.notifyGuildLog(entry.guildId, `${icon} **${entry.category}**\n${entry.message}`, accent);
    }
  }

  async notifyGuildLog(guildId: string, content: string, accentColor: number = COLORS.neutral): Promise<void> {
    const channelId = this.config.getLogChannelId(guildId);
    if (!channelId || !this.client) return;
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !this.isSendableChannel(channel)) return;
      const container = new ContainerBuilder()
        .setAccentColor(accentColor)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(truncate(content, 3_800)));
      await channel.send({ components: [container], flags: V2_FLAGS, allowedMentions: { parse: [] } });
    } catch (error) {
      this.logWriter.warn('Não foi possível enviar mensagem ao canal de logs.', {
        guildId,
        channelId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private isSendableChannel(channel: { isSendable?: () => boolean }): channel is SendableChannels {
    return typeof channel.isSendable === 'function' && channel.isSendable();
  }

  recent(guildId: string, limit = 20): LogRow[] {
    return this.db.connection
      .prepare('SELECT * FROM system_logs WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, Math.min(Math.max(limit, 1), 100)) as LogRow[];
  }
}
