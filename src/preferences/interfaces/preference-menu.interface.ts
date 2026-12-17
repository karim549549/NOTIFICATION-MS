import { Category, PreferenceChannel } from '../../contracts';

export interface PreferenceMenuItem {
  notificationKey: string;
  channels: Partial<Record<PreferenceChannel, boolean>>;
}

export interface PreferenceMenuCategory {
  category: Category;
  enabled: boolean;
  items: PreferenceMenuItem[];
}
