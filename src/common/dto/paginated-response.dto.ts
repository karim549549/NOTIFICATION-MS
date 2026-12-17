import { z } from 'zod';

export function paginatedResponseSchema<TItem extends z.ZodType>(item: TItem) {
  return z.object({
    items: z.array(item),
    total: z.number().int().min(0).describe('Items across all pages'),
    page: z.number().int().min(0).describe('Starts at 1; 0 when empty'),
    limit: z.number().int().min(1).describe('Items per page'),
    totalPages: z.number().int().min(0),
    hasNext: z.boolean(),
    hasPrev: z.boolean(),
  });
}
