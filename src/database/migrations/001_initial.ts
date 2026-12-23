import { INITIAL_SCHEMA_SQL } from '../schema.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const initialMigration: Migration = {
  version: 1,
  name: 'initial_schema',
  sql: INITIAL_SCHEMA_SQL,
};
