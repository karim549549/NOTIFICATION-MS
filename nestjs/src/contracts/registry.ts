import { orderConfirmed } from './definitions/order-confirmed';
import { passwordReset } from './definitions/password-reset';
import { paymentFailed } from './definitions/payment-failed';

export const notifications = [
  orderConfirmed,
  paymentFailed,
  passwordReset,
] as const;

export type NotificationKey = (typeof notifications)[number]['key'];

export function byKey(key: string) {
  return notifications.find((definition) => definition.key === key);
}
