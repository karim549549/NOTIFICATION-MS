import { Portal } from '../interfaces/portal.type';
import { Category } from '../../contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const PORTALS = [
  'jobseeker',
  'company',
  'admin',
] as const satisfies readonly Portal[];

const PortalSchema = z
  .enum(PORTALS)
  .describe(
    'The portal the user is in; only the notifications that portal may switch are read or changed',
  );

export const SettingsCallerQuerySchema = z.object({
  userId: z.uuid().describe('The user whose settings change'),
  portal: PortalSchema,
  companyId: z
    .uuid()
    .optional()
    .describe('The company a company-portal user acts for'),
});
export class SettingsCallerQueryDto extends createZodDto(
  SettingsCallerQuerySchema,
) {}

export const GetSettingsParamSchema = z.object({
  userId: z.uuid().describe('The user whose settings to read'),
});
export class GetSettingsParamDto extends createZodDto(GetSettingsParamSchema) {}

export const GetSettingsQuerySchema = z.object({
  portal: PortalSchema,
  companyId: z
    .uuid()
    .optional()
    .describe('The company a company-portal user acts for'),
});
export class GetSettingsQueryDto extends createZodDto(GetSettingsQuerySchema) {}

export const SettingsGroupParamSchema = z.object({
  group: z.enum(Category),
});
export class SettingsGroupParamDto extends createZodDto(
  SettingsGroupParamSchema,
) {}

export const SettingsTypeParamSchema = SettingsGroupParamSchema.extend({
  type: z
    .string()
    .min(1)
    .describe('The notification key, such as event_cancelled'),
});
export class SettingsTypeParamDto extends createZodDto(
  SettingsTypeParamSchema,
) {}

export const UpdateGroupSettingsSchema = z.object({
  enabled: z.boolean().describe('Switches every notification of the group'),
});
export class UpdateGroupSettingsDto extends createZodDto(
  UpdateGroupSettingsSchema,
) {}

export const UpdateNotificationSettingSchema = z.object({
  emailEnabled: z.boolean().optional(),
  platformEnabled: z.boolean().optional(),
});
export class UpdateNotificationSettingDto extends createZodDto(
  UpdateNotificationSettingSchema,
) {}

const NotificationSettingItemSchema = z.object({
  notificationType: z.string().describe('The notification key'),
  emailEnabled: z.boolean(),
  platformEnabled: z.boolean(),
  supportsEmail: z.boolean(),
  supportsPlatform: z.boolean(),
});

const NotificationSettingsGroupSchema = z.object({
  group: z.enum(Category),
  groupEnabled: z.boolean(),
  settings: z.array(NotificationSettingItemSchema),
});

export const GetSettingsResponseSchema = z.object({
  success: z.boolean(),
  data: z.array(NotificationSettingsGroupSchema),
  totalGroups: z.number().int().min(0),
  companyId: z.uuid().optional(),
  userId: z.uuid(),
});
export class GetSettingsResponseDto extends createZodDto(
  GetSettingsResponseSchema,
  { codec: true },
) {}

export const SettingUpdateResponseSchema = z.object({
  message: z.string(),
  updatedAt: z.iso.datetime().optional(),
});
export class SettingUpdateResponseDto extends createZodDto(
  SettingUpdateResponseSchema,
  { codec: true },
) {}
