import { Injectable } from '@nestjs/common';
import { Mailable, MailRenderContext, MailTemplateContent } from '@nestjs/mail';
import { DataOf, paymentFailed } from '../../contracts';

type Data = DataOf<typeof paymentFailed>;

@Injectable()
export class PaymentFailedMail implements Mailable<Data> {
  render(data: Data, { locale }: MailRenderContext): MailTemplateContent {
    return {
      subject:
        locale === 'ar'
          ? `فشل الدفع للطلب ${data.orderNumber}`
          : `Payment failed for order ${data.orderNumber}`,
      template: 'payment-failed',
      context: data,
    };
  }
}
