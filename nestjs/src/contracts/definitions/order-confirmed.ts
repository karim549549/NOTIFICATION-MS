import { defineNotification, shape } from '../define';
import { Audience, Channel } from '../enums';

export const orderConfirmed = defineNotification({
  key: 'order_confirmed',
  data: shape<{ orderNumber: string; total: string; link: string }>(),
  audiences: {
    [Audience.Customer]: {
      channels: [Channel.Email, Channel.Push],
    },
    [Audience.Merchant]: {
      channels: [Channel.Email],
    },
  },
});
