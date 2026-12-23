import type { Migration } from './001_initial.js';

export const ticketCloseTrackingMigration: Migration = {
  version: 4,
  name: 'ticket_close_tracking',
  sql: `
    ALTER TABLE tickets
      ADD COLUMN closed_by TEXT;
    ALTER TABLE tickets
      ADD COLUMN attended_by TEXT;
  `,
};
