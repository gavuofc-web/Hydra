import type { Client, Guild } from 'discord.js';
import type { Environment } from '../config/environment.js';
import { commandDefinitions } from '../commands/index.js';
import { logger } from '../utils/logger.js';

const log = logger.child('commands');

/**
 * Remove comandos registrados em servidores que não sejam o servidor-alvo.
 * Mantém o cache e, se possível, completa a lista via API para evitar registros fantasmas.
 */
async function clearGuildCommands(client: Client, keepGuildId?: string): Promise<void> {
  const guildIds = new Set<string>(client.guilds.cache.keys());

  if (typeof client.guilds.fetch === 'function') {
    try {
      const fetched = await client.guilds.fetch();
      if (fetched && typeof fetched.keys === 'function') {
        for (const id of fetched.keys()) guildIds.add(id);
      }
    } catch (error) {
      log.warn('Falha ao listar servidores para limpar comandos locais.', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  for (const guildId of guildIds) {
    if (guildId === keepGuildId) continue;
    let guild: Guild | null = client.guilds.cache.get(guildId) ?? null;
    if (!guild) {
      guild = await client.guilds.fetch(guildId).catch(() => null);
    }
    if (!guild || !guild.commands) continue;
    try {
      await guild.commands.set([]);
    } catch (error) {
      log.warn('Falha ao limpar comandos do servidor.', {
        guildId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

export async function registerCommands(client: Client, env: Environment): Promise<number> {
  if (!client.application) {
    throw new Error('Aplicação do Discord indisponível para registrar comandos.');
  }
  const body = commandDefinitions();

  if (env.GUILD_ID) {
    const guild =
      client.guilds.cache.get(env.GUILD_ID) ?? (await client.guilds.fetch(env.GUILD_ID).catch(() => null));
    if (!guild) {
      throw new Error(`GUILD_ID ${env.GUILD_ID} não está acessível ao bot.`);
    }
    const clearedGlobal = await client.application.commands.set([]);
    log.info('Comandos globais antigos removidos.', { count: clearedGlobal.size });
    const registered = await guild.commands.set(body);
    log.info('Comandos registrados no servidor.', { guildId: env.GUILD_ID, count: registered.size });
    await clearGuildCommands(client, env.GUILD_ID);
    return registered.size;
  }

  const registered = await client.application.commands.set(body);
  log.info('Comandos globais registrados.', { count: registered.size });
  await clearGuildCommands(client);
  return registered.size;
}
