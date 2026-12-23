import { initialMigration, type Migration } from './001_initial.js';
import { serviceVisibilityMigration } from './002_service_visibility.js';
import { serviceAvailabilityMigration } from './003_service_availability.js';
import { ticketCloseTrackingMigration } from './004_ticket_close_tracking.js';

export type { Migration } from './001_initial.js';

export const migrations: readonly Migration[] = [
  initialMigration,
  serviceVisibilityMigration,
  serviceAvailabilityMigration,
  ticketCloseTrackingMigration,
];
