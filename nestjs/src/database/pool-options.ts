import { AppConfig } from '../config/configuration';

export function poolOptions(database: AppConfig['database']) {
  return {
    host: database.host,
    port: database.port,
    user: database.username,
    password: database.password,
    database: database.name,
    ssl: database.ssl,
    max: database.poolMax,
    statement_timeout: database.statementTimeoutMs,
  };
}
