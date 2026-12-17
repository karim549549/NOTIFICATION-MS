import { eventCancelled } from './definitions/event-cancelled';

export const notifications = [eventCancelled] as const;

export type NotificationKey = (typeof notifications)[number]['key'];

export function byKey(key: string) {
  return notifications.find((definition) => definition.key === key);
}
