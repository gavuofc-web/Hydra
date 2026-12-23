import 'dotenv/config';
import { createRuntime } from './app.js';
import { describeEnvironment, loadEnvironment } from './config/environment.js';
import { registerEvents } from './events/index.js';
import { logger, registerSecret, setLogLevel } from './utils/logger.js';

async function main(): Promise<void> {
  const env = loadEnvironment();
  setLogLevel(env.LOG_LEVEL);
  registerSecret(env.DISCORD_TOKEN);
  registerSecret(env.GEMINI_API_KEY);

  logger.info('Iniciando VELTRI BOT.', describeEnvironment(env));
  const runtime = createRuntime(env);
  registerEvents(runtime.client, runtime.ctx, runtime.router);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Encerrando VELTRI BOT.', { signal });
    try {
      await runtime.client.destroy();
    } catch (error) {
      logger.warn('Falha ao encerrar cliente Discord.', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    try {
      runtime.ctx.db.close();
    } catch (error) {
      logger.warn('Falha ao fechar banco SQLite.', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error('Promise rejeitada sem tratamento.', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });
  process.on('uncaughtException', (error) => {
    logger.error('Exceção não capturada.', { error: error.message, stack: error.stack });
  });

  await runtime.client.login(env.DISCORD_TOKEN);
}

main().catch((error) => {
  logger.error('Falha fatal ao iniciar o VELTRI BOT.', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
