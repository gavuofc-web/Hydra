import { Client, GatewayIntentBits } from 'discord.js';
import type { AppContext } from './app-context.js';
import type { Environment } from './config/environment.js';
import { Database } from './database/database.js';
import { ConfigurationService } from './services/configuration.service.js';
import { LoggingService } from './services/logging.service.js';
import { PermissionsService } from './services/permissions.service.js';
import { StatusService } from './services/status.service.js';
import { AiEngine, createAiEngine } from './ai/engine/ai-engine.js';
import { AiStateRepository } from './ai/engine/ai-state.repository.js';
import { AutomodConfigService } from './modules/automod/automod-config.service.js';
import { ModerationService } from './modules/automod/moderation.service.js';
import { AutomodService } from './modules/automod/automod.service.js';
import { ServerMapperService } from './mapper/server-mapper.service.js';
import { InteractionRouter } from './interactions/router.js';
import { commands } from './commands/index.js';
import type { FetchLike } from './ai/providers/provider.interface.js';
import { logger } from './utils/logger.js';

export interface Runtime {
  ctx: AppContext;
  client: Client;
  router: InteractionRouter;
  ai: AiEngine;
}

export interface RuntimeOptions {
  /** Injetável em testes para simular os provedores de IA. */
  fetchImpl?: FetchLike;
}

export function createContext(env: Environment, options: RuntimeOptions = {}): {
  ctx: AppContext;
  ai: AiEngine;
} {
  const db = new Database(env.DATABASE_PATH);
  const config = new ConfigurationService(db);
  const logs = new LoggingService(db, config);
  const permissions = new PermissionsService(env.adminRoleIds, env.staffRoleIds);

  const aiState = new AiStateRepository(db);
  aiState.syncConfig(env.ai);
  const ai = createAiEngine(env.ai, {
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    onHealthUpdate: (snapshot) => {
      try {
        aiState.saveHealth(snapshot);
      } catch (error) {
        logger.child('ai').warn('Falha ao persistir saúde do provedor.', {
          provider: snapshot.provider,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });

  const automodConfigs = new AutomodConfigService(db);
  const moderation = new ModerationService(automodConfigs, logs);
  const automod = new AutomodService(automodConfigs, moderation, permissions, ai, logs);

  const serverMapper = new ServerMapperService();

  const ctx: AppContext = {
    env,
    db,
    config,
    logs,
    permissions,
    ai,
    aiState,
    automodConfigs,
    automod,
    serverMapper,
  };
  return { ctx, ai };
}

export function createRuntime(env: Environment, options: RuntimeOptions = {}): Runtime {
  const { ctx, ai } = createContext(env, options);
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
  ctx.logs.attachClient(client);
  ctx.status = new StatusService(ctx.db, client);
  const router = new InteractionRouter(ctx, commands);
  return { ctx, client, router, ai };
}
