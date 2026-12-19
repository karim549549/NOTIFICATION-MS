import { InjectDrizzle } from '@nestjs/drizzle';
import { Injectable } from '@nestjs/common';
import type { Database, Transaction } from '../../database/database.types';

@Injectable()
export class TransactionManager {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }
}
