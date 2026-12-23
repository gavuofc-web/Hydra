import { Events, type Client } from 'discord.js';
import type { AppContext } from '../app-context.js';
import type { InteractionRouter } from '../interactions/router.js';
import { logger } from '../utils/logger.js';
import { registerCommands } from './register-commands.js';

const log = logger.child('events');

function errorDetails(error: unknown): Record<string, unknown> {
  return { error: error instanceof Error ? error.message : String(error) };
}

export function registerEvents(client: Client, ctx: AppContext, router: InteractionRouter): void {
  client.once(Events.ClientReady, async (readyClient) => {
    log.info('Bot conectado ao Discord.', {
      user: readyClient.user.tag,
      userId: readyClient.user.id,
      guilds: readyClient.guilds.cache.size,
    });
    void registerCommands(readyClient, ctx.env).catch((error) => {
      log.error('Falha ao registrar comandos de barra.', errorDetails(error));
    });
    if (ctx.status) {
      void ctx.status.publish().catch((error) => {
        log.error('Falha ao publicar mensagem de status.', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  });

  client.on(Events.InteractionCreate, (interaction) => {
    void router.handle(interaction);
  });

  client.on(Events.MessageCreate, (message) => {
    if (!message.guild || message.author.bot) return;
    void ctx.automod.handleMessage(message).catch((error) => {
      log.error('Erro ao processar mensagem no Automod.', {
        ...errorDetails(error),
        guildId: message.guildId,
        messageId: message.id,
      });
    });
  });

  client.on(Events.GuildMemberAdd, (member) => {
    void ctx.automod
      .handleMemberJoin(member)
      .then((result) => {
        if (result) {
          ctx.logs.log({
            guildId: member.guild.id,
            category: 'automod',
            level: 'warn',
            actorId: null,
            targetId: member.id,
            message: `Anti-raid aplicou: ${result.action}.`,
          });
        }
      })
      .catch((error) => {
        log.error('Erro ao processar entrada de membro no anti-raid.', {
          ...errorDetails(error),
          guildId: member.guild.id,
          userId: member.id,
        });
      });
  });

  client.on(Events.Warn, (message) => {
    log.warn('Aviso do gateway do Discord.', { message });
  });

  client.on(Events.Error, (error) => {
    log.error('Erro do cliente Discord.', errorDetails(error));
  });
}
