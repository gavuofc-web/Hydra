import type { Migration } from './001_initial.js';

export const botStatusMigration: Migration = {
  version: 5,
  name: 'bot_status_settings',
  sql: `
    CREATE TABLE IF NOT EXISTS bot_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `,
};
