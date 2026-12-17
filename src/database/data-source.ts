import { DataSource } from 'typeorm';
import { buildConfig } from '../config/configuration';
import { parseEnv } from '../config/env.schema';
import { NotificationRequest } from '../notifications/entities/notification-request.entity';
import { OutboundBatch } from '../delivery/entities/outbound-batch.entity';
import { NotificationGroup } from '../platform/entities/notification-group.entity';
import { PlatformNotificationArchive } from '../platform/entities/platform-notification-archive.entity';
import { PlatformNotification } from '../platform/entities/platform-notification.entity';
import { NotificationPreference } from '../preferences/entities/notification-preference.entity';

try {
  process.loadEnvFile();
} catch {}

const { database } = buildConfig(parseEnv(process.env));

export default new DataSource({
  type: 'postgres',
  host: database.host,
  port: database.port,
  username: database.username,
  password: database.password,
  database: database.name,
  ssl: database.ssl,
  entities: [
    NotificationRequest,
    NotificationGroup,
    PlatformNotification,
    PlatformNotificationArchive,
    OutboundBatch,
    NotificationPreference,
  ],
  migrations: [`${__dirname}/migrations/*.{js,ts}`],
});
