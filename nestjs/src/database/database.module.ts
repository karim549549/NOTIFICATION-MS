import { DrizzleModule } from '@nestjs/drizzle';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { AppConfig } from '../config/configuration';
import { poolOptions } from './pool-options';

@Global()
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        db: drizzle({
          connection: poolOptions(
            config.getOrThrow<AppConfig['database']>('database'),
          ),
        }),
      }),
    }),
  ],
  providers: [TransactionManager],
  exports: [TransactionManager],
})
export class DatabaseModule {}
