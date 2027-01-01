#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/471bf311959565f0b372864689eac5c123a4221d61c65e2979f2fc59ab08cc8f/contract';
import startContract from '../../snapshots/471bf311959565f0b372864689eac5c123a4221d61c65e2979f2fc59ab08cc8f/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a5dea9e97c43e24e4165c99e7dbe313a393e65e03721938a1f1ee1c6231652c2/contract';
import endContract from '../../snapshots/a5dea9e97c43e24e4165c99e7dbe313a393e65e03721938a1f1ee1c6231652c2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'AiKey',
        column: col('complexModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
