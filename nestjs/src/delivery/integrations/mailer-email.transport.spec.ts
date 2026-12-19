import { ConfigService } from '@nestjs/config';
import {
  InMemoryMailTransport,
  Mailer,
  MailError,
  MailModule,
} from '@nestjs/mail';
import { Test, TestingModule } from '@nestjs/testing';
import { Audience, Locale, NotificationKey } from '../../contracts';
import { HandlebarsTemplateEngine } from '../../mail/handlebars-template.engine';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { MailerEmailTransport } from './mailer-email.transport';
import { OutboundMessage } from './transports';

describe('MailerEmailTransport', () => {
  const sent = new InMemoryMailTransport();
  let app: TestingModule;
  let transport: MailerEmailTransport;

  const data: Record<NotificationKey, Record<string, unknown>> = {
    order_confirmed: {
      orderNumber: 'A-100',
      total: '10.00',
      link: 'https://example.test/orders',
    },
    payment_failed: {
      orderNumber: 'A-100',
      reason: 'Card declined',
      retryLink: 'https://example.test/pay',
    },
    password_reset: {
      resetLink: 'https://example.test/reset',
      expiresInMinutes: 30,
    },
  };
  const message = (
    notificationKey: NotificationKey,
    locale = Locale.En,
    overrides: Record<string, unknown> = {},
  ): OutboundMessage => ({
    batchId: `batch-${notificationKey}-${locale}`,
    notificationKey,
    audience: Audience.Customer,
    locale,
    data: { ...data[notificationKey], ...overrides } as never,
    recipients: [{ address: 'customer@example.test' }],
  });

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        MailModule.forRoot({
          transport: sent,
          templates: HandlebarsTemplateEngine,
          from: 'sender@example.test',
          retry: false,
        }),
      ],
      providers: [MailerEmailTransport, ConfigService],
    }).compile();
    transport = app.get(MailerEmailTransport);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app.close());

  it.each(
    (Object.keys(data) as NotificationKey[]).flatMap((key) =>
      Object.values(Locale).map((locale) => [key, locale] as const),
    ),
  )('renders and sends %s in %s', async (key, locale) => {
    const render = jest.spyOn(app.get(Mailer), 'send');
    await expect(transport.send(message(key, locale))).resolves.toEqual({
      providerMessageId: expect.any(String),
    });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('escapes values placed in the template', async () => {
    const preview = await new HandlebarsTemplateEngine().render(
      'payment-failed',
      { orderNumber: '<script>', reason: 'x', retryLink: 'y' },
      { locale: Locale.En },
    );
    expect(preview).toContain('&lt;script&gt;');
    expect(preview).not.toContain('<script>');
  });

  it('gives up permanently when the data is missing a template value', async () => {
    await expect(
      transport.send(
        message('order_confirmed', Locale.En, { total: undefined }),
      ),
    ).resolves.toBeDefined();
    const broken = message('order_confirmed');
    broken.data = { orderNumber: 'A-100' } as never;
    await expect(transport.send(broken)).rejects.toBeInstanceOf(
      PermanentDeliveryException,
    );
  });

  it.each([
    [true, PermanentDeliveryException],
    [false, Error],
  ])(
    'maps a provider failure with permanent=%s',
    async (permanent, expected) => {
      jest.spyOn(app.get(Mailer), 'send').mockRejectedValue(
        new MailError('rejected customer@example.test', {
          permanent,
          code: 550,
        }),
      );
      const failure = await transport
        .send(message('password_reset'))
        .catch((error: unknown) => error as Error);
      expect(failure).toBeInstanceOf(expected);
      expect(failure).toHaveProperty(
        'message',
        'Mail could not be sent (code 550)',
      );
    },
  );
});
