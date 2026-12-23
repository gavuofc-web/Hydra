import type { Migration } from './001_initial.js';

export const serviceAvailabilityMigration: Migration = {
  version: 3,
  name: 'service_availability',
  sql: `
    ALTER TABLE services
      ADD COLUMN available_for_purchase INTEGER NOT NULL DEFAULT 1 CHECK (available_for_purchase IN (0, 1));
    UPDATE services SET available_for_purchase = active;
  `,
};
