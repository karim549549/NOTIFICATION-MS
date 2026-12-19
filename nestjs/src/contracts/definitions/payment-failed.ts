import { defineNotification, shape } from '../define';
import { Audience, Channel } from '../enums';

export const paymentFailed = defineNotification({
  key: 'payment_failed',
  data: shape<{ orderNumber: string; reason: string; retryLink: string }>(),
  settings: { priority: 800 },
  audiences: {
    [Audience.Customer]: {
      channels: [Channel.Email, Channel.Sms, Channel.Push],
    },
    [Audience.Admin]: {
      channels: [Channel.Email],
    },
  },
});
