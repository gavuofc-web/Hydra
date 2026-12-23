import { Client, ChannelType, type TextChannel } from 'discord.js';
import { Database } from '../database/database.js';
import { logger } from '../utils/logger.js';

const log = logger.child('status');

/** Canal fixo onde a mensagem de status do bot é publicada/atualizada. */
export const STATUS_CHANNEL_ID = '1585410402861457512';

const STATUS_SETTING_KEY = 'status_message_id';
const BRAZIL_TIME_ZONE = 'America/Sao_Paulo';
const BRAZIL_LOCALE = 'pt-BR';

const dateTimeFormatter = new Intl.DateTimeFormat(BRAZIL_LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: BRAZIL_TIME_ZONE,
});

/**
 * Publica (ou atualiza) a mensagem de status do bot no canal do Discord.
 *
 * - Primeira inicialização: envia uma nova mensagem e salva o ID.
 * - Reinicializações: edita a mensagem anterior usando o ID salvo.
 * - Se a mensagem anterior foi apagada: envia uma nova e atualiza o ID.
 *
 * Erros de rede/API são registrados, mas não derrubam o processo.
 */
export class StatusService {
  constructor(
    private readonly db: Database,
    private readonly client: Client,
  ) {}

  async publish(): Promise<void> {
    const startedAt = new Date();
    const timestampUnix = Math.floor(startedAt.getTime() / 1000);
    const content = this.buildContent(startedAt, timestampUnix);

    try {
      const storedMessageId = this.getStoredMessageId();

      if (storedMessageId) {
        const edited = await this.tryEdit(storedMessageId, content);
        if (edited) {
          log.info('Mensagem de status atualizada.', {
            channelId: STATUS_CHANNEL_ID,
            messageId: storedMessageId,
          });
          return;
        }
        // Mensagem anterior não existe mais (foi apagada): publica uma nova.
        this.setStoredMessageId(null);
      }

      const message = await this.sendNew(content);
      this.setStoredMessageId(message.id);
      log.info('Mensagem de status publicada.', {
        channelId: STATUS_CHANNEL_ID,
        messageId: message.id,
      });
    } catch (error) {
      log.error('Falha ao publicar ou atualizar mensagem de status.', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private buildContent(startedAt: Date, timestampUnix: number): string {
    const formattedDate = this.formatDateTime(startedAt);
    const elapsed = this.formatElapsed(startedAt);
    return `🟢 Bot online desde ${formattedDate} (há ${elapsed})\n-# Timestamp: ${timestampUnix}`;
  }

  private formatDateTime(startedAt: Date): string {
    const parts = dateTimeFormatter.formatToParts(startedAt);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('weekday')}, ${part('day')} de ${part('month')} de ${part('year')} ${part('hour')}:${part('minute')}`;
  }

  private formatElapsed(startedAt: Date): string {
    const diffMs = Date.now() - startedAt.getTime();
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return 'poucos segundos';
    if (minutes < 60) return `${minutes} minutos`;
    const hours = Math.floor(diffMs / 3_600_000);
    if (hours < 24) return `${hours} horas`;
    const days = Math.floor(diffMs / 86_400_000);
    return `${days} dias`;
  }

  private async tryEdit(messageId: string, content: string): Promise<boolean> {
    const channel = await this.resolveTextChannel();
    if (!channel) return false;

    try {
      const message = await channel.messages.fetch(messageId);
      await message.edit(content);
      return true;
    } catch (error) {
      const discordError = error as { code?: number; status?: number };
      // 10008 = Unknown Message (mensagem apagada); 404 = Not Found
      if (discordError.code === 10008 || discordError.status === 404) return false;
      throw error;
    }
  }

  private async sendNew(content: string): Promise<{ id: string }> {
    const channel = await this.resolveTextChannel();
    if (!channel) {
      throw new Error(`Canal de status ${STATUS_CHANNEL_ID} não encontrado ou não é um canal de texto.`);
    }
    const message = await channel.send(content);
    return { id: message.id };
  }

  private async resolveTextChannel(): Promise<TextChannel | null> {
    try {
      const channel = await this.client.channels.fetch(STATUS_CHANNEL_ID);
      if (!channel) return null;
      if (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildNews) {
        return channel as TextChannel;
      }
      return null;
    } catch {
      return null;
    }
  }

  private getStoredMessageId(): string | null {
    const row = this.db.connection
      .prepare('SELECT value FROM bot_settings WHERE key = ?')
      .get(STATUS_SETTING_KEY) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setStoredMessageId(messageId: string | null): void {
    if (!messageId) {
      this.db.connection.prepare('DELETE FROM bot_settings WHERE key = ?').run(STATUS_SETTING_KEY);
      return;
    }
    this.db.connection
      .prepare(
        `INSERT INTO bot_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(STATUS_SETTING_KEY, messageId, new Date().toISOString());
  }
}
