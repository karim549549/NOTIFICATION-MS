import { Injectable } from '@nestjs/common';
import { DeliveryChannel } from '../enums/delivery-channel.enum';
import { DeliveryChannelDecision } from '../interfaces/delivery-channel-decision.interface';

const SUPPORTED_CHANNELS: readonly DeliveryChannel[] = [DeliveryChannel.Email];

@Injectable()
export class DeliveryChannelPolicy {
  supportedChannels(): DeliveryChannel[] {
    return [...SUPPORTED_CHANNELS];
  }

  decide(channel: DeliveryChannel): DeliveryChannelDecision {
    return SUPPORTED_CHANNELS.includes(channel)
      ? { outcome: 'supported' }
      : { outcome: 'unsupported' };
  }
}
