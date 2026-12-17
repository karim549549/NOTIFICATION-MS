import { Audience } from '../../contracts';
import { DataSource, QueryFailedError } from 'typeorm';
import { NotificationRequest } from '../../notifications/entities/notification-request.entity';
import {
  clearSqlTestSource,
  createSqlTestSource,
  requestInput,
} from '../../testing/sql-test-source';
import { ValidationException } from '../exceptions/validation.exception';
import { BaseQueryHandler } from './base-query.handler';

class TestQueryHandler extends BaseQueryHandler {
  page = this.executePageQuery;
  paginate = this.applyPagination;
  date = this.applyDateFilter;
  status = this.applyStatusFilter;
  sort = this.applySorting;
  count = this.buildCountQuery;
  chunks = this.chunk;
  validate = this.validatePaginationParams;
  search = this.applyContainsSearch;
  escape = this.escapeLikePattern;
  field = this.applyFieldFilter;
  inside = this.applyInFilter;
  response = this.buildPaginatedResponse;
  debug = this.logQuery;
  failure = this.logQueryError;
  logs = this.logger;
}

describe('BaseQueryHandler', () => {
  let source: DataSource;
  const handler = new TestQueryHandler();
  const query = () =>
    source.getRepository(NotificationRequest).createQueryBuilder('request');
  beforeAll(async () => {
    source = await createSqlTestSource();
  }, 30000);
  beforeEach(async () => {
    await clearSqlTestSource(source);
    await source.getRepository(NotificationRequest).save([
      requestInput({
        audience: Audience.Company,
        priority: 1,
        occurredAt: new Date('2026-01-01'),
      }),
      requestInput({
        audience: Audience.Admin,
        priority: 2,
        occurredAt: new Date('2026-01-02'),
      }),
      requestInput({
        audience: Audience.JobSeeker,
        priority: 3,
        occurredAt: new Date('2026-01-03'),
      }),
    ]);
  });
  afterAll(async () => {
    await source?.destroy();
  });

  it.each([
    [undefined, undefined, 1, 20, 0],
    [0, 0, 1, 20, 0],
    [-1, -2, 1, 20, 0],
    [2, 2, 2, 2, 2],
    [1, 1000, 1, 1000, 0],
  ])(
    'validates page %s and limit %s',
    (page, limit, expectedPage, expectedLimit, offset) => {
      expect(handler.validate(page, limit)).toEqual({
        page: expectedPage,
        limit: expectedLimit,
        offset,
      });
      const qb = handler.paginate(query(), page, limit);
      expect(qb.expressionMap.skip).toBe(offset);
      expect(qb.expressionMap.take).toBe(expectedLimit);
    },
  );
  it.each([
    [1001, undefined],
    [11, 10],
  ])('rejects limit %i above maximum %s', (limit, maximum) => {
    expect(() => handler.validate(1, limit, maximum)).toThrow(
      ValidationException,
    );
    expect(() => handler.validate(1, limit, maximum)).toThrow(
      `Limit cannot exceed ${maximum ?? 1000}`,
    );
  });

  it('executes a page and supports asynchronous mapping', async () => {
    const result = await handler.page(
      handler.sort(query(), 'request.priority', 'ASC'),
      2,
      2,
      async (rows) => rows.map((row) => row.priority * 10),
    );
    expect(result).toEqual({
      items: [30],
      total: 3,
      page: 2,
      limit: 2,
      totalPages: 2,
      hasNext: false,
      hasPrev: true,
    });
    const defaultPage = await handler.page(
      handler.sort(query(), 'request.priority'),
    );
    expect(defaultPage.items.map((row) => row.priority)).toEqual([3, 2, 1]);
    expect(defaultPage).toMatchObject({
      total: 3,
      page: 1,
      limit: 20,
      hasNext: false,
      hasPrev: false,
    });
  });

  it.each([
    [undefined, undefined, [1, 2, 3]],
    [new Date('2026-01-02'), undefined, [2, 3]],
    [undefined, new Date('2026-01-02'), [1, 2]],
    [new Date('2026-01-02'), new Date('2026-01-02'), [2]],
  ])('applies inclusive date bounds %s to %s', async (start, end, expected) => {
    const rows = await handler
      .sort(
        handler.date(query(), 'request.occurredAt', start, end),
        'request.priority',
        'ASC',
      )
      .getMany();
    expect(rows.map((row) => row.priority)).toEqual(expected);
  });

  it.each([undefined, [], [Audience.Admin]])(
    'applies status list %j',
    async (statuses) => {
      const qb = handler.status(query(), 'request.audience', statuses);
      expect(await handler.count(qb)).toBe(statuses?.length ? 1 : 3);
      expect(handler.sort(qb)).toBe(qb);
    },
  );

  it.each([undefined, null, 0, 2])(
    'applies field values including zero: %s',
    async (value) => {
      const rows = await handler
        .field(query(), 'request.priority', value)
        .getMany();
      expect(rows.map((row) => row.priority).sort()).toEqual(
        value === undefined || value === null
          ? [1, 2, 3]
          : value === 0
            ? []
            : [2],
      );
    },
  );

  it.each([undefined, [], [1, 3]])('applies IN values %j', async (values) => {
    const rows = await handler
      .sort(
        handler.inside(query(), 'request.priority', values),
        'request.priority',
        'ASC',
      )
      .getMany();
    expect(rows.map((row) => row.priority)).toEqual(
      values?.length ? values : [1, 2, 3],
    );
  });

  it.each([
    [undefined, undefined, 3],
    ['', ['request.key'], 3],
    ['event', undefined, 3],
    ['event', [], 3],
    ['EVENT', ['request.key'], 3],
    ['COMP', ['request.key', 'request.audience'], 1],
    ['%', ['request.key'], 0],
    ['_', ['request.key'], 3],
    ['\\', ['request.key'], 0],
  ])(
    'contains search treats %s literally across %j',
    async (term, fields, count) => {
      const qb = handler.search(query(), term, fields, 'custom');
      expect(await handler.count(qb)).toBe(count);
    },
  );

  it('escapes all LIKE metacharacters and preserves plain text', () => {
    expect(handler.escape('a\\b%_c')).toBe(String.raw`a\\b\%\_c`);
    expect(handler.escape('plain')).toBe('plain');
  });
  it('uses the default search parameter name and preserves existing predicates', async () => {
    const qb = handler.search(
      query().where('request.priority = :priority', { priority: 2 }),
      'EVENT',
      ['request.key'],
    );
    expect(qb.getParameters()).toEqual({ priority: 2, searchTerm0: '%EVENT%' });
    expect((await qb.getMany()).map((row) => row.priority)).toEqual([2]);
  });

  it('propagates query and mapper failures without substituting an empty page', async () => {
    const broken = query().where('request.nonexistent_column = 1');
    await expect(handler.page(broken)).rejects.toBeInstanceOf(QueryFailedError);
    const error = new Error('mapping failed');
    await expect(
      handler.page(query(), 1, 20, () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });
  it.each([
    [[], 2, []],
    [[1, 2, 3], 2, [[1, 2], [3]]],
    [[1, 2], 2, [[1, 2]]],
  ])('chunks %j at %i without mutating', (rows, size, expected) => {
    const before = [...rows];
    expect(handler.chunks(rows, size)).toEqual(expected);
    expect(rows).toEqual(before);
  });
  it('builds page metadata for an empty collection and a next page', () => {
    expect(handler.response([], 0, 1, 20)).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasNext: false,
      hasPrev: false,
    });
    expect(handler.response(['x'], 3, 1, 1)).toMatchObject({
      totalPages: 3,
      hasNext: true,
      hasPrev: false,
    });
  });

  it('logs query context and the original failure', () => {
    const debug = jest
      .spyOn(handler.logs, 'debug')
      .mockImplementation(() => undefined);
    const failure = jest
      .spyOn(handler.logs, 'error')
      .mockImplementation(() => undefined);
    const error = new Error('query error');
    handler.debug('inbox');
    handler.debug('inbox', { page: 2 });
    handler.failure('inbox', error);
    expect(debug.mock.calls).toEqual([
      ['Executing query: inbox', ''],
      ['Executing query: inbox', '{"page":2}'],
    ]);
    expect(failure).toHaveBeenCalledWith('Query failed', error, {
      queryName: 'inbox',
    });
    jest.restoreAllMocks();
  });

  it.each([
    [new Error('plain'), undefined, false],
    [null, undefined, false],
    [
      new QueryFailedError(
        'sql',
        [],
        Object.assign(new Error('duplicate'), {
          code: '23505',
          constraint: 'uq',
        }),
      ),
      undefined,
      true,
    ],
    [
      new QueryFailedError(
        'sql',
        [],
        Object.assign(new Error('duplicate'), {
          code: '23505',
          constraint: 'uq',
        }),
      ),
      'uq',
      true,
    ],
    [
      new QueryFailedError(
        'sql',
        [],
        Object.assign(new Error('duplicate'), {
          code: '23505',
          constraint: 'other',
        }),
      ),
      'uq',
      false,
    ],
    [
      new QueryFailedError(
        'sql',
        [],
        Object.assign(new Error('foreign key'), { code: '23503' }),
      ),
      undefined,
      false,
    ],
  ])(
    'recognizes unique errors and optional constraint: %j / %s',
    (error, constraint, expected) => {
      expect(handler.isUniqueViolation(error, constraint)).toBe(expected);
    },
  );
  it('tolerates a QueryFailedError without driver data', () => {
    const error = new QueryFailedError(
      'sql',
      [],
      new Error('missing driver data'),
    );
    Object.defineProperty(error, 'driverError', { value: undefined });
    expect(handler.isUniqueViolation(error)).toBe(false);
  });
});
