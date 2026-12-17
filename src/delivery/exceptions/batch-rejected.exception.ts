import { PermanentDeliveryException } from './permanent-delivery.exception';

export class BatchRejectedException extends PermanentDeliveryException {
  constructor(message: string) {
    super(message);
    this.name = 'BatchRejectedException';
  }
}
