import BetterSqlite3 from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { migrations, type Migration } from './migrations/index.js';

export class Database {
  readonly connection: BetterSqlite3.Database;

  constructor(path: string) {
    if (path !== ':memory:') {
      const absolute = resolve(path);
      mkdirSync(dirname(absolute), { recursive: true });
      this.connection = new BetterSqlite3(absolute);
      this.connection.pragma('journal_mode = WAL');
    } else {
      this.connection = new BetterSqlite3(':memory:');
    }
    this.connection.pragma('foreign_keys = ON');
    this.connection.pragma('busy_timeout = 5000');
    this.migrate();
  }

  migrate(): void {
    this.connection.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    const appliedRows = this.connection.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((row) => row.version));
    const pending = migrations.filter((migration) => !applied.has(migration.version));
    for (const migration of pending) {
      this.applyMigration(migration);
    }
  }

  private applyMigration(migration: Migration): void {
    const run = this.connection.transaction(() => {
      this.connection.exec(migration.sql);
      this.connection
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, new Date().toISOString());
    });
    run();
  }

  transaction<T>(fn: () => T): T {
    return this.connection.transaction(fn)();
  }

  close(): void {
    if (this.connection.open) this.connection.close();
  }
}
