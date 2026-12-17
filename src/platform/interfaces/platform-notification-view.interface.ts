import { Category, EntityKind, NotificationKey } from '../../contracts';

export interface PlatformNotificationView {
  id: string;
  category: Category;
  key: NotificationKey;
  isRead: boolean;
  entities: Partial<Record<EntityKind, string>>;
  createdAt: Date;
}
