import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CustomHttpException } from '../../common/exceptions/custom-http.exception';
import { AppConfig } from '../../config/configuration';
import {
  WhatsAppAuthenticationFailedException,
  WhatsAppConfigurationMissingException,
  WhatsAppSendFailedException,
  WhatsAppPermissionDeniedException,
  WhatsAppRequestRejectedException,
  WhatsAppTemplateNotFoundException,
} from '../exceptions/verification-exceptions';
import { WhatsAppMessageResponse } from '../interfaces/whatsapp-message-response.interface';
import { WhatsAppTemplateRequest } from '../interfaces/whatsapp-template-request.interface';

@Injectable()
export class UnifonicWhatsappClient {
  private readonly logger = new Logger(UnifonicWhatsappClient.name);

  constructor(private readonly config: ConfigService) {}

  async send(
    phone: string,
    code: string,
    language: 'en' | 'ar',
  ): Promise<WhatsAppMessageResponse> {
    const settings = this.config.getOrThrow<AppConfig['unifonic']>('unifonic');
    const { publicKey, secretKey } = settings;
    if (!publicKey || !secretKey) {
      const missing: ('unifonic.publicKey' | 'unifonic.secretKey')[] = [];
      if (!publicKey) missing.push('unifonic.publicKey');
      if (!secretKey) missing.push('unifonic.secretKey');
      throw new WhatsAppConfigurationMissingException(missing);
    }

    const body: WhatsAppTemplateRequest = {
      recipient: { contact: `+${phone}`, channel: 'whatsapp' },
      content: {
        type: 'template',
        name: 'auth_23april_abd',
        language: { code: language === 'ar' ? 'ar' : 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
        ],
      },
    };

    let status: number | undefined;
    try {
      const response = await fetch(`${settings.conversationsApiUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          publicId: publicKey,
          secret: secretKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });

      status = response.status;
      if (!response.ok) throw await this.toRejection(response);

      return this.toResult(await response.json());
    } catch (error) {
      if (error instanceof CustomHttpException) throw error;
      this.logger.error('WhatsApp template send failed', error, { status });
      throw new WhatsAppSendFailedException();
    }
  }

  private async toRejection(response: Response): Promise<CustomHttpException> {
    const { status } = response;
    if (status === 400) {
      this.logger.warn('WhatsApp template send failed', { status });
    } else {
      this.logger.error('WhatsApp template send failed', { status });
    }

    if (status === 401) return new WhatsAppAuthenticationFailedException();
    if (status === 403) return new WhatsAppPermissionDeniedException();
    if (status === 404) return new WhatsAppTemplateNotFoundException();
    if (status >= 400 && status < 500) {
      const message = await this.readErrorMessage(response);
      return new WhatsAppRequestRejectedException({ status, message });
    }
    return new WhatsAppSendFailedException();
  }

  private async readErrorMessage(
    response: Response,
  ): Promise<string | undefined> {
    const body: unknown = await response.json().catch(() => undefined);
    return typeof body === 'object' &&
      body !== null &&
      'message' in body &&
      typeof body.message === 'string'
      ? body.message
      : undefined;
  }

  private toResult(result: unknown): WhatsAppMessageResponse {
    if (
      typeof result !== 'object' ||
      result === null ||
      !('messageId' in result) ||
      typeof result.messageId !== 'string'
    ) {
      throw new WhatsAppSendFailedException();
    }
    return {
      messageId: result.messageId,
      message:
        'message' in result && typeof result.message === 'string'
          ? result.message
          : undefined,
    };
  }
}
