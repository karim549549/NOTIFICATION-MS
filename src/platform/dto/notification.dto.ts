import { Category, EntityKind } from '../../contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginatedResponseSchema } from '../../common/dto/paginated-response.dto';

export const InboxCallerQuerySchema = z.object({
  userId: z.uuid().describe('The user whose inbox it is'),
  companyId: z
    .uuid()
    .optional()
    .describe('The company a company-portal user acts for'),
});
export class InboxCallerQueryDto extends createZodDto(InboxCallerQuerySchema) {}

export const ListNotificationsQuerySchema = InboxCallerQuerySchema.extend({
  page: z.coerce.number().int().min(1).default(1).describe('Starts at 1'),
  limit: z.coerce.number().int().min(1).max(50).default(21),
  group: z
    .enum(Category)
    .optional()
    .describe("One tab's notifications; every group when omitted"),
  isRead: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .describe('Only read or only unread ones; both when omitted'),
});
export class ListNotificationsQueryDto extends createZodDto(
  ListNotificationsQuerySchema,
) {}

export const UnreadCountQuerySchema = InboxCallerQuerySchema.extend({
  group: z
    .enum(Category)
    .optional()
    .describe('Adds `count` for this group to the answer'),
});
export class UnreadCountQueryDto extends createZodDto(UnreadCountQuerySchema) {}

export const NotificationIdsSchema = z.object({
  ids: z
    .array(z.uuid({ version: 'v4' }))
    .max(100)
    .describe('Up to 100 notification ids'),
});
export class NotificationIdsDto extends createZodDto(NotificationIdsSchema) {}

export const NotificationResponseSchema = z
  .object({
    id: z.uuid(),
    group: z.enum(Category),
    type: z.string().describe('The notification key, such as event_cancelled'),
    isRead: z.boolean(),
    entities: z
      .partialRecord(z.enum(EntityKind), z.uuid())
      .describe(
        'Ids of the entities it refers to, by kind; profile hydrates them into what the page shows',
      ),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'NotificationResponse' });

export const GetNotificationsResponseSchema = paginatedResponseSchema(
  NotificationResponseSchema,
);
export class GetNotificationsResponseDto extends createZodDto(
  GetNotificationsResponseSchema,
  { codec: true },
) {}

export const UnreadCountResponseSchema = z.object({
  count: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Unread count of the requested group; absent without a group'),
  totalCount: z.number().int().min(0).describe('Unread across all groups'),
  groupCounts: z
    .partialRecord(z.enum(Category), z.number().int().min(0))
    .describe('Unread count of each group'),
});
export class UnreadCountResponseDto extends createZodDto(
  UnreadCountResponseSchema,
  { codec: true },
) {}

export const MarkReadResponseSchema = z.object({
  message: z.string(),
  count: z.number().int().min(0),
});
export class MarkReadResponseDto extends createZodDto(MarkReadResponseSchema, {
  codec: true,
}) {}

export const DeleteNotificationsResponseSchema = z.object({
  message: z.string(),
});
export class DeleteNotificationsResponseDto extends createZodDto(
  DeleteNotificationsResponseSchema,
  { codec: true },
) {}
