import { Category, PreferenceChannel } from '../../contracts';

export interface OptedOutUsersQuery {
  userIds: string[];
  companyId: string | null;
  category: Category;
  notificationKey: string;
  channel: PreferenceChannel;
}
