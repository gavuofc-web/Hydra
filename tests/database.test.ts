import { describe, expect, it } from 'vitest';
import { Database } from '../src/database/database.js';

describe('Database e migrations', () => {
  it('aplica migrations e é idempotente ao rodar novamente', () => {
    const db = new Database(':memory:');
    const versions = db.connection.prepare('SELECT version, name FROM schema_migrations').all() as Array<{
      version: number;
      name: string;
    }>;
    expect(versions).toEqual([
      { version: 1, name: 'initial_schema' },
      { version: 2, name: 'service_visibility' },
      { version: 3, name: 'service_availability' },
      { version: 4, name: 'ticket_close_tracking' },
    ]);

    const serviceColumns = db.connection.prepare('PRAGMA table_info(services)').all() as Array<{ name: string }>;
    expect(serviceColumns.map((column) => column.name)).toContain('is_visible');
    expect(serviceColumns.map((column) => column.name)).toContain('available_for_purchase');

    const ticketColumns = db.connection.prepare('PRAGMA table_info(tickets)').all() as Array<{ name: string }>;
    expect(ticketColumns.map((column) => column.name)).toContain('closed_by');
    expect(ticketColumns.map((column) => column.name)).toContain('attended_by');

    db.migrate();
    const after = db.connection.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get() as { total: number };
    expect(after.total).toBe(4);

    const tables = db.connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);
    for (const table of [
      'guild_settings',
      'clients',
      'services',
      'tickets',
      'orders',
      'order_history',
      'payments',
      'automod_configs',
      'automod_violations',
      'system_logs',
      'ai_providers',
      'ai_profiles',
    ]) {
      expect(names).toContain(table);
    }
    db.close();
  });

  it('faz rollback de transações com erro', () => {
    const db = new Database(':memory:');
    const now = new Date().toISOString();
    expect(() =>
      db.transaction(() => {
        db.connection
          .prepare(
            'INSERT INTO guild_settings (guild_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
          )
          .run('g1', 'rollback-test', 'valor', now);
        throw new Error('falha proposital');
      }),
    ).toThrow('falha proposital');
    const row = db.connection
      .prepare('SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?')
      .get('g1', 'rollback-test');
    expect(row).toBeUndefined();
    db.close();
  });

  it('garante índice único de ticket aberto por cliente', () => {
    const db = new Database(':memory:');
    const now = new Date().toISOString();
    db.connection
      .prepare('INSERT INTO tickets (guild_id, channel_id, owner_user_id, status, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('g1', 'c1', 'u1', 'aberto', now);
    expect(() =>
      db.connection
        .prepare('INSERT INTO tickets (guild_id, channel_id, owner_user_id, status, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('g1', 'c2', 'u1', 'aberto', now),
    ).toThrow();
    db.close();
  });
});
