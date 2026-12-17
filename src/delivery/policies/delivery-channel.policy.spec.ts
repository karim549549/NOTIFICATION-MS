import { DeliveryChannel } from '../enums/delivery-channel.enum';
import { DeliveryChannelPolicy } from './delivery-channel.policy';

describe('DeliveryChannelPolicy', () => {
  const policy = new DeliveryChannelPolicy();

  it.each([
    [DeliveryChannel.Email, 'supported'],
    [DeliveryChannel.Sms, 'unsupported'],
    [DeliveryChannel.Whatsapp, 'unsupported'],
  ])('decides support for %s', (channel, outcome) => {
    expect(policy.decide(channel)).toEqual({ outcome });
  });

  it('returns an independent list containing only email', () => {
    const channels = policy.supportedChannels();
    expect(channels).toEqual([DeliveryChannel.Email]);
    channels.push(DeliveryChannel.Sms);
    expect(policy.supportedChannels()).toEqual([DeliveryChannel.Email]);
  });
});
