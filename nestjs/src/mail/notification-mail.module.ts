import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LogMailTransport, MailModule, SmtpTransport } from '@nestjs/mail';
import { AppConfig } from '../config/configuration';
import { HandlebarsTemplateEngine } from './handlebars-template.engine';

@Module({
  imports: [
    MailModule.forRootAsync({
      templates: HandlebarsTemplateEngine,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const mail = config.getOrThrow<AppConfig['mail']>('mail');
        return {
          from: mail.from,
          retry: false,
          transport: mail.smtpUrl
            ? new SmtpTransport({
                url: mail.smtpUrl,
                timeouts: {
                  connect: '10s',
                  greeting: '10s',
                  command: '10s',
                  data: '30s',
                },
              })
            : new LogMailTransport({ body: false }),
        };
      },
    }),
  ],
})
export class NotificationMailModule {}
