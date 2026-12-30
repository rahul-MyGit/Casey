#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2e3ecf1c4d231b0769d5489a8626f8a2551805b030ed20c10922baf3f66b2e8d/contract';
import startContract from '../../snapshots/2e3ecf1c4d231b0769d5489a8626f8a2551805b030ed20c10922baf3f66b2e8d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/471bf311959565f0b372864689eac5c123a4221d61c65e2979f2fc59ab08cc8f/contract';
import endContract from '../../snapshots/471bf311959565f0b372864689eac5c123a4221d61c65e2979f2fc59ab08cc8f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ReviewRun',
        column: col('receipt', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
