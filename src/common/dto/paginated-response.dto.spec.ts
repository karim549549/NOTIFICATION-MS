import { z } from 'zod';
import { paginatedResponseSchema } from './paginated-response.dto';
describe('paginatedResponseSchema', () => {
  const schema = paginatedResponseSchema(z.object({ id: z.string() }));
  const page = {
    items: [{ id: 'item' }],
    total: 1,
    page: 1,
    limit: 10,
    totalPages: 1,
    hasNext: false,
    hasPrev: false,
  };
  it('validates item schemas and preserves valid pagination', () => {
    expect(schema.parse(page)).toEqual(page);
    expect(
      schema.parse({ ...page, items: [], total: 0, page: 0, totalPages: 0 }),
    ).toEqual({ ...page, items: [], total: 0, page: 0, totalPages: 0 });
  });
  it.each([
    { items: [{ id: 1 }] },
    { total: -1 },
    { total: 1.5 },
    { page: -1 },
    { page: 1.5 },
    { limit: 0 },
    { limit: 1.5 },
    { totalPages: -1 },
    { totalPages: 1.5 },
    { hasNext: 'false' },
    { hasPrev: 0 },
  ])('rejects invalid pagination %j', (change) => {
    expect(schema.safeParse({ ...page, ...change }).success).toBe(false);
  });
});
