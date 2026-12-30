#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/948fe7580e6c1d4d9fa46553dd2122eeb237e3b1f729f4b0d490cfb9cd56a151/contract';
import endContract from '../../snapshots/948fe7580e6c1d4d9fa46553dd2122eeb237e3b1f729f4b0d490cfb9cd56a151/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a196a0134bd24ffd000db278a027ecfac7dcaf5c7adf87fc8c17f020c500ff60/contract';
import startContract from '../../snapshots/a196a0134bd24ffd000db278a027ecfac7dcaf5c7adf87fc8c17f020c500ff60/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('author', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('coverage', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('title', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
