import { Category } from '../../contracts';

export interface PlatformNotificationFilters {
  page?: number;
  limit?: number;
  category?: Category;
  isRead?: boolean;
  companyId?: string;
}
