#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/8ccfcc6cb73f337affca87a1fc929672a77a5b9f9c098db9e234f16606074750/contract';
import startContract from '../../snapshots/8ccfcc6cb73f337affca87a1fc929672a77a5b9f9c098db9e234f16606074750/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a196a0134bd24ffd000db278a027ecfac7dcaf5c7adf87fc8c17f020c500ff60/contract';
import endContract from '../../snapshots/a196a0134bd24ffd000db278a027ecfac7dcaf5c7adf87fc8c17f020c500ff60/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'OutboxEvent',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('nextCheck', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'ReviewRun',
        columns: [
          col('base', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('head', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('number', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('repositoryId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'WebhookDelivery',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('event', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('installationId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('receivedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OutboxEvent',
        index: 'OutboxEvent_status_nextCheck_idx_e6e20937',
        columns: ['status', 'nextCheck'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ReviewRun',
        index: 'ReviewRun_repositoryId_number_updatedAt_idx_978a4d08',
        columns: ['repositoryId', 'number', 'updatedAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OutboxEvent',
        foreignKey: {
          name: 'OutboxEvent_id_fkey',
          columns: ['id'],
          references: { schema: 'public', table: 'WebhookDelivery', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ReviewRun',
        foreignKey: {
          name: 'ReviewRun_id_fkey',
          columns: ['id'],
          references: { schema: 'public', table: 'WebhookDelivery', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
