import { Category, PreferenceChannel } from '../../contracts';
import { PreferenceScope } from './preference-scope.interface';

export interface SavePreferenceInput extends PreferenceScope {
  category: Category;
  notificationKey: string | null;
  channel: PreferenceChannel | null;
  enabled: boolean;
}
