#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/644e522ec4d9bb5df8306e3a4a789beea2ab97bb0e7b7da2838ed69dbcc86dd8/contract';
import endContract from '../../snapshots/644e522ec4d9bb5df8306e3a4a789beea2ab97bb0e7b7da2838ed69dbcc86dd8/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a5dea9e97c43e24e4165c99e7dbe313a393e65e03721938a1f1ee1c6231652c2/contract';
import startContract from '../../snapshots/a5dea9e97c43e24e4165c99e7dbe313a393e65e03721938a1f1ee1c6231652c2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('checkpoint', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'ModelCall',
        index: 'ModelCall_runId_idx_a6016437',
        columns: ['runId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
