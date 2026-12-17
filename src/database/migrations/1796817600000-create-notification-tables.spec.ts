import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  createSqlTestSource,
  clearSqlTestSource,
  seedRequest,
} from '../../testing/sql-test-source';

describe('CreateNotificationTables1796817600000 (Postgres)', () => {
  let source: DataSource;
  beforeAll(async () => {
    source = await createSqlTestSource();
  }, 30000);
  beforeEach(() => clearSqlTestSource(source));
  afterAll(async () => {
    await source?.destroy();
  });

  it('creates all tables, index predicates and null-aware unique scopes', async () => {
    const tables: { tablename: string }[] = await source.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations' ORDER BY tablename",
    );
    expect(tables.map((row) => row.tablename)).toEqual([
      'notification_group',
      'notification_preference',
      'notification_request',
      'outbound_batch',
      'platform_notification',
      'platform_notification_archive',
    ]);
    const indexes: { indexname: string; indexdef: string }[] =
      await source.query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'",
      );
    const byName = new Map(indexes.map((row) => [row.indexname, row.indexdef]));
    expect(byName.get('uq_notification_preference_scope')).toContain(
      'NULLS NOT DISTINCT',
    );
    for (const suffix of ['', '_category', '_company']) {
      expect(byName.get(`idx_platform_notification_unread${suffix}`)).toContain(
        'read_at IS NULL',
      );
      expect(byName.get(`idx_platform_notification_read${suffix}`)).toContain(
        'read_at IS NOT NULL',
      );
    }
    expect(byName.get('idx_outbound_batch_due')).toContain("'pending'");
    expect(byName.get('idx_outbound_batch_lease')).toContain("'sending'");
    expect(byName.get('idx_notification_preference_disabled')).toContain(
      'enabled = false',
    );
  });

  it.each([
    [
      "INSERT INTO notification_request (message_id, audience, key, priority, occurred_at) VALUES ($1, 'invalid', 'key', 1, now())",
      'ck_notification_request_audience',
    ],
    [
      "INSERT INTO notification_preference (user_id, category, channel, enabled) VALUES ($1, 'events', 'email', false)",
      'ck_notification_preference_scope',
    ],
    [
      "INSERT INTO notification_preference (user_id, category, notification_key, channel, enabled) VALUES ($1, 'events', 'key', 'sms', false)",
      'ck_notification_preference_channel',
    ],
  ])('enforces constraint %s / %s', async (sql, constraint) => {
    await expect(source.query(sql, [randomUUID()])).rejects.toMatchObject({
      driverError: { code: '23514', constraint },
    });
  });

  it.each([
    ['locale', 'fr', 'ck_outbound_batch_locale'],
    ['channel', 'push', 'ck_outbound_batch_channel'],
    ['status', 'lost', 'ck_outbound_batch_status'],
  ])('enforces outbound %s values', async (column, value, constraint) => {
    const request = await seedRequest(source);
    const values = {
      locale: 'en',
      channel: 'email',
      status: 'pending',
      [column]: value,
    };
    await expect(
      source.query(
        'INSERT INTO outbound_batch (request_id, channel, locale, priority, recipients, status) VALUES ($1, $2, $3, 1, $4, $5)',
        [request.id, values.channel, values.locale, '[]', values.status],
      ),
    ).rejects.toMatchObject({ driverError: { code: '23514', constraint } });
  });

  it('rejects orphan groups and prevents deletion of requests that have dependents', async () => {
    await expect(
      source.query(
        "INSERT INTO notification_group (request_id, key, category) VALUES ($1, 'key', 'events')",
        [randomUUID()],
      ),
    ).rejects.toMatchObject({ driverError: { code: '23503' } });
    const request = await seedRequest(source);
    await source.query(
      "INSERT INTO notification_group (request_id, key, category) VALUES ($1, 'key', 'events')",
      [request.id],
    );
    await expect(
      source.query('DELETE FROM notification_request WHERE id = $1', [
        request.id,
      ]),
    ).rejects.toMatchObject({
      driverError: {
        code: '23001',
        constraint: 'fk_notification_group_request',
      },
    });
  });

  it('reverts the migration in dependency order and can apply it again', async () => {
    await source.undoLastMigration();
    const tables: { tablename: string }[] = await source.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations'",
    );
    expect(tables).toEqual([]);
    await source.runMigrations();
    expect(
      await source.query(
        'SELECT COUNT(*)::int AS count FROM notification_request',
      ),
    ).toEqual([{ count: 0 }]);
  });

  it.each([null, '00000000-0000-4000-8000-000000000002'])(
    'enforces null-aware preference uniqueness for company %s',
    async (companyId) => {
      const userId = randomUUID();
      for (const [key, channel] of [
        [null, null],
        ['event_cancelled', 'email'],
      ]) {
        const sql = `INSERT INTO notification_preference
          (user_id, company_id, category, notification_key, channel, enabled)
          VALUES ($1, $2, 'events', $3, $4, false)`;
        const parameters = [userId, companyId, key, channel];
        await source.query(sql, parameters);
        await expect(source.query(sql, parameters)).rejects.toMatchObject({
          driverError: {
            code: '23505',
            constraint: 'uq_notification_preference_scope',
          },
        });
      }
      expect(
        await source.query(
          'SELECT COUNT(*)::int AS count FROM notification_preference',
        ),
      ).toEqual([{ count: 2 }]);
    },
  );

  it('enforces message/audience and group/user uniqueness without conflating separate audiences or users', async () => {
    const request = await seedRequest(source);
    await expect(
      source.query(
        'INSERT INTO notification_request (message_id, audience, key, priority, occurred_at) VALUES ($1, $2, $3, $4, $5)',
        [
          request.messageId,
          request.audience,
          request.key,
          request.priority,
          request.occurredAt,
        ],
      ),
    ).rejects.toMatchObject({
      driverError: {
        code: '23505',
        constraint: 'uq_notification_request_message_audience',
      },
    });
    await source.query(
      "INSERT INTO notification_request (message_id, audience, key, priority, occurred_at) VALUES ($1, 'admin', 'key', 1, now())",
      [request.messageId],
    );
    const groups: { id: string }[] = await source.query(
      "INSERT INTO notification_group (request_id, key, category) VALUES ($1, 'key', 'events') RETURNING id",
      [request.id],
    );
    const sql =
      "INSERT INTO platform_notification (group_id, user_id, category) VALUES ($1, $2, 'events')";
    const userId = randomUUID();
    await source.query(sql, [groups[0].id, userId]);
    await expect(
      source.query(sql, [groups[0].id, userId]),
    ).rejects.toMatchObject({
      driverError: {
        code: '23505',
        constraint: 'uq_platform_notification_user',
      },
    });
    await source.query(sql, [groups[0].id, randomUUID()]);
    expect(
      await source.query(
        'SELECT COUNT(*)::int AS count FROM platform_notification',
      ),
    ).toEqual([{ count: 2 }]);
  });
});
