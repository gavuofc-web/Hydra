import type { Migration } from './001_initial.js';

export const serviceVisibilityMigration: Migration = {
  version: 2,
  name: 'service_visibility',
  sql: `
    ALTER TABLE services
      ADD COLUMN is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1));
    UPDATE services SET is_visible = active;
  `,
};
