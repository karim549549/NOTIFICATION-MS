import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnifonicWhatsappClient } from './unifonic-whatsapp.client';
import * as E from '../exceptions/verification-exceptions';

describe('UnifonicWhatsappClient', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let settings: {
    publicKey?: string;
    secretKey?: string;
    conversationsApiUrl: string;
  };
  let client: UnifonicWhatsappClient;
  beforeEach(() => {
    settings = {
      publicKey: 'dummy-public',
      secretKey: 'dummy-secret',
      conversationsApiUrl: 'https://provider.invalid/v1',
    };
    client = new UnifonicWhatsappClient(
      new ConfigService({ unifonic: settings }),
    );
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  it.each(['en', 'ar'] as const)(
    'sends the exact template in %s',
    async (language) => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ messageId: 'id', message: 'queued' })),
      );
      expect(await client.send('201234567890', '1234', language)).toEqual({
        messageId: 'id',
        message: 'queued',
      });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://provider.invalid/v1/messages',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            publicId: 'dummy-public',
            secret: 'dummy-secret',
          },
          signal: expect.any(AbortSignal),
          body: JSON.stringify({
            recipient: { contact: '+201234567890', channel: 'whatsapp' },
            content: {
              type: 'template',
              name: 'auth_23april_abd',
              language: { code: language },
              components: [
                { type: 'body', parameters: [{ type: 'text', text: '1234' }] },
              ],
            },
          }),
        },
      );
    },
  );
  it.each([
    [undefined, 'dummy-secret'],
    ['dummy-public', undefined],
    [undefined, undefined],
  ])(
    'rejects missing configuration %s %s before HTTP',
    async (publicKey, secretKey) => {
      Object.assign(settings, { publicKey, secretKey });
      await expect(
        client.send('201234567890', '1234', 'en'),
      ).rejects.toBeInstanceOf(E.WhatsAppConfigurationMissingException);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
  it.each([
    [400, E.WhatsAppRequestRejectedException],
    [401, E.WhatsAppAuthenticationFailedException],
    [403, E.WhatsAppPermissionDeniedException],
    [404, E.WhatsAppTemplateNotFoundException],
    [422, E.WhatsAppRequestRejectedException],
    [500, E.WhatsAppSendFailedException],
  ])('maps HTTP %s to its typed exception', async (status, Exception) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'Rejected' }), { status }),
    );
    await expect(
      client.send('201234567890', '1234', 'en'),
    ).rejects.toBeInstanceOf(Exception);
    expect(
      status === 400 ? Logger.prototype.warn : Logger.prototype.error,
    ).toHaveBeenCalledWith('WhatsApp template send failed', { status });
  });
  it.each([
    'invalid json',
    'null',
    '3',
    '{}',
    '{"message":12}',
    '{"message":""}',
  ])('handles provider rejection body %s', async (body) => {
    fetchMock.mockResolvedValue(new Response(body, { status: 422 }));
    await expect(client.send('201234567890', '1234', 'en')).rejects.toThrow(
      'Request failed with status code 422',
    );
  });
  it.each([null, 'text', {}, { messageId: 1 }])(
    'rejects malformed success %j',
    async (body) => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify(body)));
      await expect(
        client.send('201234567890', '1234', 'en'),
      ).rejects.toBeInstanceOf(E.WhatsAppSendFailedException);
    },
  );
  it.each([{ messageId: 'id' }, { messageId: 'id', message: 1 }])(
    'omits non-string provider message %j',
    async (body) => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify(body)));
      await expect(client.send('201234567890', '1234', 'en')).resolves.toEqual({
        messageId: 'id',
        message: undefined,
      });
    },
  );
  it.each(['network', 'json'])('wraps unexpected %s errors', async (kind) => {
    if (kind === 'network') fetchMock.mockRejectedValue(new Error('offline'));
    else fetchMock.mockResolvedValue(new Response('invalid json'));
    await expect(
      client.send('201234567890', '1234', 'en'),
    ).rejects.toBeInstanceOf(E.WhatsAppSendFailedException);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'WhatsApp template send failed',
      expect.objectContaining({ message: expect.any(String) }),
      { status: kind === 'network' ? undefined : 200 },
    );
  });
});
