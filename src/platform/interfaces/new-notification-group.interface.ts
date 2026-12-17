import { Category, EntityKind, NotificationKey } from '../../contracts';

export interface NewNotificationGroup {
  requestId: string;
  key: NotificationKey;
  category: Category;
  companyId: string | null;
  entities: Partial<Record<EntityKind, string>>;
  userIds: readonly string[];
}
