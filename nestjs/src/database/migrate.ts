import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';
import { buildConfig } from '../config/configuration';
import { parseEnv } from '../config/env.schema';
import { poolOptions } from './pool-options';

async function run(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {}

  const { database } = buildConfig(parseEnv(process.env));
  const db = drizzle({ connection: poolOptions(database) });
  try {
    await migrate(db, {
      migrationsFolder: join(__dirname, '..', '..', 'drizzle'),
    });
  } finally {
    await db.$client.end();
  }
}

void run();
