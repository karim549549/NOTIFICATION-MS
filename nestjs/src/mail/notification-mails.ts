import { Type } from '@nestjs/common';
import { Mailable } from '@nestjs/mail';
import { NotificationKey } from '../contracts';
import { OrderConfirmedMail } from './mails/order-confirmed.mail';
import { PasswordResetMail } from './mails/password-reset.mail';
import { PaymentFailedMail } from './mails/payment-failed.mail';

export const notificationMails: Record<
  NotificationKey,
  Type<Mailable<Record<string, unknown>>>
> = {
  order_confirmed: OrderConfirmedMail,
  payment_failed: PaymentFailedMail,
  password_reset: PasswordResetMail,
};
