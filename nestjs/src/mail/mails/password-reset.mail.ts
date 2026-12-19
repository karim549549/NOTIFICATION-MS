import { Injectable } from '@nestjs/common';
import { Mailable, MailRenderContext, MailTemplateContent } from '@nestjs/mail';
import { DataOf, passwordReset } from '../../contracts';

type Data = DataOf<typeof passwordReset>;

@Injectable()
export class PasswordResetMail implements Mailable<Data> {
  render(data: Data, { locale }: MailRenderContext): MailTemplateContent {
    return {
      subject:
        locale === 'ar' ? 'إعادة تعيين كلمة المرور' : 'Reset your password',
      template: 'password-reset',
      context: data,
    };
  }
}
