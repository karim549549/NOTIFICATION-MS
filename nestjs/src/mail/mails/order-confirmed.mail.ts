import { Injectable } from '@nestjs/common';
import { Mailable, MailRenderContext, MailTemplateContent } from '@nestjs/mail';
import { DataOf, orderConfirmed } from '../../contracts';

type Data = DataOf<typeof orderConfirmed>;

@Injectable()
export class OrderConfirmedMail implements Mailable<Data> {
  render(data: Data, { locale }: MailRenderContext): MailTemplateContent {
    return {
      subject:
        locale === 'ar'
          ? `تم تأكيد الطلب ${data.orderNumber}`
          : `Order ${data.orderNumber} confirmed`,
      template: 'order-confirmed',
      context: data,
    };
  }
}
