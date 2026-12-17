export interface WhatsAppTemplateRequest {
  recipient: {
    contact: string;
    channel: 'whatsapp';
  };
  content: {
    type: 'template';
    name: 'auth_23april_abd';
    language: { code: 'en' | 'ar' };
    components: {
      type: 'body';
      parameters: { type: 'text'; text: string }[];
    }[];
  };
}
