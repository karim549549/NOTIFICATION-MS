import { defineNotification, shape } from '../define';
import { Audience, Channel } from '../enums';

export const passwordReset = defineNotification({
  key: 'password_reset',
  data: shape<{ resetLink: string; expiresInMinutes: number }>(),
  settings: { priority: 900 },
  audiences: {
    [Audience.Customer]: {
      channels: [Channel.Email, Channel.Sms, Channel.Whatsapp],
    },
  },
});
