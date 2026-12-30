#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2e3ecf1c4d231b0769d5489a8626f8a2551805b030ed20c10922baf3f66b2e8d/contract';
import endContract from '../../snapshots/2e3ecf1c4d231b0769d5489a8626f8a2551805b030ed20c10922baf3f66b2e8d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b8ecf6d81d3211d12df2ca44cc0fee5c6c2479e1b3e7132ffee18417ef550175/contract';
import startContract from '../../snapshots/b8ecf6d81d3211d12df2ca44cc0fee5c6c2479e1b3e7132ffee18417ef550175/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'ReviewSetting',
        columns: [
          col('confidence', 'float8', { notNull: true, codecRef: { codecId: 'pg/float8@1' } }),
          col('drafts', 'bool', { notNull: true, codecRef: { codecId: 'pg/bool@1' } }),
          col('enabled', 'bool', { notNull: true, codecRef: { codecId: 'pg/bool@1' } }),
          col('gifs', 'bool', { notNull: true, codecRef: { codecId: 'pg/bool@1' } }),
          col('installationId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('repositoryId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['repositoryId'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('analysis', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
