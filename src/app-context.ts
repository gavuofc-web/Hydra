import type { Environment } from './config/environment.js';
import type { Database } from './database/database.js';
import type { ConfigurationService } from './services/configuration.service.js';
import type { LoggingService } from './services/logging.service.js';
import type { PermissionsService } from './services/permissions.service.js';
import type { AiEngine } from './ai/engine/ai-engine.js';
import type { AiStateRepository } from './ai/engine/ai-state.repository.js';
import type { AutomodConfigService } from './modules/automod/automod-config.service.js';
import type { AutomodService } from './modules/automod/automod.service.js';
import type { ServerMapperService } from './mapper/server-mapper.service.js';
import type { StatusService } from './services/status.service.js';

export interface AppContext {
  env: Environment;
  db: Database;
  config: ConfigurationService;
  logs: LoggingService;
  permissions: PermissionsService;
  ai: AiEngine;
  aiState: AiStateRepository;
  automodConfigs: AutomodConfigService;
  automod: AutomodService;
  serverMapper: ServerMapperService;
  status?: StatusService;
}
