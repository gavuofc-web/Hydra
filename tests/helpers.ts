import { loadEnvironment, type Environment } from '../src/config/environment.js';
import { Database } from '../src/database/database.js';
import { ConfigurationService } from '../src/services/configuration.service.js';
import { LoggingService } from '../src/services/logging.service.js';
import { PermissionsService } from '../src/services/permissions.service.js';
import { AutomodConfigService } from '../src/modules/automod/automod-config.service.js';
import { ModerationService } from '../src/modules/automod/moderation.service.js';

export const BASE_ENV: NodeJS.ProcessEnv = {
  DISCORD_TOKEN: 'test-token-1234567890',
  CLIENT_ID: '123456789012345678',
  DATABASE_PATH: ':memory:',
  LOG_LEVEL: 'silent',
};

export function testEnv(overrides: NodeJS.ProcessEnv = {}): Environment {
  return loadEnvironment({ ...BASE_ENV, ...overrides });
}

export interface TestServices {
  db: Database;
  config: ConfigurationService;
  logs: LoggingService;
  permissions: PermissionsService;
  automodConfigs: AutomodConfigService;
  moderation: ModerationService;
  close(): void;
}

export function createTestServices(options: { adminRoleIds?: string[]; staffRoleIds?: string[] } = {}): TestServices {
  const db = new Database(':memory:');
  const config = new ConfigurationService(db);
  const logs = new LoggingService(db, config);
  const permissions = new PermissionsService(
    options.adminRoleIds ?? ['role-admin'],
    options.staffRoleIds ?? ['role-staff'],
  );
  const automodConfigs = new AutomodConfigService(db);
  const moderation = new ModerationService(automodConfigs, logs);
  return {
    db,
    config,
    logs,
    permissions,
    automodConfigs,
    moderation,
    close: () => db.close(),
  };
}
